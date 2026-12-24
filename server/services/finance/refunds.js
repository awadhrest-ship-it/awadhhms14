/**
 * Module 12.1 - refunds (always approval-gated through the Phase 1 approval framework, type "Refund").
 *
 *   request  ->  Pending Approval --approve--> Approved --execute--> Executed          (Rejected / Cancelled release the reserved amount)
 *
 *  - The ORIGINAL payment is never edited or deleted. A refund is its own record linked to the original `sourceRef`.
 *  - "Approved" is NOT "Executed". The system cannot move money: Executed means a person recorded that the payout was made (method, reference, who, when).
 *  - Over-refund is impossible even under concurrency: the refundable amount is RESERVED with one conditional atomic update on RefundLedger
 *    (`reservedMinor <= original - amount`); pending, approved and executed refunds all hold a reservation, rejection / cancellation releases it exactly once.
 *  - Requests are idempotent (unique `idempotencyKey`); execution is a single status-guarded claim (Approved -> Executed), so a retry or double click records one payout.
 *  - No refund thresholds or multi-level rules are invented: who may decide comes from the Phase 1 rule for "Refund" (General Manager / Owner by default).
 */
const { z } = require('zod');
const { Refund, RefundLedger, FinanceTxn, ApprovalRequest, User, Counter } = require('../../models');
const approvals = require('../approvals');
const { audit } = require('../audit');
const { notify } = require('../notify');
const bus = require('../events');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, conflict, forbidden, notFound } = require('../../utils/ApiError');
const { toMinor, rupees, isDup, financeSettings, PC } = require('./core');
const proj = require('./projection');

const keyOf = (req, k) => { const key = String(k || req.headers?.['idempotency-key'] || req.body?.idempotencyKey || '').trim(); if (!key || key.length > 120) throw bad('An Idempotency-Key is required (so a retry can never record the same refund twice)'); return `${req.user._id}:${key}`; };
const inr = (m) => `₹${rupees(m).toLocaleString('en-IN')}`;
const body = z.object({ sourceRef: z.string().regex(/^(gp|rp|bq):[a-f0-9]{24}$/i, 'Choose a guest, restaurant or banquet payment to refund'), amount: z.union([z.string(), z.number()]), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500) });
const hist = (req, action, note) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note });

async function reserve(sourceRef, originalMinor, amountMinor) {
  await RefundLedger.updateOne({ sourceRef }, { $setOnInsert: { sourceRef, originalMinor, reservedMinor: 0, executedMinor: 0 } }, { upsert: true }).catch((e) => { if (!isDup(e)) throw e; });
  const r = await RefundLedger.updateOne({ sourceRef, reservedMinor: { $lte: originalMinor - amountMinor } }, { $inc: { reservedMinor: amountMinor } });
  return r.modifiedCount === 1;
}
const release = (sourceRef, amountMinor) => RefundLedger.updateOne({ sourceRef, reservedMinor: { $gte: amountMinor } }, { $inc: { reservedMinor: -amountMinor } });

async function request(req, input, key) {
  const k = keyOf(req, key); const ex = await Refund.findOne({ idempotencyKey: k }); if (ex) return { refund: ex, replayed: true };
  const d = parse(body, input); const amountMinor = toMinor(d.amount, 'Refund amount', { allowZero: false });
  await proj.sync({ force: true });
  const src = await FinanceTxn.findOne({ sourceRef: d.sourceRef.toLowerCase() }).lean(); if (!src || !['guest-receipt', 'restaurant-receipt', 'banquet-receipt'].includes(src.kind)) throw notFound('The original payment was not found');
  if (amountMinor > src.amountMinor) throw conflict(`A refund cannot exceed the original payment (${inr(src.amountMinor)})`);
  if (!(await reserve(src.sourceRef, src.amountMinor, amountMinor))) { const l = await RefundLedger.findOne({ sourceRef: src.sourceRef }).lean(); throw conflict(`The refund exceeds what can still be refunded on this payment (${inr(src.amountMinor - (l?.reservedMinor || 0))} refundable; pending, approved and paid refunds are included)`); }
  let refund;
  try {
    refund = new Refund({ sourceRef: src.sourceRef, sourceKind: src.kind, sourceId: src.sourceId, original: { amountMinor: src.amountMinor, method: src.method, reference: src.reference, at: src.occurredAt, label: src.label, department: src.department },
      amountMinor, reason: d.reason, requestedBy: req.user._id, requestedByName: req.user.name, idempotencyKey: k, history: [hist(req, 'requested', d.reason)] });
    refund.refundNumber = await Counter.next('RFD', 4); await refund.save();
  } catch (e) { await release(src.sourceRef, amountMinor); if (isDup(e)) { const again = await Refund.findOne({ idempotencyKey: k }); if (again) return { refund: again, replayed: true }; } throw e; }
  try {
    const ar = await approvals.createRequest(req, { type: 'Refund', referenceModel: 'Refund', referenceId: refund._id, referenceLabel: `${refund.refundNumber} · ${inr(amountMinor)} · ${src.label}`, payload: { refund: String(refund._id), sourceRef: src.sourceRef, amountMinor }, amount: rupees(amountMinor), comments: d.reason });
    refund.approval = ar._id; await Refund.updateOne({ _id: refund._id }, { $set: { approval: ar._id } });
  } catch (e) { await Refund.updateOne({ _id: refund._id, status: 'Pending Approval' }, { $set: { status: 'Cancelled', cancelReason: 'Approval request could not be created', cancelledAt: new Date() } }); await release(src.sourceRef, amountMinor); throw e; }
  await audit(req, { action: 'create', module: 'Finance', entity: 'Refund', entityId: refund._id, entityLabel: `${refund.refundNumber} ${inr(amountMinor)} of ${src.sourceRef}`, newValue: refund, note: d.reason });
  return { refund, replayed: false };
}

