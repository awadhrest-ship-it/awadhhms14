const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp, can } = require('../middleware/auth');
const HotelEvent = require('../models/HotelEvent');
const { BanquetBooking } = require('../models/banquet');
const { Counter, Vendor, EmployeeTask } = require('../models');
const tasks = require('../services/staff/tasks');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const text = z.string().trim().min(2).max(500);
const id = z.string().regex(/^[a-f0-9]{24}$/);
const money = z.coerce.number().min(0).max(1e9);
const paise = (n) => Math.round(n * 100);
const CATEGORIES = ['Wedding', 'Conference', 'Meeting', 'Training', 'Corporate', 'Cultural', 'Private celebration', 'Hotel event', 'Outdoor', 'Promotional'];
const NEXT = { Planning: ['Confirmed', 'Cancelled'], Confirmed: ['In Progress', 'Cancelled'], 'In Progress': ['Completed'] };
const change = async (req, res, filter, update, note) => {
  const e = await HotelEvent.findOneAndUpdate({ _id: req.params.id, status: { $nin: ['Completed', 'Cancelled'] }, ...filter }, { ...update, $push: { ...update.$push, history: { note, by: req.user.name, at: new Date() } } }, { new: true });
  if (!e) throw new ApiError(409, 'The event is closed or has changed. Reload');
  await audit(req, { action: 'update', module: 'Events', entity: 'HotelEvent', entityId: e._id, entityLabel: e.reference, newValue: { note, status: e.status } });
  res.json({ success: true, data: e });
};

router.get('/overview', rp('event.view'), wrap(async (_q, res) => {
  const [events, bookings, vendors, eventTasks] = await Promise.all([HotelEvent.find().sort({ start: 1 }).limit(300), BanquetBooking.find({ status: 'Confirmed', end: { $gte: new Date() } }).select('reference customerName eventType start end').sort({ start: 1 }),
    Vendor.find().select('name').sort({ name: 1 }), EmployeeTask.find({ 'link.type': 'HotelEvent' }).select('title status department link')]);
  res.json({ success: true, data: { events, bookings, vendors, tasks: eventTasks }, meta: { CATEGORIES, NEXT } });
}));
router.post('/', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: text, category: z.enum(CATEGORIES), organiser: text, location: text, start: z.coerce.date(), end: z.coerce.date(), attendance: z.coerce.number().int().min(1), budget: money, booking: id.optional() }), req.body);
  if (d.booking) {
    const b = await BanquetBooking.findOne({ _id: d.booking, status: 'Confirmed' });
    if (!b) throw new ApiError(400, 'Choose a confirmed banquet booking');
    if (await HotelEvent.exists({ booking: b._id, status: { $ne: 'Cancelled' } })) throw new ApiError(409, 'That booking already has an event');
    d.start = b.start; d.end = b.end; // the venue schedule stays with Banquet
  }
  if (d.end <= d.start) throw new ApiError(400, 'End must be after start');
  if (!d.booking && await HotelEvent.exists({ location: d.location, status: { $ne: 'Cancelled' }, start: { $lt: d.end }, end: { $gt: d.start } })) throw new ApiError(409, 'Another event uses that location at that time');
  const e = await HotelEvent.create({ ...d, budgetPaise: paise(d.budget), reference: await Counter.next('EVT', 4), history: [{ note: 'Created', by: req.user.name, at: new Date() }] });
  await audit(req, { action: 'create', module: 'Events', entity: 'HotelEvent', entityId: e._id, entityLabel: e.reference, newValue: e });
  res.status(201).json({ success: true, data: e });
}));
router.patch('/:id', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: text, organiser: text, attendance: z.coerce.number().int().min(1), budget: money }).partial(), req.body);
  const { budget, ...rest } = d;
  await change(req, res, {}, { ...rest, ...(budget != null && { budgetPaise: paise(budget) }) }, `Edited: ${Object.keys(d).join(', ')}`);
}));
router.post('/:id/checklist', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ item: text, due: z.coerce.date() }), req.body);
  await change(req, res, {}, { $push: { checklist: d } }, `Added: ${d.item}`);
}));
router.post('/:id/checklist/:item', rp('event.manage'), wrap(async (req, res) => change(req, res, { 'checklist._id': req.params.item }, { 'checklist.$.done': true }, 'Checklist item done')));
router.post('/:id/vendors', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ vendor: id.optional(), name: z.string().trim().optional(), service: text, quoted: money }), req.body);
  const v = d.vendor ? await Vendor.findById(d.vendor) : null;
  if (!v && !d.name) throw new ApiError(400, 'Choose a vendor or enter an outside vendor name');
  await change(req, res, {}, { $push: { vendors: { vendor: v?._id, name: v?.name || d.name, service: d.service, quotedPaise: paise(d.quoted) } } }, `Vendor: ${v?.name || d.name}`);
}));
router.post('/:id/vendors/:vendorId', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ finalCost: money, paymentReference: z.string().trim().max(80).optional() }), req.body);
  await change(req, res, { 'vendors._id': req.params.vendorId }, { 'vendors.$.finalPaise': paise(d.finalCost), 'vendors.$.paymentReference': d.paymentReference }, 'Vendor final cost recorded');
}));
router.post('/:id/status', rp('event.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ status: z.string(), note: text }), req.body);
  const e = await HotelEvent.findById(req.params.id);
  if (!e || !NEXT[e.status]?.includes(d.status)) throw new ApiError(409, 'That status change is not allowed');
  if (d.status === 'Completed' && e.checklist.some((c) => !c.done)) throw new ApiError(409, 'Finish the checklist before completing the event');
  await change(req, res, { status: e.status }, { status: d.status, ...(d.status === 'Completed' && { review: d.note }) }, `${d.status}: ${d.note}`);
}));
router.post('/:id/tasks', rp('event.manage'), wrap(async (req, res) => {
  if (!can(req, 'staff.task.assign')) throw new ApiError(403, 'You cannot assign staff tasks');
  const e = await HotelEvent.findOne({ _id: req.params.id, status: { $nin: ['Completed', 'Cancelled'] } });
  if (!e) throw new ApiError(409, 'Event is closed');
  const d = parse(z.object({ department: text, assigneeId: id, title: text }), req.body);
  res.status(201).json({ success: true, data: await tasks.create(req, { ...d, priority: 'Normal', description: `Event ${e.reference}: ${e.name}`, link: { type: 'HotelEvent', id: e._id, label: e.reference } }) });
}));
router.get('/assignees', rp('event.manage'), rp('staff.task.assign'), wrap(async (req, res) => res.json({ success: true, data: await tasks.assignees(req, req.query) })));
module.exports = router;
