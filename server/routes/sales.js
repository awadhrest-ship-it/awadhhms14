const router = require('express').Router();
const { z } = require('zod');
const { requirePermission: rp } = require('../middleware/auth');
const SalesAccount = require('../models/SalesAccount');
const { Commission } = SalesAccount;
const { Guest, Reservation, RatePlan } = require('../models');
const receivables = require('../services/finance/receivables');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
const parse = (schema, body) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
};
const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const TYPES = ['corporate', 'travel-agent'];
const STAGES = ['New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost', 'On Hold'];
const text = z.string().trim().max(500).optional();
const log = (req, action, a) => audit(req, { action, module: 'Sales', entity: 'SalesAccount', entityId: a._id, entityLabel: a.name, newValue: a });

router.get('/accounts', rp('sales.view'), wrap(async (req, res) => {
  const type = TYPES.includes(req.query.type) ? req.query.type : 'corporate';
  const accounts = await SalesAccount.find({ type }).sort({ name: 1 });
  res.json({ success: true, stages: STAGES, ratePlans: await RatePlan.find({ active: true }).select('name'), data: accounts });
}));
router.post('/accounts', rp('sales.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ type: z.enum(TYPES), name: z.string().trim().min(2).max(120), contact: text, phone: text, email: text, gstin: text, address: text, expectedRoomNights: z.coerce.number().int().min(0).optional() }), req.body);
  if (await SalesAccount.exists({ type: d.type, partyKey: norm(d.name) })) throw new ApiError(409, 'This account already exists');
  const a = await SalesAccount.create({ ...d, partyKey: norm(d.name), stage: 'New' });
  await log(req, 'create', a); res.status(201).json({ success: true, data: a });
}));
router.patch('/accounts/:id', rp('sales.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ contact: text, phone: text, email: text, gstin: text, address: text, expectedRoomNights: z.coerce.number().int().min(0).optional() }), req.body);
  const a = await SalesAccount.findByIdAndUpdate(req.params.id, d, { new: true });
  if (!a) throw new ApiError(404, 'Account not found');
  await log(req, 'edit', a); res.json({ success: true, data: a });
}));
router.post('/accounts/:id/activity', rp('sales.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ kind: z.enum(['Call', 'Meeting', 'Email', 'Site visit', 'Proposal', 'Complaint', 'Note']), note: z.string().trim().min(2).max(1000), stage: z.enum(STAGES), followUpOn: z.coerce.date().optional() }), req.body);
  const a = await SalesAccount.findByIdAndUpdate(req.params.id, { stage: d.stage, followUpOn: d.followUpOn || null, $push: { activities: { kind: d.kind, note: d.note, by: req.user.name, at: new Date() } } }, { new: true });
  if (!a) throw new ApiError(404, 'Account not found');
  await log(req, 'activity', a); res.json({ success: true, data: a });
}));
router.post('/accounts/:id/agreements', rp('sales.manage'), wrap(async (req, res) => {
  const d = parse(z.object({ validFrom: z.coerce.date(), validTo: z.coerce.date(), terms: z.string().trim().min(2).max(2000), creditLimit: z.coerce.number().min(0).optional(), commissionPercent: z.coerce.number().min(0).max(50).optional(), ratePlan: z.string().regex(/^[a-f0-9]{24}$/).optional() }), req.body);
  if (d.validTo <= d.validFrom) throw new ApiError(400, 'Expiry must be after the start date');
  const current = await SalesAccount.findById(req.params.id);
  if (!current) throw new ApiError(404, 'Account not found');
  if (current.type === 'corporate') delete d.commissionPercent;
  current.agreements.push({ ...d, createdBy: req.user.name }); await current.save();
  await log(req, 'agreement', current); res.status(201).json({ success: true, data: current });
}));
router.post('/accounts/:id/agreements/:agreement/approve', rp('sales.approve'), wrap(async (req, res) => {
  const a = await SalesAccount.findOneAndUpdate({ _id: req.params.id, agreements: { $elemMatch: { _id: req.params.agreement, approvedAt: null } } }, { 'agreements.$.approvedAt': new Date(), 'agreements.$.approvedBy': req.user.name }, { new: true });
  if (!a) throw new ApiError(409, 'Agreement not found or already approved');
  await log(req, 'approve', a); res.json({ success: true, data: a });
}));
// Every figure is derived live from reservations and Phase 12 receivables.
router.get('/accounts/:id/summary', rp('sales.view'), wrap(async (req, res) => {
  const a = await SalesAccount.findById(req.params.id);
  if (!a) throw new ApiError(404, 'Account not found');
  const field = a.type === 'corporate' ? 'corporate.name' : 'travelAgent.name';
  const pattern = new RegExp(`^\\s*${a.partyKey.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}\\s*$`, 'i');
  const stays = await Reservation.find({ guest: { $in: await Guest.find({ [field]: pattern }).distinct('_id') } }).sort({ checkIn: -1 });
  const live = stays.filter((r) => r.status !== 'Cancelled');
  const { rows } = await receivables.list(req, { partyType: a.type });
  const outstanding = rows.filter((r) => r.partyKey === a.partyKey);
  const ageing = { '0-30': 0, '31-60': 0, '61+': 0 };
  for (const r of outstanding) { const days = (Date.now() - new Date(r.billedDate)) / 864e5; ageing[days <= 30 ? '0-30' : days <= 60 ? '31-60' : '61+'] += r.outstandingMinor; }
  const now = new Date();
  const agreement = a.agreements.filter((g) => g.approvedAt && g.validFrom <= now && g.validTo >= now).at(-1);
  const owed = outstanding.reduce((s, r) => s + r.outstandingMinor, 0);
  const commission = a.agreements.filter((g) => g.approvedAt && g.commissionPercent).reduce((sum, g) => sum + stays.filter((r) => r.status === 'Checked Out' && r.checkIn >= g.validFrom && r.checkIn <= g.validTo).reduce((s, r) => s + Math.round(r.totalAmount * g.commissionPercent), 0), 0);
  res.json({ success: true, data: {
    bookings: stays.length, cancelled: stays.length - live.length,
    roomNights: live.reduce((s, r) => s + Math.max(1, Math.round((r.checkOut - r.checkIn) / 864e5)), 0),
    bookedValue: live.reduce((s, r) => s + (r.totalAmount || 0), 0),
    outstandingMinor: owed, ageing, commissionMinor: commission,
    agreementActive: !!agreement, overCreditLimit: !!agreement?.creditLimit && owed > agreement.creditLimit * 100,
    recent: stays.slice(0, 20).map((r) => ({ _id: r._id, checkIn: r.checkIn, status: r.status, amount: r.totalAmount })),
  } });
}));
// Commission is recorded per booking, approved by a manager, and never paid from here. Payment follows the Phase 12 expense process.
const staysOf = async (a) => {
  const field = a.type === 'corporate' ? 'corporate.name' : 'travelAgent.name';
  const pattern = new RegExp(`^\\s*${a.partyKey.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}\\s*$`, 'i');
  return Reservation.find({ guest: { $in: await Guest.find({ [field]: pattern }).distinct('_id') } });
};
router.post('/accounts/:id/commission/generate', rp('sales.manage'), wrap(async (req, res) => {
  const a = await SalesAccount.findById(req.params.id);
  if (!a || a.type !== 'travel-agent') throw new ApiError(404, 'Travel agent not found');
  const stays = await staysOf(a); let created = 0; let reversed = 0;
  for (const r of stays) {
    const g = a.agreements.filter((x) => x.approvedAt && x.commissionPercent && x.validFrom <= r.checkIn && x.validTo >= r.checkIn).at(-1);
    if (r.status === 'Checked Out' && g) {
      const baseMinor = Math.round((r.totalAmount || 0) * 100);
      const ins = await Commission.updateOne({ reservation: r._id }, { $setOnInsert: { account: a._id, reservation: r._id, label: r.reservationNumber || String(r._id), baseMinor, percent: g.commissionPercent, amountMinor: Math.round((baseMinor * g.commissionPercent) / 100) } }, { upsert: true });
      if (ins.upsertedCount) created += 1;
    } else if (r.status === 'Cancelled') {
      // A booking cancelled after commission was calculated reverses it, unless already approved (then a manager decides).
      reversed += (await Commission.updateOne({ reservation: r._id, status: 'Calculated' }, { status: 'Reversed', note: 'Booking cancelled' })).modifiedCount;
    }
  }
  await audit(req, { action: 'commission', module: 'Sales', entity: 'SalesAccount', entityId: a._id, entityLabel: a.name, newValue: { created, reversed } });
  res.json({ success: true, created, reversed, data: await Commission.find({ account: a._id }).sort({ createdAt: -1 }) });
}));
router.get('/accounts/:id/commission', rp('sales.view'), wrap(async (req, res) => res.json({ success: true, data: await Commission.find({ account: req.params.id }).sort({ createdAt: -1 }) })));
router.post('/commission/:entryId/approve', rp('sales.approve'), wrap(async (req, res) => {
  const e = await Commission.findOneAndUpdate({ _id: req.params.entryId, status: 'Calculated' }, { status: 'Approved', approvedBy: req.user.name, approvedAt: new Date() }, { new: true });
  if (!e) throw new ApiError(409, 'Entry not found or not awaiting approval');
  await audit(req, { action: 'approve', module: 'Sales', entity: 'Commission', entityId: e._id, entityLabel: e.label, newValue: { amountMinor: e.amountMinor } });
  res.json({ success: true, data: e });
}));
module.exports = router;