/* ---- approval framework hooks (the decision itself is recorded by services/approvals.js: approver, time, status) */
approvals.registerHandler('Refund', {
  async apply(ar, req) {
    if (!req.permissions.has('finance.refund.approve')) throw forbidden('You do not have permission to approve refunds');
    const r = await Refund.findOneAndUpdate({ _id: ar.referenceId, status: 'Pending Approval' }, { $set: { status: 'Approved', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: req.body?.comments || undefined }, $push: { history: hist(req, 'approved', req.body?.comments) } }, { new: true });
    if (!r) throw bad('This refund is no longer waiting for approval');
    notify({ type: 'refund_approved', title: 'Refund approved', message: `${r.refundNumber} ${inr(r.amountMinor)} - waiting to be paid out`, link: '/finance/refunds', severity: 'info', permission: 'finance.refund.execute' }).catch(() => {});
  },
  async onReject(ar, req) {
    if (!req.permissions.has('finance.refund.approve')) throw forbidden('You do not have permission to reject refunds');
    const r = await Refund.findOneAndUpdate({ _id: ar.referenceId, status: 'Pending Approval' }, { $set: { status: 'Rejected', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: req.body?.reason }, $push: { history: hist(req, 'rejected', req.body?.reason) } }, { new: true });
    if (r) await release(r.sourceRef, r.amountMinor);
  },
});

async function cancel(req, id, reason) {
  if (!reason || String(reason).trim().length < 5) throw bad('Give a reason for cancelling');
  const cur = await Refund.findById(id); if (!cur) throw notFound('Refund not found');
  if (String(cur.requestedBy) !== String(req.user._id) && !req.permissions.has('finance.refund.approve')) throw forbidden('Only the requester (or an approver) can cancel a refund request');
  const r = await Refund.findOneAndUpdate({ _id: id, status: { $in: ['Pending Approval', 'Approved'] } }, { $set: { status: 'Cancelled', cancelReason: String(reason).trim(), cancelledBy: req.user._id, cancelledAt: new Date() }, $push: { history: hist(req, 'cancelled', reason) } }, { new: true });
  if (!r) throw conflict('Only a refund that has not been paid out can be cancelled');
  await release(r.sourceRef, r.amountMinor);
  if (r.approval) await ApprovalRequest.updateOne({ _id: r.approval, status: 'Pending' }, { $set: { status: 'Rejected', rejectionReason: 'Refund cancelled by the requester', approver: req.user._id, approvedAt: new Date() } });
  await audit(req, { action: 'update', module: 'Finance', entity: 'Refund', entityId: r._id, entityLabel: `${r.refundNumber} cancelled`, note: reason });
  return r;
}

