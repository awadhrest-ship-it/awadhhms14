const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp } = require('../middleware/auth');
const { LaundryService, LaundryOrder, LinenBatch } = require('../models/laundry');
const { Folio, Reservation, Counter } = require('../models');
const { InventoryItem, InventoryCategory } = require('../models');
const stock = require('../services/inventory/stock');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const approvals = require('../services/approvals');
// An approved adjustment is a credit on the guest bill, posted once under its own reference.
approvals.registerHandler('Laundry adjustment', { apply: async (ar, req) => {
  const order = await LaundryOrder.findById(ar.referenceId); const adj = order?.adjustments.id(ar.payload.adjustment);
  if (!adj || adj.status !== 'Pending') return;
  const sourceRef = `laundry-adj:${adj._id}`;
  await Folio.updateOne({ _id: order.folio, status: 'Open', 'charges.sourceRef': { $ne: sourceRef } }, { $push: { charges: { type: 'Other', description: `Laundry credit ${order.reference}: ${adj.reason}`, unitPrice: -adj.amountPaise / 100, amount: -adj.amountPaise / 100, source: 'laundry', sourceRef, sourceModel: 'LaundryOrder', sourceId: order._id, postedBy: req.user._id } } });
  if (!await Folio.exists({ _id: order.folio, 'charges.sourceRef': sourceRef })) throw new ApiError(409, 'The guest bill is closed; the credit could not be posted');
  const folio = await Folio.findById(order.folio); await folio.recalc(); await folio.save();
  adj.status = 'Approved'; await order.save();
}, onReject: async (ar) => { await LaundryOrder.updateOne({ _id: ar.referenceId, 'adjustments._id': ar.payload.adjustment }, { 'adjustments.$.status': 'Rejected' }); } });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const log = (req, action, entity, doc) => audit(req, { action, module: 'Laundry', entity, entityId: doc._id, entityLabel: doc.reference || doc.name, newValue: doc });
// Allowed moves. Charges post on collection, so only a request not yet collected can be cancelled.
const FLOW = { Requested: ['Collected', 'Cancelled'], Collected: ['Processing'], Processing: ['Quality Check'], 'Quality Check': ['Ready', 'Processing'], Ready: ['Delivered'], Delivered: ['Issue Reported'] };
const id = z.string().regex(/^[a-f0-9]{24}$/);
const text = z.string().trim().max(500).optional();

