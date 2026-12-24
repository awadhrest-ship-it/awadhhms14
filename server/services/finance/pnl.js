/**
 * Module 12.5 (c) - Profit & Loss. ONE explicit basis, shown on the report, with no double counting.
 *
 *  REVENUE (cash basis, provisional)   = money received (guest folio payments + restaurant payments) - refunds actually paid out.
 *       A payment against an outstanding guest bill is the receipt itself, not a second revenue event. A room-service posting is a charge, never a receipt. Bar: none yet (billing undecided).
 *  PURCHASES (Phase 9)                 = by setting `pnl.purchaseBasis`:
 *       payments (default, consistent with the cash revenue): vendor payments net of reversals, by payment date.   invoices: recorded vendor invoices by invoice date.
 *       The other figure is shown as a MEMO only - a purchase is recognised ONCE, so a vendor payment is never added on top of an invoice.
 *  OPERATING EXPENSES (Phase 12)       = expenses with status Paid, by payment date. Requested / approved-unpaid / rejected expenses are memo only.
 *  Not included (and shown as such): internal transfers (excluded bank rows), salaries (no payroll is calculated and salary data is not exposed here),
 *  repair costs (unless the hotel switches `pnl.includeRepairCosts` on - whether they flow to expenses is TBC), purchase commitments, accrual adjustments, depreciation, tax.
 *  This is not a double-entry ledger. Folio receipts cannot be split by department (a folio mixes room and room-service charges), so they are shown under Front Office.
 */
const { FinanceTxn, Expense, VendorInvoice, MaintenanceIssue, BankStatementLine } = require('../../models');
const { period, financeSettings, sum, addTo, PC } = require('./core');
const proj = require('./projection');
const revenue = require('./revenue');

