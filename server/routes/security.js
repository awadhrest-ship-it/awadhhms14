const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp } = require('../middleware/auth');
const { Incident, LogEntry, Handover, KeyItem, PatrolRoute } = require('../models/security');
const Visitor = require('../models/Visitor');
const { Counter, User, Role } = require('../models');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');
const { notify } = require('../services/notify');

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const text = z.string().trim().min(2).max(2000);
const optional = z.string().trim().max(2000).optional();
const entry = (req, action, note) => ({ action, note, by: req.user.name, at: new Date() });
const done = async (req, res, action, doc, code = 200) => {
  await audit(req, { action, module: 'Security', entity: doc.constructor.modelName, entityId: doc._id, entityLabel: doc.reference || doc.code || doc.name, newValue: { status: doc.status } });
  res.status(code).json({ success: true, data: doc });
};
const CATEGORIES = ['Guest', 'Theft', 'Property damage', 'Suspicious activity', 'Safety', 'Medical', 'Fire / smoke', 'Disturbance', 'Unauthorised access', 'Staff', 'Lost property', 'Vehicle', 'Other'];
const SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];
const FLOW = { Reported: ['Acknowledged', 'Escalated'], Acknowledged: ['Under Investigation', 'Escalated'], 'Under Investigation': ['Action Required', 'Escalated', 'Resolved'], Escalated: ['Under Investigation', 'Action Required', 'Resolved'], 'Action Required': ['Resolved', 'Escalated'], Resolved: ['Closed', 'Under Investigation'] };
const escalate = (i) => notify({ type: 'security.incident', title: `${i.severity} security incident ${i.reference}`, message: `${i.category} at ${i.location}`, link: '/security', severity: 'urgent', permission: 'security.manage' });

