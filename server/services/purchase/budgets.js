/**
 * Department budgets (Module 9.1). The PDF confirms budgets but not their periods, owners, amounts or rules, so:
 *  - a budget exists only when someone creates it (department, name, amount, start/end dates; the "period" is a free label);
 *  - with no budget the screens say "not configured" and nothing is ever rejected;
 *  - enforcement is configuration: off (default) | warn | block.
 *
 * Stage figures for the same purchase are NOT added together. Along the chain request -> order -> receipt -> invoice -> payment each
 * stage replaces the previous one, so:
 *     totalCommitment = approved-but-not-yet-ordered request value  +  purchase-order commitments  +  invoices that have no purchase order
 * Received / invoiced / paid are shown as "of which" figures and never added to the commitment. Pending (unapproved) requests are shown
 * separately as `requested`; `exposure = totalCommitment + requested` is what enforcement compares with the budget.
 */
const { z } = require('zod');
const { PurchaseBudget, PurchaseRequest, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorInvoice, VendorPayment, Counter } = require('../../models');
const { audit } = require('../audit');
const { purchaseSettings } = require('../settings');
const { DEPARTMENTS } = require('../../config/permissions');
const { parse } = require('../../utils/wrap');
const { bad, notFound } = require('../../utils/ApiError');
const C = require('./core');

const body = z.object({
  department: z.string().refine((d) => DEPARTMENTS.includes(d), 'Choose a valid department'),
  name: z.string().trim().min(2, 'Enter a budget name').max(80), amount: z.union([z.string(), z.number()]),
  periodLabel: z.string().trim().max(40).optional().or(z.literal('').transform(() => undefined)),
  startDate: z.string(), endDate: z.string(), notes: z.string().trim().max(1000).optional().or(z.literal('').transform(() => undefined)),
  active: z.boolean().optional(),
});
const inRange = (field, s, e) => ({ [field]: { $gte: s, $lte: e } });

/** All stage figures for one department between two hotel dates (inclusive). Every figure is derived from persisted records. */
async function stageFigures(department, start, end) {
  const [pending, approvedPRs, pos, invoices, pays] = await Promise.all([
    PurchaseRequest.find({ department, status: 'Pending Approval', ...inRange('requestDate', start, end) }).select('estTotalMinor').lean(),
    PurchaseRequest.find({ department, status: { $in: ['Approved', 'Partially Ordered'] }, ...inRange('requestDate', start, end) }).select('lines').lean(),
    PurchaseOrder.find({ department, status: { $in: ['Issued', 'Partially Received', 'Fully Received', 'Closed'] }, ...inRange('poDate', start, end) }).select('committedMinor totalMinor lines').lean(),
    VendorInvoice.find({ department, status: { $nin: ['Draft', 'Cancelled'] }, ...inRange('invoiceDate', start, end) }).select('totalMinor po').lean(),
    VendorPayment.find({ department, status: 'Posted', ...inRange('paymentDate', start, end) }).select('amountMinor type').lean(),
  ]);
  const requestedMinor = pending.reduce((s, p) => s + p.estTotalMinor, 0);
  const approvedNotOrderedMinor = approvedPRs.reduce((s, p) => s + p.lines.reduce((a, l) => a + (l.qtyQ > 0 ? Math.round((l.estTotalMinor || 0) * Math.max(0, l.remainingQ) / l.qtyQ) : 0), 0), 0);
  const poCommittedMinor = pos.reduce((s, p) => s + p.committedMinor, 0);
  const invoicedMinor = invoices.reduce((s, i) => s + i.totalMinor, 0);
  const invoicedWithoutPoMinor = invoices.filter((i) => !i.po).reduce((s, i) => s + i.totalMinor, 0);
  const paidMinor = pays.reduce((s, p) => s + (p.type === 'Payment' ? p.amountMinor : -p.amountMinor), 0);
  // goods received (accepted, at the actual receipt price) net of accepted goods later returned, for orders of this department
  const poIds = (await PurchaseOrder.find({ department }).select('_id').lean()).map((p) => p._id);
  const grns = await GoodsReceipt.find({ po: { $in: poIds }, status: 'Posted', ...inRange('receiptDate', start, end) }).select('lines').lean();
  const rets = await PurchaseReturn.find({ po: { $in: poIds }, status: 'Posted', ...inRange('returnDate', start, end) }).select('lines').lean();
  const receivedGross = grns.reduce((s, g) => s + g.lines.reduce((a, l) => a + C.lineSubtotal(l.acceptedQuantity || 0, l.unitPriceMinor || 0), 0), 0);
  const returned = rets.reduce((s, r) => s + r.lines.filter((l) => l.source === 'Accepted stock').reduce((a, l) => a + l.valueMinor, 0), 0);
  const receivedMinor = receivedGross - returned;
  const totalCommitmentMinor = approvedNotOrderedMinor + poCommittedMinor + invoicedWithoutPoMinor;
  return { requestedMinor, approvedNotOrderedMinor, poCommittedMinor, receivedMinor, invoicedMinor, paidMinor, invoicedWithoutPoMinor, totalCommitmentMinor, exposureMinor: totalCommitmentMinor + requestedMinor };
}

