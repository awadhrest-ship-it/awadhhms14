const router = require('express').Router();
const { z } = require('zod');
const { Types } = require('mongoose');
const { requirePermission: rp, can } = require('../middleware/auth');
const { Venue, BanquetBooking, VenueSlot, BanquetEnquiry, BanquetPackage } = require('../models/banquet');
const { Counter } = require('../models');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const HALF_HOUR = 18e5;
const { financeSettings } = require('../services/finance/core');
const tasks = require('../services/staff/tasks');
const { EmployeeTask } = require('../models');
const { DEPARTMENTS } = require('../config/permissions');
const approvals = require('../services/approvals');
const { Property } = require('../models');
const setDiscount = (status) => async (ar) => { await BanquetEnquiry.updateOne({ _id: ar.referenceId, 'quotations.version': ar.payload.version }, { 'quotations.$.discountStatus': status }); };
const setOrder = (approval) => async (ar) => { await BanquetBooking.updateOne({ _id: ar.referenceId, 'eventOrders.version': ar.payload.version }, { 'eventOrders.$.approval': approval }); };
approvals.registerHandler('Event order', { apply: setOrder('Approved'), onReject: setOrder('Rejected') });
approvals.registerHandler('Banquet discount', { apply: setDiscount('Approved'), onReject: setDiscount('Rejected') });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const venueIn = z.object({ name: z.string().trim().min(2), type: z.string().min(2).optional(), capacity: z.coerce.number().int().min(1), bufferMinutes: z.coerce.number().int().min(0).max(720).optional(), active: z.boolean().optional() });
const bookingIn = z.object({ venue: z.string().regex(/^[a-f0-9]{24}$/), customerName: z.string().trim().min(2), phone: z.string().trim().min(7), eventType: z.string().min(2), guests: z.coerce.number().int().min(1), start: z.coerce.date(), end: z.coerce.date(), enquiry: z.string().regex(/^[a-f0-9]{24}$/).optional(), agreedPrice: z.coerce.number().positive().max(1e9).optional() });
const log = (req, action, entity, doc) => audit(req, { action, module: 'Banquet', entity, entityId: doc._id, entityLabel: doc.reference || doc.name, newValue: doc });

router.get('/venues', rp('banquet.view'), wrap(async (_q, res) => res.json({ success: true, data: await Venue.find().sort({ name: 1 }) })));
router.post('/venues', rp('banquet.manage'), wrap(async (req, res) => {
  const v = await Venue.create(parse(venueIn, req.body)); await log(req, 'create', 'Venue', v);
  res.status(201).json({ success: true, data: v });
}));
router.patch('/venues/:id', rp('banquet.manage'), wrap(async (req, res) => {
  const v = await Venue.findByIdAndUpdate(req.params.id, parse(venueIn.partial(), req.body), { new: true, runValidators: true });
  if (!v) throw new ApiError(404, 'Venue not found');
  await log(req, 'update', 'Venue', v); res.json({ success: true, data: v });
}));