router.get('/overview', rp('security.view'), wrap(async (_q, res) => {
  const [incidents, logs, handovers, keys, routes, visitorsInside, roles] = await Promise.all([
    Incident.find().sort({ createdAt: -1 }).limit(100), LogEntry.find().sort({ createdAt: -1 }).limit(100), Handover.find().sort({ createdAt: -1 }).limit(20).populate('outgoing incoming', 'name'),
    KeyItem.find().sort({ code: 1 }), PatrolRoute.find().sort({ name: 1 }), Visitor.countDocuments({ inside: true }), Role.find({ permissions: 'security.record' }).distinct('_id')]);
  const staff = await User.find({ role: { $in: roles }, active: true }).select('name');
  const patrols = routes.map((r) => ({ ...r.toObject(), overdue: r.checkpoints.filter((c) => Date.now() - (c.lastAt || r.createdAt) > r.everyMinutes * 6e4).map((c) => c.name) }));
  res.json({ success: true, data: { incidents, logs, handovers, keys, patrols, visitorsInside, staff }, meta: { CATEGORIES, SEVERITIES, FLOW } });
}));
router.post('/incidents', rp('security.record'), wrap(async (req, res) => {
  const d = parse(z.object({ category: z.enum(CATEGORIES), severity: z.enum(SEVERITIES), location: text, description: text, persons: optional, witnesses: optional }), req.body);
  const i = await Incident.create({ ...d, occurredAt: new Date(), reference: await Counter.next('INC', 5), history: [entry(req, 'Reported')] });
  if (['High', 'Critical'].includes(i.severity)) await escalate(i);
  await done(req, res, 'create', i, 201);
}));
router.post('/incidents/:id/status', rp('security.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ status: z.string(), note: text }), req.body);
  const current = await Incident.findById(req.params.id);
  if (!current || !FLOW[current.status]?.includes(d.status)) throw new ApiError(409, 'That status change is not allowed');
  const i = await Incident.findOneAndUpdate({ _id: current._id, status: current.status }, { status: d.status, assignee: req.user._id, ...(d.status === 'Resolved' && { resolution: d.note }), ...(d.status === 'Closed' && { closedAt: new Date() }), $push: { history: entry(req, d.status, d.note) } }, { new: true });
  if (!i) throw new ApiError(409, 'The incident changed meanwhile. Reload');
  if (d.status === 'Escalated') await escalate(i);
  await done(req, res, 'status', i);
}));
// Occurrence book is append-only: there is no edit or delete route.
router.post('/logs', rp('security.record'), wrap(async (req, res) => {
  const d = parse(z.object({ shift: text, location: text, observation: text, action: optional, handoverNote: optional }), req.body);
  await done(req, res, 'create', await LogEntry.create({ ...d, history: [entry(req, 'Recorded')] }), 201);
}));
router.post('/handovers', rp('security.record'), wrap(async (req, res) => {
  const d = parse(z.object({ incoming: z.string().regex(/^[a-f0-9]{24}$/), notes: text }), req.body);
  if (d.incoming === String(req.user._id)) throw new ApiError(400, 'Choose the person taking over');
  if (!await User.exists({ _id: d.incoming, active: true, role: { $in: await Role.find({ permissions: 'security.record' }).distinct('_id') } })) throw new ApiError(400, 'The incoming person must be active security staff');
  const snapshot = { openIncidents: await Incident.find({ status: { $ne: 'Closed' } }).distinct('reference'), keysOut: await KeyItem.find({ status: 'Issued' }).distinct('code'), visitorsInside: await Visitor.find({ inside: true }).distinct('passNumber') };
  await done(req, res, 'create', await Handover.create({ ...d, outgoing: req.user._id, snapshot, history: [entry(req, 'Handed over')] }), 201);
}));
router.post('/handovers/:id/acknowledge', rp('security.record'), wrap(async (req, res) => {
  const h = await Handover.findOneAndUpdate({ _id: req.params.id, incoming: req.user._id, acknowledgedAt: null }, { acknowledgedAt: new Date(), $push: { history: entry(req, 'Acknowledged') } }, { new: true });
  if (!h) throw new ApiError(409, 'Only the incoming person can acknowledge, once');
  await done(req, res, 'acknowledge', h);
}));
router.post('/keys', rp('security.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ code: text, area: text }), req.body);
  if (await KeyItem.exists({ code: d.code })) throw new ApiError(409, 'That key code already exists');
  await done(req, res, 'create', await KeyItem.create(d), 201);
}));
router.post('/keys/:id/move', rp('security.record'), wrap(async (req, res) => {
  const d = parse(z.object({ action: z.enum(['issue', 'return', 'lost']), issuedTo: optional }), req.body);
  if (d.action === 'issue' && !d.issuedTo) throw new ApiError(400, 'Who is receiving the key?');
  const [from, set] = { issue: ['Available', { status: 'Issued', issuedTo: d.issuedTo, issuedAt: new Date() }], return: ['Issued', { status: 'Available', issuedTo: null, issuedAt: null }], lost: ['Issued', { status: 'Lost' }] }[d.action];
  const k = await KeyItem.findOneAndUpdate({ _id: req.params.id, status: from }, { ...set, $push: { history: entry(req, d.action, d.issuedTo) } }, { new: true });
  if (!k) throw new ApiError(409, `Key is not ${from.toLowerCase()}`);
  await done(req, res, d.action, k);
}));
router.post('/patrols', rp('security.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: text, checkpoints: z.array(text).min(1), everyMinutes: z.coerce.number().int().min(5).max(1440), instructions: optional }), req.body);
  if (await PatrolRoute.exists({ name: d.name })) throw new ApiError(409, 'That route already exists');
  await done(req, res, 'create', await PatrolRoute.create({ ...d, checkpoints: d.checkpoints.map((name) => ({ name })) }), 201);
}));
router.post('/patrols/:id/check', rp('security.record'), wrap(async (req, res) => {
  const d = parse(z.object({ checkpoint: text, note: optional }), req.body);
  const r = await PatrolRoute.findOneAndUpdate({ _id: req.params.id, 'checkpoints.name': d.checkpoint }, { 'checkpoints.$.lastAt': new Date(), $push: { history: entry(req, d.checkpoint, d.note) } }, { new: true });
  if (!r) throw new ApiError(404, 'Checkpoint not found');
  await done(req, res, 'patrol', r);
}));
module.exports = router;
