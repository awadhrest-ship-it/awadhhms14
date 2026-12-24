/**
 * Module 12.2 - expenses (always approval-gated through the Phase 1 approval framework, type "Expense").
 *
 *   Requested --approve--> Approved --pay--> Paid        (Rejected / Cancelled never count anywhere)
 *
 *  Requested = waiting for approval.   Approved = approved and RECORDED as an approved expense (an obligation, not money moved).   Paid = a person recorded the payout.
 *  Only Paid expenses reach cash closing, the FinanceTxn read model and the profit & loss. An unapproved expense never appears as a paid expense.
 *  Whether approval itself marks an expense paid is a hotel decision -> setting `expenses.autoMarkPaid` (OFF by default).
 *  No approval thresholds / approver sequence are invented: who approves comes from the Phase 1 rule for "Expense" (General Manager / Owner by default).
 *  Vendor invoices belong to Purchase (Phase 9): do not record them here - they would be counted twice. Repair costs and salaries are not expenses here either.
 */
const { z } = require('zod');
const { Expense, Attachment, ApprovalRequest, User, Counter } = require('../../models');
const approvals = require('../approvals');
const { audit } = require('../audit');
const { notify } = require('../notify');
const bus = require('../events');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, conflict, forbidden, notFound } = require('../../utils/ApiError');
const { DEPARTMENTS } = require('../../config/permissions');
const { toMinor, rupees, isDup, financeSettings, ymd, startOf, endOf, todayStr, addTo, PC } = require('./core');
const proj = require('./projection');

const keyOf = (req, k) => { const key = String(k || req.headers?.['idempotency-key'] || req.body?.idempotencyKey || '').trim(); if (!key || key.length > 120) throw bad('An Idempotency-Key is required (so a retry can never create the same expense twice)'); return `${req.user._id}:${key}`; };
const inr = (m) => `₹${rupees(m).toLocaleString('en-IN')}`;
const hist = (req, action, note) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note });
const schema = z.object({ category: z.string().trim().max(60).optional().or(z.literal('')), department: z.string().trim().min(1, 'Choose a department'), description: z.string().trim().min(3, 'Describe the expense').max(500),
  amount: z.union([z.string(), z.number()]), expenseDate: z.string(), paymentMethod: z.string().trim().max(40).optional().or(z.literal('')), reference: z.string().trim().max(80).optional().or(z.literal('')) });

async function create(req, input, key) {
  const k = keyOf(req, key); const ex = await Expense.findOne({ idempotencyKey: k }); if (ex) return { expense: ex, replayed: true };
  const d = parse(schema, input); const st = await financeSettings();
  if (!DEPARTMENTS.includes(d.department)) throw bad('Unknown department');
  if (st.expenses.categories.length && !d.category) throw bad('Choose an expense category');
  if (d.category && st.expenses.categories.length && !st.expenses.categories.includes(d.category)) throw bad(`"${d.category}" is not a configured expense category`);
  const methods = (st.expenses.methods && st.expenses.methods.length ? st.expenses.methods : st.paymentMethods) || [];
  if (d.paymentMethod && methods.length && !methods.includes(d.paymentMethod)) throw bad(`"${d.paymentMethod}" is not a configured payment method`);
  const amountMinor = toMinor(d.amount, 'Amount', { allowZero: false }); const date = ymd(d.expenseDate, 'Expense date'); if (date > todayStr()) throw bad('The expense date cannot be in the future');
  let e;
  try { e = new Expense({ category: d.category || undefined, department: d.department, description: d.description, amountMinor, expenseDate: new Date(`${date}T00:00:00.000Z`), paymentMethod: d.paymentMethod || undefined, reference: d.reference || undefined, requestedBy: req.user._id, requestedByName: req.user.name, idempotencyKey: k, history: [hist(req, 'requested')] });
    e.expenseNumber = await Counter.next('EXP', 4); await e.save(); }
  catch (err) { if (isDup(err)) { const again = await Expense.findOne({ idempotencyKey: k }); if (again) return { expense: again, replayed: true }; } throw err; }
  try { const ar = await approvals.createRequest(req, { type: 'Expense', referenceModel: 'Expense', referenceId: e._id, referenceLabel: `${e.expenseNumber} · ${d.department} · ${inr(amountMinor)}`, payload: { expense: String(e._id), amountMinor }, amount: rupees(amountMinor), comments: d.description }); e.approval = ar._id; await Expense.updateOne({ _id: e._id }, { $set: { approval: ar._id } }); }
  catch (err) { await Expense.updateOne({ _id: e._id, status: 'Requested' }, { $set: { status: 'Cancelled', cancelReason: 'Approval request could not be created', cancelledAt: new Date() } }); throw err; }
  await audit(req, { action: 'create', module: 'Finance', entity: 'Expense', entityId: e._id, entityLabel: `${e.expenseNumber} ${inr(amountMinor)} ${d.department}`, newValue: e });
  return { expense: e, replayed: false };
}