router.get('/bookings', rp('banquet.view'), wrap(async (_q, res) => res.json({ success: true, data: await BanquetBooking.find().populate('venue', 'name').sort({ start: -1 }).limit(200) })));
router.post('/bookings', rp('banquet.manage'), wrap(async (req, res) => {
  const b = parse(bookingIn, req.body);
  const venue = await Venue.findById(b.venue);
  if (!venue?.active) throw new ApiError(400, 'Venue is not available');
  if (b.end <= b.start) throw new ApiError(400, 'End time must be after start time');
  if (b.end - b.start > 7 * 864e5) throw new ApiError(400, 'A booking cannot exceed 7 days');
  if (b.start < new Date()) throw new ApiError(400, 'Start time is in the past');
  if (b.guests > venue.capacity) throw new ApiError(400, `${venue.name} holds at most ${venue.capacity} guests`);
  if (b.enquiry && !await BanquetEnquiry.exists({ _id: b.enquiry, booking: null, status: { $nin: ['Lost', 'Cancelled'] } })) throw new ApiError(409, 'Enquiry is closed or already booked');
  if (b.enquiry && (await BanquetEnquiry.findById(b.enquiry)).quotations.at(-1)?.discountStatus === 'Pending') throw new ApiError(409, 'Wait for the discount to be approved or rejected');
  const booking = new BanquetBooking({ ...b, reference: await Counter.next('BQT', 4) });
  if (b.agreedPrice) booking.agreedPaise = booking.totalPaise = Math.round(b.agreedPrice * 100);
  const buffer = venue.bufferMinutes * 6e4;
  const slots = [];
  for (let s = Math.floor((+b.start - buffer) / HALF_HOUR); s < Math.ceil((+b.end + buffer) / HALF_HOUR); s += 1) slots.push({ venue: venue._id, slot: s, booking: booking._id });
  try {
    await VenueSlot.insertMany(slots);
    await booking.save();
  } catch (e) {
    await VenueSlot.deleteMany({ booking: booking._id });
    if (e.code === 11000 || e.writeErrors) throw new ApiError(409, 'This venue is already booked for that time (including setup and teardown)');
    throw e;
  }
  if (b.enquiry) await BanquetEnquiry.updateOne({ _id: b.enquiry }, { status: 'Confirmed', booking: booking._id, $unset: { followUpOn: 1 }, $push: { notes: { text: `Booked as ${booking.reference}`, status: 'Confirmed', by: req.user.name, at: new Date() } } });
  await log(req, 'create', 'BanquetBooking', booking);
  res.status(201).json({ success: true, data: booking });
}));
const cancelNow = async (id, reason) => {
  const b = await BanquetBooking.findOneAndUpdate({ _id: id, status: 'Confirmed' }, { status: 'Cancelled', cancelReason: reason }, { new: true });
  if (b) await VenueSlot.deleteMany({ booking: b._id });
  return b;
};
approvals.registerHandler('Banquet cancellation', { apply: async (ar) => { await cancelNow(ar.referenceId, ar.payload.reason); } });
// Cancelling a booking that already holds money needs approval. Refunds are then requested through Phase 12, per payment.
router.post('/bookings/:id/cancel', rp('banquet.manage'), wrap(async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3) }), req.body);
  const open = await BanquetBooking.findOne({ _id: req.params.id, status: 'Confirmed' });
  if (!open) throw new ApiError(409, 'Booking not found or already cancelled');
  if (open.paidPaise > 0) {
    const ar = await approvals.createRequest(req, { type: 'Banquet cancellation', referenceModel: 'BanquetBooking', referenceId: open._id, referenceLabel: open.reference, payload: { reason }, amount: open.paidPaise / 100, comments: reason });
    return res.status(202).json({ success: true, pendingApproval: true, data: open, approval: ar.requestNumber });
  }
  const b = await cancelNow(open._id, reason);
  if (!b) throw new ApiError(409, 'Booking not found or already cancelled');
  await log(req, 'cancel', 'BanquetBooking', b); res.json({ success: true, data: b });
}));
const money = z.coerce.number().positive().max(1e9);
const change = async (req, res, action, filter, update, why) => {
  const b = await BanquetBooking.findOneAndUpdate({ _id: req.params.id, status: 'Confirmed', ...filter }, update, { new: true });
  if (!b) throw new ApiError(409, why);
  await log(req, action, 'BanquetBooking', b); res.json({ success: true, data: b });
};
router.post('/bookings/:id/price', rp('banquet.manage'), wrap(async (req, res) => {
  const paise = Math.round(parse(z.object({ amount: money }), req.body).amount * 100);
  await change(req, res, 'price', { agreedPaise: null }, { agreedPaise: paise, $inc: { totalPaise: paise } }, 'The price is already agreed. Add an extra charge instead');
}));
router.post('/bookings/:id/charges', rp('banquet.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ description: z.string().trim().min(2), amount: money }), req.body);
  const paise = Math.round(d.amount * 100);
  await change(req, res, 'charge', {}, { $push: { charges: { description: d.description, amountPaise: paise, by: req.user.name, at: new Date() } }, $inc: { totalPaise: paise } }, 'Booking is not open for charges');
}));
router.post('/bookings/:id/payments', rp('banquet.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ amount: money, method: z.string().trim().min(1), reference: z.string().trim().max(80).optional(), key: z.string().min(8).max(80) }), req.body);
  const { paymentMethods } = await financeSettings();
  if (paymentMethods.length && !paymentMethods.includes(d.method)) throw new ApiError(400, `Payment method must be one of: ${paymentMethods.join(', ')}`);
  if (await BanquetBooking.exists({ _id: req.params.id, 'payments.key': d.key })) return res.json({ success: true, replayed: true, data: await BanquetBooking.findById(req.params.id) });
  const paise = Math.round(d.amount * 100);
  await change(req, res, 'payment', { 'payments.key': { $ne: d.key }, $expr: { $lte: [{ $add: ['$paidPaise', paise] }, '$totalPaise'] } },
    { $push: { payments: { amountPaise: paise, method: d.method, reference: d.reference, key: d.key, receivedBy: req.user._id, receivedByName: req.user.name, receivedAt: new Date() } }, $inc: { paidPaise: paise } },
    'Payment exceeds the balance due, or the booking is closed');
}));
router.post('/bookings/:id/complete', rp('banquet.manage'), wrap(async (req, res) => {
  await change(req, res, 'complete', { end: { $lte: new Date() }, totalPaise: { $gt: 0 }, $expr: { $eq: ['$paidPaise', '$totalPaise'] } }, { status: 'Completed' }, 'The event must have ended and be fully paid');
}));
router.get('/departments', rp('banquet.view'), (_q, res) => res.json({ success: true, data: DEPARTMENTS }));
router.get('/payment-methods', rp('banquet.view'), wrap(async (_q, res) => res.json({ success: true, data: (await financeSettings()).paymentMethods })));