async function report(req, q = {}) {
  await proj.sync({ force: true }); const p = period(q); const st = await financeSettings(); const dept = q.department || null;
  const rev = revenue.rollup(await revenue.collected(p, dept)); const dateF = { businessDate: { $gte: p.from, $lte: p.to } };
  const deptRev = Object.values(rev.byDepartment);
  // purchases
  const vtx = await FinanceTxn.find({ ...dateF, kind: { $in: ['vendor-payment', 'vendor-reversal'] }, ...(dept ? { department: dept } : {}) }).select('kind amountMinor department').lean();
  const paidPurch = {}; vtx.forEach((t) => addTo(paidPurch, t.department || 'Unassigned', t.kind === 'vendor-payment' ? t.amountMinor : -t.amountMinor));
  const invs = await VendorInvoice.find({ status: { $nin: ['Draft', 'Cancelled'] }, invoiceDate: { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) }, ...(dept ? { department: dept } : {}) }).select('totalMinor department invoiceNumber').lean();
  const invPurch = {}; invs.forEach((i) => addTo(invPurch, i.department || 'Unassigned', i.totalMinor));
  const basis = st.pnl.purchaseBasis; const purchases = basis === 'invoices' ? invPurch : paidPurch; const memoPurchases = basis === 'invoices' ? paidPurch : invPurch;
  // operating expenses (paid)
  const ex = await Expense.find({ status: 'Paid', 'payment.at': { $gte: p.start, $lte: p.end }, ...(dept ? { department: dept } : {}) }).select('expenseNumber department category amountMinor').lean();
  const opex = {}; const opexCat = {}; ex.forEach((e) => { addTo(opex, e.department, e.amountMinor); addTo(opexCat, e.category || 'Uncategorised', e.amountMinor); });
  const unpaid = await Expense.find({ status: { $in: ['Requested', 'Approved'] }, expenseDate: { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) } }).select('status amountMinor').lean();
  // optional repair costs
  let repair = {}; let repairMemo = 0; const rc = await MaintenanceIssue.find({ status: 'Verified', 'cost.amountMinor': { $ne: null }, closedAt: { $gte: p.start, $lte: p.end } }).select('department cost.amountMinor').lean();
  if (st.pnl.includeRepairCosts) rc.forEach((r) => addTo(repair, r.department || 'Unassigned', r.cost.amountMinor)); else repairMemo = rc.reduce((s, r) => s + r.cost.amountMinor, 0);
  const totalOf = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const purchasesMinor = totalOf(purchases), opexMinor = totalOf(opex), repairMinor = totalOf(repair);
  const departments = [...new Set([...deptRev.map((d) => d.department), ...Object.keys(purchases), ...Object.keys(opex), ...Object.keys(repair)])].sort().map((d) => { const r = rev.byDepartment[d]?.netMinor || 0; const pu = purchases[d] || 0; const o = opex[d] || 0; const rp = repair[d] || 0; return { department: d, revenueMinor: r, purchasesMinor: pu, operatingExpensesMinor: o, repairCostsMinor: rp, resultMinor: r - pu - o - rp }; });
  const excludedBank = await BankStatementLine.aggregate([{ $match: { status: 'Excluded', date: { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) } } }, { $group: { _id: '$excludeKind', n: { $sum: 1 }, v: { $sum: { $add: ['$creditMinor', '$debitMinor'] } } } }]);
  const owed = await revenue.outstanding(dept || undefined); const charges = await revenue.chargesRaised(p, dept || undefined);
  const gross = rev.netMinor - purchasesMinor; const net = gross - opexMinor - repairMinor;
  return PC.expand({
    period: { from: p.from, to: p.to }, department: dept,
    method: { revenueBasis: 'cash (provisional: receipts less refunds paid out)', purchaseBasis: basis === 'invoices' ? 'invoices (recorded vendor invoices by invoice date)' : 'payments (net vendor payments by payment date)', expenseBasis: 'paid expenses by payment date', repairCostsIncluded: !!st.pnl.includeRepairCosts, doubleEntry: false },
    revenue: { collectedMinor: rev.collectedMinor, refundsMinor: rev.refundedMinor, netMinor: rev.netMinor, byDepartment: deptRev },
    purchases: { totalMinor: purchasesMinor, byDepartment: Object.entries(purchases).map(([department, amountMinor]) => ({ department, amountMinor })) },
    operatingExpenses: { totalMinor: opexMinor, byDepartment: Object.entries(opex).map(([department, amountMinor]) => ({ department, amountMinor })), byCategory: Object.entries(opexCat).map(([category, amountMinor]) => ({ category, amountMinor })), count: ex.length },
    repairCosts: { includedMinor: repairMinor, byDepartment: Object.entries(repair).map(([department, amountMinor]) => ({ department, amountMinor })) },
    result: { grossAfterPurchasesMinor: gross, netResultMinor: net }, departments,
    memo: { otherPurchaseBasisMinor: totalOf(memoPurchases), otherPurchaseBasis: basis === 'invoices' ? 'payments' : 'invoices', expensesRequestedMinor: sum(unpaid.filter((e) => e.status === 'Requested'), 'amountMinor'), expensesApprovedUnpaidMinor: sum(unpaid.filter((e) => e.status === 'Approved'), 'amountMinor'),
      repairCostsNotIncludedMinor: repairMemo, chargesRaised: charges, outstanding: owed, excludedBankRows: excludedBank.map((x) => ({ kind: x._id, count: x.n, amountMinor: x.v })) },
    notIncluded: ['Internal transfers between hotel accounts (excluded bank rows) are neither revenue nor expense.', 'Salaries: no payroll is calculated and salary data is not exposed in finance reports.', 'Purchase commitments and unpaid / unapproved expenses are memo items only.', st.pnl.includeRepairCosts ? 'Verified repair costs are included (setting on).' : 'Repair costs are not included (whether they flow to expenses is not confirmed).', 'Bar sales are not revenue yet (billing destination undecided).', 'Refunds reduce revenue; they are not an expense.'],
    limitations: ['Cash-basis figures: unpaid charges and outstanding amounts are not revenue.', 'Guest folio receipts are shown under Front Office because a folio mixes room and room-service charges.', 'This is not a double-entry ledger, a tax computation or a statutory profit statement.'] });
}
/** Supporting transactions behind a P&L section (references to the original records). */
async function lines(req, q = {}) {
  await proj.ensureFresh(); const p = period(q); const sec = q.section; const f = { businessDate: { $gte: p.from, $lte: p.to } };
  if (q.department) f.department = q.department;
  if (sec === 'revenue') f.kind = { $in: ['guest-receipt', 'restaurant-receipt', 'banquet-receipt'] }; else if (sec === 'refunds') f.kind = 'refund'; else if (sec === 'purchases') f.kind = { $in: ['vendor-payment', 'vendor-reversal'] }; else if (sec === 'expenses') f.kind = 'expense'; else throw require('../../utils/ApiError').bad('Choose a section: revenue, refunds, purchases or expenses');
  const rows = await FinanceTxn.find(f).sort({ occurredAt: -1 }).limit(1000).lean(); return PC.expand({ section: sec, rows, totalMinor: sum(rows, 'amountMinor'), truncated: rows.length === 1000 });
}
module.exports = { report, lines };