approvals.registerHandler('Expense', {
  async apply(ar, req) {
    if (!req.permissions.has('finance.expense.approve')) throw forbidden('You do not have permission to approve expenses');
    const st = await financeSettings(); const cur = await Expense.findById(ar.referenceId); if (!cur) throw bad('The expense no longer exists');
    if (st.expenses.requireReceipt && !(await Attachment.countDocuments({ entityType: 'Expense', entityId: cur._id, archivedAt: { $exists: false } }))) throw bad('This hotel requires a receipt: ask the requester to attach one before approval');
    const set = { status: 'Approved', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: req.body?.comments || undefined };
    const e = await Expense.findOneAndUpdate({ _id: ar.referenceId, status: 'Requested' }, { $set: set, $push: { history: hist(req, 'approved', req.body?.comments) } }, { new: true });
    if (!e) throw bad('This expense is no longer waiting for approval');
    if (st.expenses.autoMarkPaid) await markPaid(req, e._id, { method: e.paymentMethod || undefined, reference: e.reference || undefined }, { auto: true }).catch((err) => console.error('auto-pay failed:', err.message));
    else notify({ type: 'expense_approved', title: 'Expense approved', message: `${e.expenseNumber} ${inr(e.amountMinor)} - record the payment when it is paid`, link: '/finance/expenses', severity: 'info', permission: 'finance.expense.pay' }).catch(() => {});
  },
  async onReject(ar, req) {
    if (!req.permissions.has('finance.expense.approve')) throw forbidden('You do not have permission to reject expenses');
    await Expense.updateOne({ _id: ar.referenceId, status: 'Requested' }, { $set: { status: 'Rejected', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: req.body?.reason }, $push: { history: hist(req, 'rejected', req.body?.reason) } });
  },
});

/** Record the payout of an APPROVED expense - exactly once (status-guarded claim). */
async function markPaid(req, id, input = {}, { auto = false } = {}) {
  const st = await financeSettings(); const methods = (st.expenses.methods && st.expenses.methods.length ? st.expenses.methods : st.paymentMethods) || [];
  const d = parse(z.object({ method: z.string().trim().min(1, 'Choose how it was paid').max(40).optional(), reference: z.string().trim().max(80).optional() }), input);
  const cur = await Expense.findById(id); if (!cur) throw notFound('Expense not found');
  if (cur.status === 'Paid') return { expense: cur, replayed: true };
  if (cur.status !== 'Approved') throw conflict(cur.status === 'Requested' ? 'This expense has not been approved yet' : `A ${cur.status.toLowerCase()} expense cannot be paid`);
  const method = d.method || cur.paymentMethod; if (!method) throw bad('Choose how it was paid'); if (methods.length && !methods.includes(method)) throw bad(`"${method}" is not a configured payment method`);
  const e = await Expense.findOneAndUpdate({ _id: id, status: 'Approved' }, { $set: { status: 'Paid', payment: { at: new Date(), by: req.user._id, byName: req.user.name, method, reference: d.reference || cur.reference, amountMinor: cur.amountMinor } }, $push: { history: hist(req, 'paid', `${method}${auto ? ' (recorded automatically on approval)' : ''}`) } }, { new: true });
  if (!e) { const again = await Expense.findById(id); if (again?.status === 'Paid') return { expense: again, replayed: true }; throw conflict('This expense can no longer be paid'); }
  await proj.projectDoc('expense', e);
  await audit(req, { action: 'update', module: 'Finance', entity: 'Expense', entityId: e._id, entityLabel: `${e.expenseNumber} paid ${inr(e.amountMinor)} by ${method}`, newValue: { payment: e.payment } });
  await bus.publishAsync('finance.expense.paid', { expense: String(e._id), expenseNumber: e.expenseNumber, amountMinor: e.amountMinor, department: e.department, method, at: e.payment.at });
  return { expense: e, replayed: false };
}
async function cancel(req, id, reason) {
  if (!reason || String(reason).trim().length < 5) throw bad('Give a reason for cancelling');
  const cur = await Expense.findById(id); if (!cur) throw notFound('Expense not found');
  if (String(cur.requestedBy) !== String(req.user._id) && !req.permissions.has('finance.expense.approve')) throw forbidden('Only the requester (or an approver) can cancel an expense');
  const e = await Expense.findOneAndUpdate({ _id: id, status: { $in: ['Requested', 'Approved'] } }, { $set: { status: 'Cancelled', cancelReason: String(reason).trim(), cancelledAt: new Date() }, $push: { history: hist(req, 'cancelled', reason) } }, { new: true });
  if (!e) throw conflict('A paid, rejected or cancelled expense cannot be cancelled (a paid expense needs a correction entry, not deletion)');
  if (e.approval) await ApprovalRequest.updateOne({ _id: e.approval, status: 'Pending' }, { $set: { status: 'Rejected', rejectionReason: 'Expense cancelled by the requester', approver: req.user._id, approvedAt: new Date() } });
  await audit(req, { action: 'update', module: 'Finance', entity: 'Expense', entityId: e._id, entityLabel: `${e.expenseNumber} cancelled`, note: reason });
  return e;
}