router.post('/bookings/:id/reschedule', rp('banquet.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ start: z.coerce.date(), end: z.coerce.date(), reason: z.string().trim().min(3) }), req.body);
  if (d.end <= d.start || d.start < new Date() || d.end - d.start > 7 * 864e5) throw new ApiError(400, 'Choose a future start and an end within 7 days of it');
  const b = await BanquetBooking.findOne({ _id: req.params.id, status: 'Confirmed' }).populate('venue');
  if (!b) throw new ApiError(409, 'Booking is not open');
  const buffer = b.venue.bufferMinutes * 6e4;
  const wanted = [];
  for (let n = Math.floor((+d.start - buffer) / HALF_HOUR); n < Math.ceil((+d.end + buffer) / HALF_HOUR); n += 1) wanted.push(n);
  const owned = await VenueSlot.find({ booking: b._id }).distinct('slot');
  const added = wanted.filter((n) => !owned.includes(n)).map((slot) => ({ _id: new Types.ObjectId(), venue: b.venue._id, slot, booking: b._id }));
  // Take the new time first, so a clash leaves the original booking untouched.
  try { await VenueSlot.insertMany(added); } catch (e) {
    await VenueSlot.deleteMany({ _id: { $in: added.map((x) => x._id) } });
    if (e.code === 11000 || e.writeErrors) throw new ApiError(409, 'This venue is already booked for the new time');
    throw e;
  }
  await VenueSlot.deleteMany({ booking: b._id, slot: { $nin: wanted } });
  const before = `${b.start.toISOString()} to ${b.end.toISOString()}`;
  b.start = d.start; b.end = d.end; await b.save();
  await audit(req, { action: 'reschedule', module: 'Banquet', entity: 'BanquetBooking', entityId: b._id, entityLabel: b.reference, newValue: { from: before, start: d.start, end: d.end, reason: d.reason } });
  res.json({ success: true, data: b });
}));
router.get('/report', rp('banquet.view'), wrap(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7);
  const from = new Date(`${month}-01T00:00:00+05:30`);
  if (Number.isNaN(+from)) throw new ApiError(400, 'Invalid month');
  const [y, m] = month.split('-').map(Number);
  const to = new Date(`${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, '0')}-01T00:00:00+05:30`);
  const all = await BanquetBooking.find({ start: { $gte: from, $lt: to } }).populate('venue', 'name').sort({ start: 1 });
  const live = all.filter((b) => b.status !== 'Cancelled');
  const group = (key) => Object.values(live.reduce((acc, b) => {
    const name = key(b); const g = (acc[name] ||= { name, events: 0, hours: 0, valuePaise: 0, paidPaise: 0 });
    g.events += 1; g.hours += (b.end - b.start) / 36e5; g.valuePaise += b.totalPaise || 0; g.paidPaise += b.paidPaise || 0; return acc;
  }, {}));
  const pipeline = await BanquetEnquiry.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
  res.json({ success: true, data: { month, bookings: live, cancelled: all.length - live.length, byVenue: group((b) => b.venue?.name), byType: group((b) => b.eventType), pipeline,
    outstandingPaise: live.reduce((s, b) => s + (b.totalPaise || 0) - (b.paidPaise || 0), 0) } });
}));