/** Record that an APPROVED refund was actually paid out. Exactly once. */
async function execute(req, id, input = {}) {
  const st = await financeSettings(); const methods = (st.refunds.methods && st.refunds.methods.length ? st.refunds.methods : st.paymentMethods) || [];
  const d = parse(z.object({ method: z.string().trim().min(1, 'Choose how the refund was paid').max(40), reference: z.string().trim().max(80).optional(), note: z.string().trim().max(300).optional() }), input);
  if (methods.length && !methods.includes(d.method)) throw bad(`"${d.method}" is not a configured payment method`);
  const cur = await Refund.findById(id); if (!cur) throw notFound('Refund not found');
  if (cur.status === 'Executed') return { refund: cur, replayed: true };
  if (cur.status !== 'Approved') throw conflict(cur.status === 'Pending Approval' ? 'This refund has not been approved yet' : `A ${cur.status.toLowerCase()} refund cannot be paid out`);
  const won = await Refund.findOneAndUpdate({ _id: id, status: 'Approved' }, { $set: { status: 'Executed', execution: { at: new Date(), by: req.user._id, byName: req.user.name, method: d.method, reference: d.reference, note: d.note } }, $push: { history: hist(req, 'executed', `${d.method} ${d.reference || ''}`.trim()) } }, { new: true });
  if (!won) { const again = await Refund.findById(id); if (again?.status === 'Executed') return { refund: again, replayed: true }; throw conflict('This refund can no longer be paid out'); }
  await finishExecution(won, req);
  return { refund: won, replayed: false };
}
async function finishExecution(r, req) {
  await proj.projectDoc('refund', r);
  const agg = await Refund.aggregate([{ $match: { sourceRef: r.sourceRef, status: 'Executed' } }, { $group: { _id: null, v: { $sum: '$amountMinor' } } }]);
  await RefundLedger.updateOne({ sourceRef: r.sourceRef }, { $set: { executedMinor: agg[0]?.v || 0 } });      // recomputed, so a retry can never double count
  if (req) await audit(req, { action: 'update', module: 'Finance', entity: 'Refund', entityId: r._id, entityLabel: `${r.refundNumber} paid out ${inr(r.amountMinor)} by ${r.execution.method}`, newValue: { execution: r.execution } });
  await bus.publishAsync('finance.refund.executed', { refund: String(r._id), refundNumber: r.refundNumber, sourceRef: r.sourceRef, amountMinor: r.amountMinor, method: r.execution.method, at: r.execution.at });
  notify({ type: 'refund_paid', title: 'Refund paid out', message: `${r.refundNumber} ${inr(r.amountMinor)}`, link: '/finance/refunds', severity: 'info', user: r.requestedBy }).catch(() => {});
}

async function list(req, q = {}) {
  const f = {}; if (q.status) f.status = q.status; if (q.sourceRef) f.sourceRef = q.sourceRef;
  if (q.from || q.to) { f.requestedAt = {}; if (q.from) f.requestedAt.$gte = new Date(`${q.from}T00:00:00+05:30`); if (q.to) f.requestedAt.$lte = new Date(`${q.to}T23:59:59.999+05:30`); }
  if (q.search) { const re = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ refundNumber: re }, { reason: re }, { requestedByName: re }, { 'original.label': re }]; }
  const rows = await Refund.find(f).sort({ createdAt: -1 }).limit(500).lean();
  const sum = (st) => rows.filter((r) => r.status === st).reduce((s, r) => s + r.amountMinor, 0);
  return PC.expand({ rows, summary: { pendingApprovalMinor: sum('Pending Approval'), approvedNotPaidMinor: sum('Approved'), executedMinor: sum('Executed'), rejectedMinor: sum('Rejected'), count: rows.length } });
}
async function get(req, id) { const r = await Refund.findById(id).lean(); if (!r) throw notFound('Refund not found'); const l = await RefundLedger.findOne({ sourceRef: r.sourceRef }).lean(); return PC.expand({ ...r, ledger: l }); }

/** Crash recovery (idempotent): a refund saved without its approval request gets one; an Executed refund missing from the read model is re-projected. */
async function resumeStuck() {
  const old = new Date(Date.now() - 2 * 60 * 1000); let n = 0;
  for (const r of await Refund.find({ status: 'Pending Approval', approval: { $exists: false }, createdAt: { $lt: old } }).limit(20)) {
    try { const u = await User.findById(r.requestedBy).populate('role'); if (!u) continue; const fake = { user: u, permissions: new Set(u.role?.permissions || []), headers: {} };
      const ar = await approvals.createRequest(fake, { type: 'Refund', referenceModel: 'Refund', referenceId: r._id, referenceLabel: `${r.refundNumber} · ${inr(r.amountMinor)}`, payload: { refund: String(r._id), sourceRef: r.sourceRef, amountMinor: r.amountMinor }, amount: rupees(r.amountMinor), comments: r.reason });
      await Refund.updateOne({ _id: r._id, approval: { $exists: false } }, { $set: { approval: ar._id } }); n += 1; } catch (e) { console.error('refund resume failed:', e.message); }
  }
  for (const r of await Refund.find({ status: 'Executed' }).sort({ updatedAt: -1 }).limit(50)) { if (!(await FinanceTxn.exists({ sourceRef: `rf:${r._id}` }))) { await proj.projectDoc('refund', r); n += 1; } }
  return n;
}
module.exports = { request, cancel, execute, list, get, resumeStuck, release, reserve };
