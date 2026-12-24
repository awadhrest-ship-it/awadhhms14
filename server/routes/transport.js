const router = require('express').Router();
const { z } = require('zod');
const { Types } = require('mongoose');
const { requirePermission: rp } = require('../middleware/auth');
const { Vehicle, Driver, Trip, TripSlot } = require('../models/transport');
const { Folio, Reservation, Counter } = require('../models');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const text = z.string().trim().min(2).max(200);
const optional = z.string().trim().max(200).optional();
const id = z.string().regex(/^[a-f0-9]{24}$/);
const entry = (req, status, note) => ({ status, note, by: req.user.name, at: new Date() });
const done = async (req, res, action, entity, doc, code = 200) => {
  await audit(req, { action, module: 'Transport', entity, entityId: doc._id, entityLabel: doc.reference || doc.registration || doc.name, newValue: doc });
  res.status(code).json({ success: true, data: doc });
};
const TYPES = ['Airport pickup', 'Airport drop', 'Railway station', 'Bus station', 'Local transfer', 'Hourly rental', 'Full day', 'Other'];
const FLOW = { Requested: ['Cancelled'], Assigned: ['En Route', 'Cancelled'], 'En Route': ['Picked Up', 'No Show'], 'Picked Up': ['Completed'] };

router.get('/overview', rp('transport.view'), wrap(async (_q, res) => {
  const [trips, vehicles, drivers, folios] = await Promise.all([Trip.find().sort({ pickupAt: -1 }).limit(200).populate('vehicle', 'registration').populate('driver', 'name phone'), Vehicle.find(), Driver.find(),
    Folio.find({ status: 'Open' }).populate('reservation', 'status').populate('guest', 'firstName lastName').populate('room', 'number')]);
  const stays = folios.filter((f) => ['Confirmed', 'Checked In'].includes(f.reservation?.status)).map((f) => ({ folio: f._id, label: `Room ${f.room?.number || '-'} · ${f.guest?.firstName || ''} ${f.guest?.lastName || ''}` }));
  res.json({ success: true, data: { trips, vehicles, drivers, stays }, meta: { TYPES, FLOW } });
}));
router.post('/vehicles', rp('transport.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ registration: text, type: text, seats: z.coerce.number().int().min(1).max(60), provider: text, documentExpiry: z.coerce.date() }), req.body);
  if (await Vehicle.exists({ registration: d.registration })) throw new ApiError(409, 'Vehicle already exists');
  await done(req, res, 'create', 'Vehicle', await Vehicle.create(d), 201);
}));
router.post('/drivers', rp('transport.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: text, phone: text, provider: text, licenceExpiry: z.coerce.date() }), req.body);
  if (await Driver.exists({ phone: d.phone })) throw new ApiError(409, 'A driver with that phone already exists');
  await done(req, res, 'create', 'Driver', await Driver.create(d), 201);
}));
// Deactivate rather than delete. A resource with an unfinished trip cannot be retired.
for (const [path, Model, field] of [['vehicles', Vehicle, 'vehicle'], ['drivers', Driver, 'driver']]) {
  router.patch(`/${path}/:id`, rp('transport.manage'), wrap(async (req, res) => {
    const d = parse(z.object({ active: z.boolean(), ...(path === 'vehicles' ? { type: text, seats: z.coerce.number().int().min(1).max(60), provider: text, documentExpiry: z.coerce.date() } : { name: text, phone: text, provider: text, licenceExpiry: z.coerce.date() }) }).partial(), req.body);
    const { active = true } = d;
    if (d.active === false && await Trip.exists({ [field]: req.params.id, status: { $in: ['Assigned', 'En Route', 'Picked Up'] } })) throw new ApiError(409, 'It has an unfinished trip');
    const doc = await Model.findByIdAndUpdate(req.params.id, d, { new: true });
    if (!doc) throw new ApiError(404, 'Not found');
    await done(req, res, d.active === undefined ? 'edit' : active ? 'activate' : 'deactivate', Model.modelName, doc);
  }));
}
router.post('/trips', rp('transport.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ type: z.enum(TYPES), guestName: text, phone: text, pickupAt: z.coerce.date(), minutes: z.coerce.number().int().min(15).max(1440), from: text, to: text, flight: optional, passengers: z.coerce.number().int().min(1).max(60), fare: z.coerce.number().min(0).max(1e7), folio: id.optional().or(z.literal('')) }), req.body);
  if (d.folio && !await Folio.exists({ _id: d.folio, status: 'Open' })) throw new ApiError(409, 'That guest bill is not open');
  const trip = await Trip.create({ ...d, folio: d.folio || undefined, farePaise: Math.round(d.fare * 100), reference: await Counter.next('TRP', 5), history: [entry(req, 'Requested')] });
  await done(req, res, 'create', 'Trip', trip, 201);
}));
router.post('/trips/:id/assign', rp('transport.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ vehicle: id, driver: id, providerCost: z.coerce.number().min(0).optional(), providerReference: optional }), req.body);
  const trip = await Trip.findOne({ _id: req.params.id, status: 'Requested' });
  const [v, dr] = await Promise.all([Vehicle.findOne({ _id: d.vehicle, active: true }), Driver.findOne({ _id: d.driver, active: true })]);
  if (!trip || !v || !dr) throw new ApiError(409, 'Trip, vehicle or driver is not available');
  if (v.documentExpiry < trip.pickupAt || dr.licenceExpiry < trip.pickupAt) throw new ApiError(409, 'Vehicle documents or driver licence expire before this trip');
  if (trip.passengers > v.seats) throw new ApiError(400, `That vehicle seats ${v.seats}`);
  const slots = [];
  for (let n = Math.floor(+trip.pickupAt / 9e5); n < Math.ceil((+trip.pickupAt + trip.minutes * 6e4) / 9e5); n += 1) for (const resource of [`v:${v._id}`, `d:${dr._id}`]) slots.push({ _id: new Types.ObjectId(), resource, slot: n, trip: trip._id });
  try { await TripSlot.insertMany(slots); } catch (e) {
    // Remove only the rows this attempt inserted, never those of an earlier successful assignment.
    await TripSlot.deleteMany({ _id: { $in: slots.map((x) => x._id) } });
    if (e.code === 11000 || e.writeErrors) throw new ApiError(409, 'The vehicle or driver is already on a trip at that time');
    throw e;
  }
  const updated = await Trip.findOneAndUpdate({ _id: trip._id, status: 'Requested' }, { status: 'Assigned', vehicle: v._id, driver: dr._id, providerCostPaise: d.providerCost != null ? Math.round(d.providerCost * 100) : undefined, providerReference: d.providerReference, $push: { history: entry(req, 'Assigned') } }, { new: true });
  if (!updated) { await TripSlot.deleteMany({ _id: { $in: slots.map((x) => x._id) } }); throw new ApiError(409, 'The trip changed meanwhile'); }
  await done(req, res, 'assign', 'Trip', updated);
}));
router.post('/trips/:id/status', rp('transport.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ status: z.string(), note: optional }), req.body);
  const trip = await Trip.findById(req.params.id);
  if (!trip || !FLOW[trip.status]?.includes(d.status)) throw new ApiError(409, 'That status change is not allowed');
  if (d.status === 'Completed' && trip.folio && trip.farePaise > 0) {
    const sourceRef = `transport:${trip._id}`;
    const r = await Folio.updateOne({ _id: trip.folio, status: 'Open', 'charges.sourceRef': { $ne: sourceRef } }, { $push: { charges: { type: 'Other', description: `${trip.type} ${trip.reference}`, unitPrice: trip.farePaise / 100, amount: trip.farePaise / 100, source: 'transport', sourceRef, sourceModel: 'Trip', sourceId: trip._id, postedBy: req.user._id } } });
    if (!r.matchedCount && !await Folio.exists({ _id: trip.folio, 'charges.sourceRef': sourceRef })) throw new ApiError(409, 'The guest bill is closed; the fare cannot be posted');
    const folio = await Folio.findById(trip.folio); await folio.recalc(); await folio.save();
    const stay = await Reservation.findById(folio.reservation); if (stay) await require('../services/reservations').refreshPaymentStatus(stay);
  }
  const updated = await Trip.findOneAndUpdate({ _id: trip._id, status: trip.status }, { status: d.status, $push: { history: entry(req, d.status, d.note) } }, { new: true });
  if (!updated) throw new ApiError(409, 'The trip changed meanwhile');
  if (['Cancelled', 'No Show'].includes(d.status)) await TripSlot.deleteMany({ trip: trip._id });
  await done(req, res, 'status', 'Trip', updated);
}));
module.exports = router;