// Event order (BEO): versioned, and deliberately free of prices and phone numbers so departments can read it.
router.post('/bookings/:id/event-order', rp('banquet.manage'), wrap(async (req, res) => {
  const t = z.string().trim().max(2000).optional();
  const d = parse(z.object({ setup: z.string().trim().min(2).max(2000), seating: t, guests: z.coerce.number().int().min(1), menu: t, beverages: t, decoration: t, audioVisual: t, instructions: t }), req.body);
  const b = await BanquetBooking.findById(req.params.id).populate('venue', 'capacity');
  if (!b || b.status !== 'Confirmed') throw new ApiError(409, 'Booking is not open');
  if (d.guests > b.venue.capacity) throw new ApiError(400, `The venue holds at most ${b.venue.capacity} guests`);
  const n = b.eventOrders.length;
  const needsApproval = !!(await Property.findOne())?.settings?.banquet?.eventOrderApproval;
  const saved = await BanquetBooking.findOneAndUpdate({ _id: b._id, status: 'Confirmed', eventOrders: { $size: n } }, { $push: { eventOrders: { ...d, version: n + 1, approval: needsApproval ? 'Pending' : 'Approved', by: req.user.name, at: new Date() } } }, { new: true });
  if (!saved) throw new ApiError(409, 'The event order changed meanwhile. Reload and try again');
  if (needsApproval) await approvals.createRequest(req, { type: 'Event order', referenceModel: 'BanquetBooking', referenceId: b._id, referenceLabel: `${b.reference} event order v${n + 1}`, payload: { version: n + 1 }, comments: 'Event order change' });
  await log(req, 'event-order', 'BanquetBooking', saved); res.json({ success: true, data: saved, pendingApproval: needsApproval });
}));
router.get('/bookings/:id/event-order', wrap(async (req, res) => {
  const assigned = await EmployeeTask.exists({ 'link.id': req.params.id, assigneeUser: req.user._id, status: { $ne: 'Cancelled' } });
  if (!assigned && !can(req, 'banquet.view')) throw new ApiError(403, 'You have no task for this event');
  const b = await BanquetBooking.findById(req.params.id).select('reference eventType guests start end status venue eventOrders').populate('venue', 'name');
  if (!b) throw new ApiError(404, 'Booking not found');
  // Departments only see a version that has not been held back or rejected.
  if (!can(req, 'banquet.manage')) b.eventOrders = b.eventOrders.filter((v) => v.approval !== 'Pending' && v.approval !== 'Rejected');
  res.json({ success: true, data: b });
}));
// Department coordination uses the Phase 11 task system, including its department rules and notifications.
router.get('/task-assignees', rp('banquet.manage'), rp('staff.task.assign'), wrap(async (req, res) => res.json({ success: true, data: await tasks.assignees(req, req.query) })));
router.get('/bookings/:id/tasks', rp('banquet.view'), wrap(async (req, res) => res.json({ success: true, data: await EmployeeTask.find({ 'link.id': req.params.id }).populate('assignee', 'fullName').select('taskNumber title department status dueAt assignee progressNote') })));
router.post('/bookings/:id/tasks', rp('banquet.manage'), rp('staff.task.assign'), wrap(async (req, res) => {
  const d = parse(z.object({ department: z.string(), assigneeId: z.string().regex(/^[a-f0-9]{24}$/), title: z.string().trim().min(3), dueAt: z.string().optional(), priority: z.enum(['Low', 'Normal', 'High', 'Urgent']).default('Normal'), instructions: z.string().trim().max(1000).optional() }), req.body);
  const b = await BanquetBooking.findOne({ _id: req.params.id, status: 'Confirmed' });
  if (!b) throw new ApiError(409, 'Booking is not open');
  const data = await tasks.create(req, { ...d, description: `Banquet ${b.reference}. Event order: /banquet/bookings/${b._id}`, link: { type: 'BanquetBooking', id: b._id, label: b.reference } });
  res.status(201).json({ success: true, data });
}));