async function list(req, q = {}) {
  const f = {}; if (q.status) f.status = q.status; if (q.department) f.department = q.department; if (q.category) f.category = q.category;
  if (q.mine === 'true') f.requestedBy = req.user._id;
  if (q.from || q.to) { f.expenseDate = {}; if (q.from) f.expenseDate.$gte = new Date(`${ymd(q.from)}T00:00:00Z`); if (q.to) f.expenseDate.$lte = new Date(`${ymd(q.to)}T00:00:00Z`); }
  if (q.search) { const re = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ expenseNumber: re }, { description: re }, { reference: re }, { requestedByName: re }, { category: re }]; }
  const rows = await Expense.find(f).sort({ expenseDate: -1, createdAt: -1 }).limit(1000).lean();
  const by = { status: {}, department: {}, category: {} };
  for (const r of rows) { const s = (by.status[r.status] ||= { status: r.status, count: 0, amountMinor: 0 }); s.count += 1; s.amountMinor += r.amountMinor;
    if (['Approved', 'Paid'].includes(r.status)) { addTo(by.department, r.department, r.amountMinor); addTo(by.category, r.category || 'Uncategorised', r.amountMinor); } }
  const ids = rows.map((r) => r._id); const att = await Attachment.aggregate([{ $match: { entityType: 'Expense', entityId: { $in: ids }, archivedAt: { $exists: false } } }, { $group: { _id: '$entityId', n: { $sum: 1 } } }]); const am = Object.fromEntries(att.map((a) => [String(a._id), a.n]));
  return PC.expand({ rows: rows.map((r) => ({ ...r, attachments: am[String(r._id)] || 0 })), summary: { byStatus: Object.values(by.status), recognisedByDepartment: Object.entries(by.department).map(([department, amountMinor]) => ({ department, amountMinor })), recognisedByCategory: Object.entries(by.category).map(([category, amountMinor]) => ({ category, amountMinor })),
    note: 'Requested = awaiting approval. Approved = approved and recorded (not yet paid). Paid = payout recorded. "Recognised" breakdowns include Approved and Paid only.' } });
}
async function get(req, id) { const e = await Expense.findById(id).lean(); if (!e) throw notFound('Expense not found'); const attachments = await Attachment.find({ entityType: 'Expense', entityId: e._id, archivedAt: { $exists: false } }).sort({ createdAt: 1 }).lean(); return PC.expand({ ...e, attachments }); }

async function resumeStuck() {
  const old = new Date(Date.now() - 2 * 60 * 1000); let n = 0;
  for (const e of await Expense.find({ status: 'Requested', approval: { $exists: false }, createdAt: { $lt: old } }).limit(20)) {
    try { const u = await User.findById(e.requestedBy).populate('role'); if (!u) continue; const fake = { user: u, permissions: new Set(u.role?.permissions || []), headers: {} };
      const ar = await approvals.createRequest(fake, { type: 'Expense', referenceModel: 'Expense', referenceId: e._id, referenceLabel: `${e.expenseNumber} · ${inr(e.amountMinor)}`, payload: { expense: String(e._id), amountMinor: e.amountMinor }, amount: rupees(e.amountMinor), comments: e.description });
      await Expense.updateOne({ _id: e._id, approval: { $exists: false } }, { $set: { approval: ar._id } }); n += 1; } catch (err) { console.error('expense resume failed:', err.message); }
  }
  for (const e of await Expense.find({ status: 'Paid' }).sort({ updatedAt: -1 }).limit(50)) { const { FinanceTxn } = require('../../models'); if (!(await FinanceTxn.exists({ sourceRef: `ex:${e._id}` }))) { await proj.projectDoc('expense', e); n += 1; } }
  return n;
}
module.exports = { create, markPaid, cancel, list, get, resumeStuck, startOf, endOf };
