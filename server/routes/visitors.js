const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp, can } = require('../middleware/auth');
const Visitor = require('../models/Visitor');
const { Counter, Property, User } = require('../models');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');
const { notify } = require('../services/notify');

const CATEGORIES = ['Guest visitor', 'Business', 'Vendor', 'Contractor', 'Interview', 'Delivery', 'Event', 'Official', 'Other'];
const DEFAULT_APPROVAL = ['Guest visitor', 'Contractor', 'Interview'];
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const approvalList = async () => (await Property.findOne())?.settings?.visitor?.approvalCategories || DEFAULT_APPROVAL;
const step = (req, status) => ({ status, at: new Date(), by: req.user.name });
const log = (req, action, v) => audit(req, { action, module: 'Visitors', entity: 'Visitor', entityId: v._id, entityLabel: v.passNumber, newValue: { status: v.status } });
const input = z.object({
  name: z.string().trim().min(2), phone: z.string().trim().regex(/^\+?\d{7,15}$/, 'digits only'), category: z.enum(CATEGORIES), purpose: z.string().trim().min(3),
  host: z.string().regex(/^[a-f0-9]{24}$/), expectedExit: z.coerce.date(), organisation: z.string().optional(), gate: z.string().optional(), vehicle: z.string().optional(),
  companions: z.coerce.number().int().min(0).max(50).default(0), idType: z.string().optional(), idLast4: z.string().regex(/^[A-Za-z0-9]{4}$/).optional().or(z.literal('')),
});

router.get('/meta', rp('visitor.view'), wrap(async (_q, res) => res.json({ success: true, data: {
  categories: CATEGORIES, approvalCategories: await approvalList(), hosts: await User.find({ active: true }).select('name department').sort({ name: 1 }),
} })));
router.put('/settings', rp('visitor.configure'), wrap(async (req, res) => {
  const { approvalCategories } = parse(z.object({ approvalCategories: z.array(z.enum(CATEGORIES)) }), req.body);
  const p = await Property.findOne(); p.set('settings.visitor', { approvalCategories }); p.markModified('settings'); await p.save();
  await audit(req, { action: 'update', module: 'Visitors', entity: 'Settings', newValue: { approvalCategories } });
  res.json({ success: true, data: { approvalCategories } });
}));
router.get('/', rp('visitor.view'), wrap(async (req, res) => {
  const { view, date } = req.query; const q = {};
  if (view === 'inside') q.inside = true;
  if (view === 'overdue') Object.assign(q, { inside: true, expectedExit: { $lt: new Date() } });
  if (view === 'expected') q.status = { $in: ['Awaiting Approval', 'Approved'] };
  if (date) { const from = new Date(`${date}T00:00:00+05:30`); if (Number.isNaN(+from)) throw new ApiError(400, 'Invalid date'); q.createdAt = { $gte: from, $lt: new Date(+from + 864e5) }; }
  res.json({ success: true, data: await Visitor.find(q).populate('host', 'name').sort({ createdAt: -1 }).limit(500) });
}));
router.post('/', rp('visitor.manage'), wrap(async (req, res) => {
  const b = parse(input, req.body);
  if (!await User.exists({ _id: b.host, active: true })) throw new ApiError(400, 'Choose an active host');
  const status = (await approvalList()).includes(b.category) ? 'Awaiting Approval' : 'Approved';
  const v = await Visitor.create({ ...b, status, passNumber: await Counter.next('VIS', 5), history: [step(req, status)] });
  if (status === 'Awaiting Approval') await notify({ type: 'visitor.approval', title: 'Visitor awaiting your approval', message: `${v.name} (${v.category})`, link: '/visitors', user: b.host });
  await log(req, 'create', v); res.status(201).json({ success: true, data: v });
}));
// Hosts from any department may see and decide their own visitors, so there is no module guard here.
router.get('/mine', wrap(async (req, res) => res.json({ success: true, data: await Visitor.find({ host: req.user._id, status: 'Awaiting Approval' }).select('passNumber name category purpose status') })));
router.post('/:id/decision', wrap(async (req, res) => {
  const { approve, reason } = parse(z.object({ approve: z.boolean(), reason: z.string().trim().optional() }), req.body);
  if (!approve && !reason) throw new ApiError(400, 'A rejection reason is required');
  const q = { _id: req.params.id, status: 'Awaiting Approval' };
  if (!can(req, 'visitor.approve')) q.host = req.user._id;
  const status = approve ? 'Approved' : 'Rejected';
  const v = await Visitor.findOneAndUpdate(q, { status, decidedBy: req.user._id, decidedAt: new Date(), rejectionReason: reason, $push: { history: step(req, status) } }, { new: true });
  if (!v) throw new ApiError(409, 'No pending visitor that you can decide');
  await log(req, status.toLowerCase(), v); res.json({ success: true, data: v });
}));
const move = (path, from, to, extra) => router.post(`/:id/${path}`, rp('visitor.manage'), wrap(async (req, res) => {
  const more = extra(req);
  let v;
  try { v = await Visitor.findOneAndUpdate({ _id: req.params.id, status: from }, { status: to, ...more, $push: { history: step(req, to) } }, { new: true }); }
  catch (e) { if (e.code === 11000) throw new ApiError(409, 'This visitor is already inside on another pass'); throw e; }
  if (!v) throw new ApiError(409, `Visitor is not ${from.toLowerCase()}`);
  await log(req, path, v); res.json({ success: true, data: v });
}));
move('check-in', 'Approved', 'Inside', () => ({ inside: true, entryAt: new Date() }));
move('check-out', 'Inside', 'Exited', (req) => ({ inside: false, exitAt: new Date(), passReturned: req.body?.passReturned !== false }));
module.exports = router;