router.get('/pricing', rp('banquet.view'), wrap(async (_q, res) => res.json({ success: true, data: { taxPercent: (await Property.findOne())?.settings?.banquet?.taxPercent || 0, packages: await BanquetPackage.find().sort({ name: 1 }) } })));
router.put('/pricing/tax', rp('banquet.manage'), wrap(async (req, res) => {
  const { taxPercent } = parse(z.object({ taxPercent: z.coerce.number().min(0).max(100) }), req.body);
  const p = await Property.findOne(); p.set('settings.banquet', { ...(p.settings.banquet || {}), taxPercent }); p.markModified('settings'); await p.save();
  await audit(req, { action: 'update', module: 'Banquet', entity: 'Settings', newValue: { taxPercent } });
  res.json({ success: true });
}));
router.put('/settings/event-order-approval', rp('banquet.manage'), wrap(async (req, res) => {
  const { required } = parse(z.object({ required: z.boolean() }), req.body);
  const p = await Property.findOne(); p.set('settings.banquet', { ...(p.settings.banquet || {}), eventOrderApproval: required }); p.markModified('settings'); await p.save();
  await audit(req, { action: 'update', module: 'Banquet', entity: 'Settings', newValue: { eventOrderApproval: required } });
  res.json({ success: true });
}));
router.post('/pricing/packages', rp('banquet.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(2), basis: z.enum(['Per person', 'Fixed']), rate: z.coerce.number().min(0).max(1e8), includes: z.string().trim().max(500).optional(), active: z.boolean().default(true) }), req.body);
  const pk = await BanquetPackage.findOneAndUpdate({ name: d.name }, { basis: d.basis, ratePaise: Math.round(d.rate * 100), includes: d.includes, active: d.active }, { new: true, upsert: true });
  await log(req, 'save', 'BanquetPackage', pk); res.json({ success: true, data: pk });
}));