router.get('/services', rp('laundry.view'), wrap(async (_q, res) => res.json({ success: true, data: await LaundryService.find().sort({ name: 1 }) })));
router.post('/services', rp('laundry.configure'), wrap(async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(2), rate: z.coerce.number().positive().max(1e6), turnaroundHours: z.coerce.number().int().min(1).max(336), active: z.boolean().default(true) }), req.body);
  const s = await LaundryService.findOneAndUpdate({ name: d.name }, { ratePaise: Math.round(d.rate * 100), turnaroundHours: d.turnaroundHours, active: d.active }, { new: true, upsert: true });
  await log(req, 'save', 'LaundryService', s); res.json({ success: true, data: s });
}));
router.get('/stays', rp('laundry.manage'), wrap(async (_q, res) => {
  const folios = await Folio.find({ status: 'Open' }).populate('reservation', 'status').populate('guest', 'firstName lastName').populate('room', 'number');
  res.json({ success: true, data: folios.filter((f) => f.reservation?.status === 'Checked In').map((f) => ({ folio: f._id, room: f.room?.number, guest: `${f.guest?.firstName || ''} ${f.guest?.lastName || ''}`.trim() })) });
}));
router.get('/orders', rp('laundry.view'), wrap(async (_q, res) => res.json({ success: true, flow: FLOW, data: await LaundryOrder.find().sort({ createdAt: -1 }).limit(200) })));
router.post('/orders', rp('laundry.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ folio: id, key: z.string().min(8).max(80), instructions: text, items: z.array(z.object({ service: id, description: z.string().trim().min(2), quantity: z.coerce.number().int().min(1).max(500), colour: text, condition: text })).min(1) }), req.body);
  const same = await LaundryOrder.findOne({ requestKey: d.key });
  if (same) return res.json({ success: true, data: same });
  const folio = await Folio.findOne({ _id: d.folio, status: 'Open' }).populate('guest', 'firstName lastName').populate('room', 'number');
  if (!folio || !await Reservation.exists({ _id: folio.reservation, status: 'Checked In' })) throw new ApiError(409, 'The guest is not checked in');
  const services = await LaundryService.find({ _id: { $in: d.items.map((i) => i.service) }, active: true });
  let hours = 0;
  const items = d.items.map((i) => {
    const s = services.find((x) => String(x._id) === i.service);
    if (!s) throw new ApiError(400, 'A chosen service is not available');
    hours = Math.max(hours, s.turnaroundHours);
    return { ...i, service: s.name, ratePaise: s.ratePaise };
  });
  const order = await LaundryOrder.create({ reference: await Counter.next('LDY', 5), requestKey: d.key, folio: folio._id, reservation: folio.reservation, guest: folio.guest?._id, guestName: `${folio.guest?.firstName || ''} ${folio.guest?.lastName || ''}`.trim(), roomNumber: folio.room?.number, items, instructions: d.instructions,
    totalPaise: items.reduce((s, i) => s + i.quantity * i.ratePaise, 0), dueAt: new Date(Date.now() + hours * 36e5), history: [{ status: 'Requested', by: req.user.name, at: new Date() }] });
  await log(req, 'create', 'LaundryOrder', order); res.status(201).json({ success: true, data: order });
}));
router.post('/orders/:id/status', rp('laundry.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ status: z.string(), note: text }), req.body);
  const order = await LaundryOrder.findById(req.params.id);
  if (!order || !FLOW[order.status]?.includes(d.status)) throw new ApiError(409, 'That status change is not allowed');
  if (['Cancelled', 'Issue Reported'].includes(d.status) && !d.note) throw new ApiError(400, 'Add a note explaining why');
  if (d.status === 'Collected') {
    const sourceRef = `laundry:${order._id}`;
    // One atomic, idempotent push: the same reference can never be charged twice.
    const r = await Folio.updateOne({ _id: order.folio, status: 'Open', 'charges.sourceRef': { $ne: sourceRef } }, { $push: { charges: { type: 'Other', description: `Laundry ${order.reference}`, unitPrice: order.totalPaise / 100, amount: order.totalPaise / 100, source: 'laundry', sourceRef, sourceModel: 'LaundryOrder', sourceId: order._id, postedBy: req.user._id } } });
    if (!r.matchedCount && !await Folio.exists({ _id: order.folio, 'charges.sourceRef': sourceRef })) throw new ApiError(409, 'The guest bill is closed, so laundry cannot be collected against it');
    const folio = await Folio.findById(order.folio); await folio.recalc(); await folio.save();
    const stay = await Reservation.findById(folio.reservation); if (stay) await require('../services/reservations').refreshPaymentStatus(stay);
  }
  const updated = await LaundryOrder.findOneAndUpdate({ _id: order._id, status: order.status }, { status: d.status, ...(order.status === 'Quality Check' && d.status === 'Processing' && { $inc: { rewashes: 1 } }), ...(d.status === 'Collected' && { chargedAt: new Date() }), $push: { history: { status: d.status, note: d.note, by: req.user.name, at: new Date() } } }, { new: true });
  if (!updated) throw new ApiError(409, 'The order changed meanwhile. Reload and try again');
  await log(req, 'status', 'LaundryOrder', updated); res.json({ success: true, data: updated });
}));
router.post('/orders/:id/adjustment', rp('laundry.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ amount: z.coerce.number().positive().max(1e6), reason: z.string().trim().min(5).max(300) }), req.body);
  const order = await LaundryOrder.findById(req.params.id);
  if (!order || !order.chargedAt) throw new ApiError(409, 'Only charged laundry can be adjusted');
  const paise = Math.round(d.amount * 100);
  const used = order.adjustments.filter((a) => a.status !== 'Rejected').reduce((s, a) => s + a.amountPaise, 0);
  if (paise + used > order.totalPaise) throw new ApiError(400, 'Credits cannot exceed the amount charged');
  if (order.adjustments.some((a) => a.status === 'Pending')) throw new ApiError(409, 'An adjustment is already awaiting approval');
  order.adjustments.push({ amountPaise: paise, reason: d.reason, status: 'Pending', by: req.user.name, at: new Date() }); await order.save();
  const adj = order.adjustments.at(-1);
  await approvals.createRequest(req, { type: 'Laundry adjustment', referenceModel: 'LaundryOrder', referenceId: order._id, referenceLabel: order.reference, payload: { adjustment: String(adj._id) }, amount: d.amount, comments: d.reason });
  await log(req, 'adjustment', 'LaundryOrder', order); res.status(202).json({ success: true, pendingApproval: true, data: order });
}));
// Hotel linen and uniforms
const LINEN_DEPARTMENTS = ['Housekeeping', 'Restaurant', 'Kitchen', 'Front Office'];
const outstanding = async (department, item) => (await LinenBatch.find({ department, status: { $ne: 'Closed' }, 'lines.item': item })).reduce((s, b) => s + b.lines.filter((l) => String(l.item) === String(item)).reduce((n, l) => n + l.sent, 0), 0);
const linenItems = async () => InventoryItem.find({ active: true, category: { $in: await InventoryCategory.find({ key: /linen|uniform/i }).distinct('_id') } }).sort({ name: 1 });
router.get('/linen', rp('laundry.view'), wrap(async (req, res) => {
  const department = LINEN_DEPARTMENTS.includes(req.query.department) ? req.query.department : 'Housekeeping';
  const items = await Promise.all((await linenItems()).map(async (i) => {
    const total = await stock.onHand(i._id, department); const inLaundry = await outstanding(department, i._id);
    return { _id: i._id, name: i.name, unit: i.baseUnit, total, inLaundry, clean: total - inLaundry };
  }));
  res.json({ success: true, departments: LINEN_DEPARTMENTS, data: { items, batches: await LinenBatch.find({ department }).sort({ createdAt: -1 }).limit(100) } });
}));
router.post('/linen/batches', rp('laundry.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ department: z.enum(LINEN_DEPARTMENTS), lines: z.array(z.object({ item: id, sent: z.coerce.number().int().min(1) })).min(1) }), req.body);
  const allowed = await linenItems(); const lines = [];
  if (new Set(d.lines.map((l) => l.item)).size !== d.lines.length) throw new ApiError(400, 'List each item once');
  for (const l of d.lines) {
    const item = allowed.find((x) => String(x._id) === l.item);
    if (!item) throw new ApiError(400, 'Choose a linen or uniform item');
    if (l.sent > await stock.onHand(item._id, d.department) - await outstanding(d.department, item._id)) throw new ApiError(409, `Not enough ${item.name} available to send`);
    lines.push({ ...l, itemName: item.name, unit: item.baseUnit });
  }
  const b = await LinenBatch.create({ reference: await Counter.next('LNB', 5), department: d.department, lines, history: [{ status: 'Soiled', by: req.user.name, at: new Date() }] });
  await log(req, 'create', 'LinenBatch', b); res.status(201).json({ success: true, data: b });
}));
router.post('/linen/batches/:id/wash', rp('laundry.manage'), wrap(async (req, res) => {
  const b = await LinenBatch.findOneAndUpdate({ _id: req.params.id, status: 'Soiled' }, { status: 'Washing', $push: { history: { status: 'Washing', by: req.user.name, at: new Date() } } }, { new: true });
  if (!b) throw new ApiError(409, 'Batch is not waiting to be washed');
  await log(req, 'wash', 'LinenBatch', b); res.json({ success: true, data: b });
}));
// Linen can come back in parts. Each receipt is recorded atomically, then its damage / loss is posted to Phase 4 under a key of its own.
const postReceipt = async (req, b, r) => {
  for (const [field, type] of [['damaged', 'Damaged'], ['lost', 'Stock Out']]) {
    const lines = r.lines.filter((l) => l[field] > 0).map((l) => ({ item: l.item, quantity: l[field], unit: b.lines.find((x) => String(x.item) === String(l.item)).unit, fromDepartment: b.department }));
    if (lines.length) await stock.postMovement(req, { type, source: 'laundry', trusted: true, rawKey: true, idempotencyKey: `linen:${b._id}:${r.seq}:${field}`, reason: `Linen ${field} in ${b.reference}`, reference: b.reference, lines });
  }
  await LinenBatch.updateOne({ _id: b._id, 'receipts.seq': r.seq }, { 'receipts.$.posted': true });
};
router.post('/linen/batches/:id/receive', rp('laundry.manage'), wrap(async (req, res) => {
  let b = await LinenBatch.findById(req.params.id);
  if (!b || b.status !== 'Washing') throw new ApiError(409, 'Batch is not ready to receive');
  for (const r of b.receipts.filter((x) => !x.posted)) await postReceipt(req, b, r); // finish anything an earlier request left half done
  const n = z.coerce.number().int().min(0);
  const d = parse(z.object({ lines: z.array(z.object({ item: id, returned: n, damaged: n, lost: n })).min(1) }), req.body);
  const take = d.lines.filter((x) => x.returned + x.damaged + x.lost > 0);
  if (!take.length) throw new ApiError(400, 'Enter the quantities received');
  const inc = {};
  for (const x of take) {
    const idx = b.lines.findIndex((l) => String(l.item) === x.item);
    if (idx < 0) throw new ApiError(400, 'Item is not in this batch');
    const l = b.lines[idx]; const done = (l.returned || 0) + (l.damaged || 0) + (l.lost || 0);
    if (done + x.returned + x.damaged + x.lost > l.sent) throw new ApiError(400, `${l.itemName}: more than the ${l.sent - done} still outstanding`);
    for (const f of ['returned', 'damaged', 'lost']) if (x[f]) inc[`lines.${idx}.${f}`] = x[f];
  }
  const seq = b.receipts.length + 1;
  const updated = await LinenBatch.findOneAndUpdate({ _id: b._id, status: 'Washing', receipts: { $size: b.receipts.length } }, { $inc: inc, $push: { receipts: { seq, lines: take.map((x) => ({ item: x.item, returned: x.returned, damaged: x.damaged, lost: x.lost })), by: req.user.name, at: new Date() } } }, { new: true });
  if (!updated) throw new ApiError(409, 'The batch changed meanwhile. Reload and try again');
  await postReceipt(req, updated, updated.receipts.at(-1));
  if (updated.lines.every((l) => (l.returned || 0) + (l.damaged || 0) + (l.lost || 0) >= l.sent)) { updated.status = 'Closed'; updated.history.push({ status: 'Closed', by: req.user.name, at: new Date() }); await updated.save(); }
  await log(req, 'receive', 'LinenBatch', updated); res.json({ success: true, data: updated });
}));
module.exports = router;