async function list(req, q = {}) {
  const f = {}; const sc = C.deptScope(req);
  if (sc) f.department = sc; else if (q.department) f.department = q.department;
  if (q.active === 'true' || q.active === 'false') f.active = q.active === 'true';
  return C.expand(await PurchaseBudget.find(f).sort({ department: 1, startDate: -1 }).lean());
}
async function create(req, b) {
  const d = parse(body, b || {});
  const start = C.hotelDate(d.startDate, 'Start date'), end = C.hotelDate(d.endDate, 'End date');
  if (end < start) throw bad('The end date cannot be before the start date');
  const prop = await purchaseSettings();
  const doc = await PurchaseBudget.create({ budgetNumber: await Counter.next('BDG', 4), department: d.department, name: d.name, amountMinor: C.toMinorStrict(d.amount, 'Budget amount'), currency: prop.currency, periodLabel: d.periodLabel,
    startDate: start, endDate: end, active: d.active !== false, notes: d.notes, createdBy: req.user._id, updatedBy: req.user._id });
  await audit(req, { action: 'create', module: 'Purchase', entity: 'PurchaseBudget', entityId: doc._id, entityLabel: `${doc.budgetNumber} ${doc.department} ${doc.name}`, newValue: doc });
  return C.expand(doc);
}
async function update(req, id, b) {
  const doc = await PurchaseBudget.findById(id); if (!doc) throw notFound('Budget not found');
  const d = parse(body.partial(), b || {}); const before = doc.toObject(); delete before.history;
  const start = d.startDate ? C.hotelDate(d.startDate, 'Start date') : doc.startDate, end = d.endDate ? C.hotelDate(d.endDate, 'End date') : doc.endDate;
  if (end < start) throw bad('The end date cannot be before the start date');
  doc.history.push({ at: new Date(), by: req.user._id, byName: req.user.name, note: String(b?.changeNote || '').slice(0, 200) || 'Edited', before });   // earlier values stay on the record
  if (d.department) doc.department = d.department; if (d.name) doc.name = d.name;
  if (d.amount != null) doc.amountMinor = C.toMinorStrict(d.amount, 'Budget amount');
  if ('periodLabel' in d) doc.periodLabel = d.periodLabel; if ('notes' in d) doc.notes = d.notes; if (d.active != null) doc.active = d.active;
  doc.startDate = start; doc.endDate = end; doc.updatedBy = req.user._id; await doc.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'PurchaseBudget', entityId: doc._id, entityLabel: `${doc.budgetNumber} ${doc.department}`, oldValue: before, newValue: { ...doc.toObject(), history: undefined } });
  return C.expand(doc);
}

/** Configured budget vs derived figures. Departments with no budget are listed as "not configured" - nothing is invented for them. */
async function overview(req, q = {}) {
  const sc = C.deptScope(req); const budgets = await PurchaseBudget.find({ active: true, ...(sc ? { department: sc } : q.department ? { department: q.department } : {}) }).sort({ department: 1, startDate: -1 }).lean();
  const rows = [];
  for (const b of budgets) {
    const f = await stageFigures(b.department, b.startDate, b.endDate);
    rows.push({ ...b, figures: f, remainingMinor: b.amountMinor - f.exposureMinor, overBudget: f.exposureMinor > b.amountMinor, usedPercent: b.amountMinor > 0 ? Math.round((f.exposureMinor / b.amountMinor) * 1000) / 10 : null });
  }
  const covered = new Set(budgets.map((b) => b.department));
  const depts = sc ? [sc] : q.department ? [q.department] : DEPARTMENTS;
  return C.expand({ budgets: rows, notConfigured: depts.filter((d) => !covered.has(d)), enforcement: (await purchaseSettings()).budget.enforcement });
}

/** Used when a request is submitted and when an order is issued. No budget for that department/date => never blocks. */
async function checkEnforcement(req, { department, date, deltaMinor, stage }) {
  const st = await purchaseSettings(); const mode = st.budget.enforcement || 'off'; const d = C.hotelDate(date);
  const covering = await PurchaseBudget.find({ department, active: true, startDate: { $lte: d }, endDate: { $gte: d } }).lean();
  if (!covering.length) return { state: 'not_configured', mode, message: `No budget is configured for ${department}.` };
  if (mode === 'off') return { state: 'ok', mode };
  for (const b of covering) {
    const f = await stageFigures(department, b.startDate, b.endDate);
    const after = f.exposureMinor + Math.max(0, deltaMinor || 0);
    if (after > b.amountMinor) {
      const message = `This ${stage === 'order' ? 'order' : 'request'} would take ${department} to ₹${C.rupees(after).toLocaleString('en-IN')} against the "${b.name}" budget of ₹${C.rupees(b.amountMinor).toLocaleString('en-IN')}.`;
      return { state: mode === 'block' ? 'block' : 'warn', mode, message, budget: b.budgetNumber, exceededByMinor: after - b.amountMinor };
    }
  }
  return { state: 'ok', mode };
}

module.exports = { list, create, update, overview, stageFigures, checkEnforcement };
