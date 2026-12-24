const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp, can } = require('../middleware/auth');
const { HousekeepingReport: Report, Counter, Property } = require('../models');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const KIND = 'Lost & Found';
const CATEGORIES = ['Electronics', 'Jewellery', 'Clothing', 'Documents', 'Bags', 'Accessories', 'Cash / valuables', 'Personal belongings', 'Other'];
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const text = z.string().trim().min(2).max(500);
const entry = (req, status, note) => ({ at: new Date(), status, note, by: req.user._id, byName: req.user.name });
const retention = async () => (await Property.findOne())?.settings?.lostFound?.retentionDays || 90;
const change = async (req, res, filter, update, note) => {
  const r = await Report.findOneAndUpdate({ _id: req.params.id, kind: KIND, status: { $in: ['Found', 'In Storage'] }, ...filter }, { ...update, $push: { history: entry(req, update.status || update.claimState || 'Update', note) } }, { new: true });
  if (!r) throw new ApiError(409, 'That step is not allowed for this item now');
  await audit(req, { action: 'update', module: 'Lost & Found', entity: 'HousekeepingReport', entityId: r._id, entityLabel: r.reportNumber, newValue: { status: r.status, claimState: r.claimState, note } });
  res.json({ success: true, data: r });
};

// Staff who only report see their own items; custody roles see the whole register, including Phase 5 records.
router.get('/', rp('lostfound.report'), wrap(async (req, res) => {
  const q = { kind: KIND, ...(can(req, 'lostfound.manage') ? {} : { reportedBy: req.user._id }) };
  const days = await retention();
  const items = (await Report.find(q).sort({ createdAt: -1 }).limit(300).lean()).map((r) => ({ ...r, unclaimed: ['Found', 'In Storage'].includes(r.status) && Date.now() - new Date(r.eventDate) > days * 864e5 }));
  res.json({ success: true, categories: CATEGORIES, retentionDays: days, data: items });
}));
router.post('/', rp('lostfound.report'), wrap(async (req, res) => {
  const d = parse(z.object({ title: text, category: z.enum(CATEGORIES), location: text, description: z.string().trim().max(1000).optional(), clientKey: z.string().min(8).max(80) }), req.body);
  const same = await Report.findOne({ clientKey: d.clientKey });
  if (same) return res.json({ success: true, data: same });
  const r = await Report.create({ ...d, kind: KIND, status: 'Found', department: req.user.department, valuable: ['Jewellery', 'Cash / valuables', 'Documents', 'Electronics'].includes(d.category), reportedBy: req.user._id, reportedByName: req.user.name, reportNumber: `LF-${await Counter.next('LF', 4)}`, history: [entry(req, 'Found')] });
  await audit(req, { action: 'create', module: 'Lost & Found', entity: 'HousekeepingReport', entityId: r._id, entityLabel: r.reportNumber, newValue: { title: r.title } });
  res.status(201).json({ success: true, data: r });
}));
router.put('/settings', rp('lostfound.approve'), wrap(async (req, res) => {
  const { retentionDays } = parse(z.object({ retentionDays: z.coerce.number().int().min(1).max(3650) }), req.body);
  const p = await Property.findOne(); p.set('settings.lostFound', { retentionDays }); p.markModified('settings'); await p.save();
  await audit(req, { action: 'update', module: 'Lost & Found', entity: 'Settings', newValue: { retentionDays } });
  res.json({ success: true });
}));
router.post('/:id/store', rp('lostfound.manage'), wrap(async (req, res) => {
  const { note } = parse(z.object({ note: text }), req.body);
  await change(req, res, {}, { status: 'In Storage', storageLocation: note }, `Stored at ${note}`);
}));
router.post('/:id/contact', rp('lostfound.manage'), wrap(async (req, res) => {
  const { note } = parse(z.object({ note: text }), req.body);
  await change(req, res, {}, { claimState: 'Guest Contacted' }, note);
}));
router.post('/:id/claim', rp('lostfound.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ name: text, phone: text, idChecked: text }), req.body);
  await change(req, res, {}, { claim: d, claimState: 'Claim Requested' }, `Claim by ${d.name}`);
}));
router.post('/:id/approve', rp('lostfound.approve'), wrap(async (req, res) => change(req, res, { claimState: 'Claim Requested' }, { claimState: 'Approved for Return' }, 'Claim approved')));
router.post('/:id/return', rp('lostfound.manage'), wrap(async (req, res) => {
  const { note } = parse(z.object({ note: text }), req.body);
  // Valuables need an approved claim; other items need a recorded claim.
  await change(req, res, { $or: [{ claimState: 'Approved for Return' }, { claimState: 'Claim Requested', valuable: { $ne: true } }] }, { status: 'Returned', 'claim.returnedAt': new Date(), 'claim.returnedBy': req.user._id, 'claim.returnedByName': req.user.name, 'claim.notes': note }, note);
}));
router.post('/:id/dispose', rp('lostfound.approve'), wrap(async (req, res) => {
  const { note } = parse(z.object({ note: text }), req.body);
  await change(req, res, { eventDate: { $lte: new Date(Date.now() - (await retention()) * 864e5) }, claimState: { $ne: 'Claim Requested' } }, { status: 'Disposed', disposedReason: note }, note);
}));
// Reports taken from guests who have lost something. They are matched to found items by staff, never by sharing contact details.
const { LostReport } = require('../models/security');
router.get('/lost-reports', rp('lostfound.manage'), wrap(async (_q, res) => res.json({ success: true, data: await LostReport.find().sort({ createdAt: -1 }).limit(200) })));
router.post('/lost-reports', rp('lostfound.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ guestName: text, phone: text, roomNumber: z.string().trim().max(20).optional(), category: z.enum(CATEGORIES), description: text, lostWhere: text }), req.body);
  const r = await LostReport.create({ ...d, reference: `LR-${await Counter.next('LR', 4)}`, history: [{ action: 'Reported', by: req.user.name, at: new Date() }] });
  await audit(req, { action: 'create', module: 'Lost & Found', entity: 'LostReport', entityId: r._id, entityLabel: r.reference, newValue: { category: r.category } });
  res.status(201).json({ success: true, data: r });
}));
router.post('/lost-reports/:id/match', rp('lostfound.manage'), wrap(async (req, res) => {
  const { item } = parse(z.object({ item: z.string().regex(/^[a-f0-9]{24}$/) }), req.body);
  const found = await Report.findOneAndUpdate({ _id: item, kind: KIND, status: { $in: ['Found', 'In Storage'] } }, { claimState: 'Owner Identified', $push: { history: entry(req, 'Owner Identified', 'Matched to a guest lost report') } }, { new: true });
  if (!found) throw new ApiError(409, 'That item is not available to match');
  const r = await LostReport.findOneAndUpdate({ _id: req.params.id, status: 'Open' }, { status: 'Matched', matchedItem: found._id, $push: { history: { action: 'Matched', note: found.reportNumber, by: req.user.name, at: new Date() } } }, { new: true });
  if (!r) throw new ApiError(409, 'The lost report is not open');
  await audit(req, { action: 'match', module: 'Lost & Found', entity: 'LostReport', entityId: r._id, entityLabel: `${r.reference} to ${found.reportNumber}`, newValue: {} });
  res.json({ success: true, data: r });
}));
module.exports = router;
