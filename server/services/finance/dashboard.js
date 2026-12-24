/** Finance dashboard + the Phase 13 / Owner-Dashboard boundary. Every section is built from the same services as the detail screens, and only for permissions the user holds. */
const { Refund, Expense, BankAccount, BankStatementLine, BankReconciliation, RestaurantClosing, BarShift, FinanceTxn } = require('../../models');
const revenue = require('./revenue'); const refunds = require('./refunds'); const budgets = require('./budgets'); const cash = require('./cash'); const receivables = require('./receivables'); const gst = require('./gst'); const vendor = require('./vendor');
const { period, istDate, todayStr, financeSettings, sum, PC, ymd } = require('./core');
const proj = require('./projection');
const has = (req, p) => req.permissions.has(p);

async function dashboard(req, q = {}) {
  await proj.ensureFresh(); const p = period(q); const out = { period: { from: p.from, to: p.to }, department: q.department || null, sections: {} }; const S = out.sections; const dep = q.department ? { department: q.department } : {};
  const sect = async (key, perm, fn) => { if (!has(req, perm)) { S[key] = null; return; } try { S[key] = await fn(); } catch (e) { S[key] = { error: e.message }; } };
  await sect('revenue', 'finance.revenue.view', async () => { const o = await revenue.overview(req, { ...q, ...dep }); return { totals: o.totals, byDepartment: o.byDepartment, byMethod: o.byMethod, daily: o.daily, weekly: o.weekly, monthly: o.monthly, chargesRaised: o.chargesRaised, outstanding: o.outstanding, basisNote: o.basisNote }; });
  await sect('refunds', 'finance.refund.view', async () => { const l = await refunds.list(req, {}); return l.summary; });
  await sect('expenses', 'finance.expense.view', async () => { const e = await Expense.find({ status: { $in: ['Requested', 'Approved', 'Paid'] }, ...dep, expenseDate: { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) } }).select('status amountMinor').lean(); const t = (s) => sum(e.filter((x) => x.status === s), 'amountMinor'); return PC.expand({ requestedMinor: t('Requested'), approvedUnpaidMinor: t('Approved'), paidMinor: t('Paid'), count: e.length }); });
  await sect('vendorPayables', 'finance.vendor.view', async () => { const v = await vendor.payables(req, {}); return { totalOutstandingMinor: v.totalOutstandingMinor, totalOutstanding: v.totalOutstanding, overdueMinor: v.overdueMinor, overdue: v.overdue, invoices: v.rows.length }; });
  await sect('budgets', 'finance.budget.view', async () => { const b = await budgets.overview(req, q.department ? { department: q.department } : {}); return { rows: b.rows.map((r) => ({ _id: r._id, name: r.name, department: r.department, amountMinor: r.amountMinor, amount: r.amount, utilisedMinor: r.utilisedMinor, utilised: r.utilised, utilisationPercent: r.utilisationPercent, overBudget: r.overBudget })), notConfigured: b.notConfigured }; });
  await sect('cash', 'finance.cash.report.view', async () => { const today = await cash.closingStatus(todayStr()); const rep = await cash.closingReport(req, q); return { today, totals: rep.totals, unclosed: rep.unclosed.length, unattributed: { count: rep.unattributedCash.count } }; });
  await sect('receivables', 'finance.receivables.view', async () => { const r = await receivables.list(req, {}); return { totals: r.totals, ageing: r.ageing }; });
  await sect('bank', 'finance.bank.view', async () => { const accs = await BankAccount.find({ active: true }).lean(); const rows = []; for (const a of accs) { const un = await BankStatementLine.countDocuments({ account: a._id, status: 'Unmatched' }); const last = await BankReconciliation.findOne({ account: a._id }).sort({ createdAt: -1 }).lean(); rows.push({ account: a.name, unmatchedLines: un, lastReconciledTo: last?.periodTo || null, lastWithExceptions: last?.withExceptions ?? null }); } return { accounts: rows }; });
  await sect('gst', 'finance.gst.view', async () => { const g = await gst.report(req, q.department ? { ...q, department: q.department } : q); return { summary: g.summary, warnings: g.warnings }; });
  return out;
}

/* ---- Phase 13 boundary: read-only, stable shapes keyed by IST business date */
async function phase13(req, date) {
  ymd(date, 'Date'); const [pay, cashStatus] = await Promise.all([revenue.daySummary(date), cash.closingStatus(date)]);
  const rc = await RestaurantClosing.findOne({ businessDate: date }).select('businessDate status createdAt closedAt closedBy').lean();
  const bar = await BarShift.find({ status: 'Closed', endedAt: { $gte: new Date(`${date}T00:00:00+05:30`), $lte: new Date(`${date}T23:59:59.999+05:30`) } }).select('shiftNumber bartenderName endedAt').lean();
  const dep = await FinanceTxn.aggregate([{ $match: { businessDate: date } }, { $group: { _id: { d: '$department', k: '$kind' }, v: { $sum: '$amountMinor' }, n: { $sum: 1 } } }]);
  return PC.expand({ date, cashierClosing: cashStatus, payments: pay, revenue: { receivedMinor: pay.receivedMinor, refundedMinor: pay.refundedMinor, netCollectionsMinor: pay.netCollectionsMinor, basis: 'cash' },
    departmentSummary: dep.map((x) => ({ department: x._id.d || 'Unassigned', kind: x._id.k, amountMinor: x.v, transactions: x.n })),
    closingReferences: { restaurantClosing: rc ? { id: rc._id, businessDate: rc.businessDate, status: rc.status || 'Closed' } : null, barShiftsClosed: bar.map((b) => ({ id: b._id, shiftNumber: b.shiftNumber, bartender: b.bartenderName, endedAt: b.endedAt })), cashierShifts: cashStatus.closings.map((c) => ({ id: c._id, shiftNumber: c.shiftNumber })) },
    note: 'Read-only boundary for Phase 13 (Night Audit). It does not close the hotel day, post room charges or alter any closing.' });
}
module.exports = { dashboard, phase13, istDate, financeSettings };