// Enquiry pipeline. 'Confirmed' is set only by creating a booking.
const STAGES = ['New', 'Contacted', 'Site Visit Scheduled', 'Quotation in Progress', 'Quotation Sent', 'Negotiation', 'Lost', 'Cancelled'];
const text = z.string().trim();
const enquiryIn = z.object({ customerName: text.min(2), phone: text.min(7), eventType: text.min(2), guests: z.coerce.number().int().min(1), email: text.email().optional().or(z.literal('')), company: text.optional(), source: text.optional(), requirements: text.optional(), expectedDate: z.coerce.date() });
router.get('/enquiries', rp('banquet.view'), wrap(async (_q, res) => res.json({ success: true, stages: STAGES, data: await BanquetEnquiry.find().sort({ createdAt: -1 }).limit(200) })));
router.post('/enquiries', rp('banquet.manage'), wrap(async (req, res) => {
  const e = await BanquetEnquiry.create({ ...parse(enquiryIn, req.body), reference: await Counter.next('ENQ', 4) });
  await log(req, 'create', 'BanquetEnquiry', e); res.status(201).json({ success: true, data: e });
}));
router.patch('/enquiries/:id', rp('banquet.manage'), wrap(async (req, res) => {
  const d = parse(enquiryIn.partial(), req.body);
  const e = await BanquetEnquiry.findOneAndUpdate({ _id: req.params.id, booking: null }, { ...d, $push: { notes: { text: `Details edited: ${Object.keys(d).join(', ')}`, status: 'Edited', by: req.user.name, at: new Date() } } }, { new: true });
  if (!e) throw new ApiError(409, 'Enquiry not found or already booked');
  await log(req, 'edit', 'BanquetEnquiry', e); res.json({ success: true, data: e });
}));
router.post('/enquiries/:id/follow-up', rp('banquet.manage'), wrap(async (req, res) => {
  const b = parse(z.object({ status: z.enum(STAGES), note: text.min(2), followUpOn: z.coerce.date().optional() }), req.body);
  const e = await BanquetEnquiry.findOneAndUpdate({ _id: req.params.id, booking: null }, { status: b.status, followUpOn: b.followUpOn || null, $push: { notes: { text: b.note, status: b.status, by: req.user.name, at: new Date() } } }, { new: true });
  if (!e) throw new ApiError(409, 'Enquiry not found or already booked');
  await log(req, 'follow-up', 'BanquetEnquiry', e); res.json({ success: true, data: e });
}));
// Each revision is appended; earlier versions are never edited. Money is stored in integer paise.
router.post('/enquiries/:id/quotations', rp('banquet.manage'), wrap(async (req, res) => {
  const b = parse(z.object({ validUntil: z.coerce.date(), items: z.array(z.object({ description: text.min(2), quantity: z.coerce.number().int().min(1), unitPrice: z.coerce.number().min(0).max(1e8) })).min(1), discount: z.coerce.number().min(0).optional(), discountReason: text.optional() }), req.body);
  if (b.validUntil < new Date()) throw new ApiError(400, 'Validity date is in the past');
  const current = await BanquetEnquiry.findById(req.params.id);
  if (!current || current.booking) throw new ApiError(409, 'Enquiry not found or already booked');
  if (current.quotations.at(-1)?.discountStatus === 'Pending') throw new ApiError(409, 'A discount is awaiting approval on the last quotation');
  const items = b.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPaise: Math.round(i.unitPrice * 100) }));
  const n = current.quotations.length;
  const subtotalPaise = items.reduce((s, i) => s + i.quantity * i.unitPaise, 0);
  const discountPaise = Math.round((b.discount || 0) * 100);
  if (discountPaise > subtotalPaise) throw new ApiError(400, 'Discount exceeds the subtotal');
  if (discountPaise && !b.discountReason) throw new ApiError(400, 'Give a reason for the discount');
  const taxPercent = (await Property.findOne())?.settings?.banquet?.taxPercent || 0;
  const taxPaise = Math.round(((subtotalPaise - discountPaise) * taxPercent) / 100);
  const e = await BanquetEnquiry.findOneAndUpdate({ _id: current._id, quotations: { $size: n } }, { $push: { quotations: { version: n + 1, items, validUntil: b.validUntil, totalPaise: subtotalPaise - discountPaise + taxPaise, subtotalPaise, discountPaise, discountReason: b.discountReason, discountStatus: discountPaise ? 'Pending' : undefined, taxPercent, taxPaise, by: req.user.name, at: new Date() } } }, { new: true });
  if (!e) throw new ApiError(409, 'Quotation changed meanwhile. Reload and try again');
  if (discountPaise) await approvals.createRequest(req, { type: 'Banquet discount', referenceModel: 'BanquetEnquiry', referenceId: e._id, referenceLabel: `${e.reference} quotation v${n + 1}`, payload: { version: n + 1 }, amount: discountPaise / 100, comments: b.discountReason });
  await log(req, 'quote', 'BanquetEnquiry', e); res.status(201).json({ success: true, data: e });
}));
module.exports = router;
