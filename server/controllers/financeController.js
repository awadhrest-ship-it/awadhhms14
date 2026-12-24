/** Phase 12 - Accounts & Finance controller. Thin: validation, calculations and rules live in services/finance/*. */
const { Property, Counter } = require('../models');
const { wrap } = require('../utils/wrap');
const { bad, forbidden } = require('../utils/ApiError');
const { audit } = require('../services/audit');
const F = require('../services/finance');
const core = require('../services/finance/core');

const ok = (res, data, extra = {}, status = 200) => res.status(status).json({ success: true, data, ...extra });
const idem = (req) => req.headers['idempotency-key'] || req.body?.idempotencyKey;
const has = (req, p) => req.permissions.has(p);

/* settings */
exports.getSettings = wrap(async (_req, res) => ok(res, await core.financeSettings()));
exports.putSettings = wrap(async (req, res) => {
  const d = core.validateSettings(req.body); const p = await Property.findOne(); const before = p.settings?.finance || {};
  const next = core.deep(core.FINANCE_DEFAULTS, before);
  for (const k of Object.keys(d)) {
    if (k === 'methodClasses') { next.methodClasses = d.methodClasses; next.methodClassesConfigured = true; }
    else if (k === 'tax') { next.tax = { ...next.tax, ...d.tax }; }
    else if (k === 'expenses') { next.expenses = { ...next.expenses, ...d.expenses }; }
    else next[k] = core.deep(next[k] || {}, d[k]);
  }
  p.set('settings.finance', next); p.markModified('settings'); await p.save();
  if (d.methodClasses) await F.projection.reclassify();
  await audit(req, { action: 'update', module: 'Finance', entity: 'Property', entityId: p._id, entityLabel: 'Finance settings', oldValue: before, newValue: next });
  ok(res, await core.financeSettings());
});
exports.rebuild = wrap(async (req, res) => { const r = await F.projection.rebuild({ purge: req.body?.purge === true }); await audit(req, { action: 'update', module: 'Finance', entity: 'FinanceTxn', entityLabel: `Read model rebuilt (${r.total} rows)`, note: req.body?.purge ? 'purged first' : '' }); ok(res, r); });

/* dashboard, revenue, payments */
exports.dashboard = wrap(async (req, res) => ok(res, await F.dashboard.dashboard(req, req.query)));
exports.revenue = wrap(async (req, res) => ok(res, await F.revenue.overview(req, req.query)));
exports.payments = wrap(async (req, res) => ok(res, await F.revenue.payments(req, req.query)));
exports.pending = wrap(async (req, res) => ok(res, await F.revenue.pending(req, req.query)));

/* refunds */
exports.refundList = wrap(async (req, res) => ok(res, await F.refunds.list(req, req.query)));
exports.refundGet = wrap(async (req, res) => ok(res, await F.refunds.get(req, req.params.id)));
exports.refundRequest = wrap(async (req, res) => { const r = await F.refunds.request(req, req.body, idem(req)); ok(res, r.refund, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.refundCancel = wrap(async (req, res) => ok(res, await F.refunds.cancel(req, req.params.id, req.body?.reason)));
exports.refundExecute = wrap(async (req, res) => { const r = await F.refunds.execute(req, req.params.id, req.body); ok(res, r.refund, { replayed: r.replayed }); });

/* expenses */
exports.expenseList = wrap(async (req, res) => ok(res, await F.expenses.list(req, has(req, 'finance.expense.view') ? req.query : { ...req.query, mine: 'true' })));   // a requester without view rights sees only their own
exports.expenseGet = wrap(async (req, res) => { const e = await F.expenses.get(req, req.params.id); if (!has(req, 'finance.expense.view') && String(e.requestedBy) !== String(req.user._id)) throw forbidden('You can only see your own expenses'); ok(res, e); });
exports.expenseCreate = wrap(async (req, res) => { const r = await F.expenses.create(req, req.body, idem(req)); ok(res, r.expense, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.expensePay = wrap(async (req, res) => { const r = await F.expenses.markPaid(req, req.params.id, req.body); ok(res, r.expense, { replayed: r.replayed }); });
exports.expenseCancel = wrap(async (req, res) => ok(res, await F.expenses.cancel(req, req.params.id, req.body?.reason)));
exports.expenseFileUp = wrap(async (req, res) => ok(res, await F.files.upload(req, req.params.id), {}, 201));
exports.expenseFiles = wrap(async (req, res) => ok(res, await F.files.list(req, req.params.id)));

/* vendor + budgets */
exports.payables = wrap(async (req, res) => ok(res, await F.vendor.payables(req, req.query)));
exports.vendorPayments = wrap(async (req, res) => ok(res, await F.vendor.list(req, req.query)));
exports.budgets = wrap(async (req, res) => ok(res, await F.budgets.overview(req, req.query)));
exports.budgetMeta = wrap(async (req, res) => ok(res, await F.budgets.setMeta(req, req.params.id, req.body)));

/* cash */
exports.counters = wrap(async (req, res) => ok(res, await F.cash.listCounters()));
exports.counterSave = wrap(async (req, res) => ok(res, await F.cash.saveCounter(req, req.params.id, req.body), {}, req.params.id ? 200 : 201));
exports.shifts = wrap(async (req, res) => ok(res, await F.cash.listShifts(req, req.query)));
exports.shiftOpen = wrap(async (req, res) => { const r = await F.cash.openShift(req, req.body, idem(req)); ok(res, r.shift, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.shiftGet = wrap(async (req, res) => ok(res, await F.cash.detail(req, req.params.id)));
exports.shiftClose = wrap(async (req, res) => { const r = await F.cash.close(req, req.params.id, req.body, idem(req)); ok(res, r.shift, { replayed: r.replayed }); });
exports.adjRequest = wrap(async (req, res) => { const r = await F.cash.requestAdjustment(req, req.params.id, req.body, idem(req)); ok(res, r.adjustment, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.adjDecide = wrap(async (req, res) => ok(res, await F.cash.decideAdjustment(req, req.params.id, req.body?.approve === true, req.body?.note)));
exports.closingReport = wrap(async (req, res) => ok(res, await F.cash.closingReport(req, req.query)));
exports.closingStatus = wrap(async (req, res) => ok(res, await F.cash.closingStatus(req.params.date)));
exports.mismatch = wrap(async (req, res) => { const s = await F.cash.closingStatus(req.params.date); ok(res, { date: s.date, ...s.mismatch, openShifts: s.openShifts.length }); });

/* receivables */
exports.rcvList = wrap(async (req, res) => ok(res, await F.receivables.list(req, req.query)));
exports.rcvCandidates = wrap(async (req, res) => ok(res, await F.receivables.candidates(req, req.query)));
exports.rcvGet = wrap(async (req, res) => ok(res, await F.receivables.get(req, req.params.id)));
exports.rcvLink = wrap(async (req, res) => ok(res, await F.receivables.link(req, req.body, idem(req) || 'link'), {}, 201));
exports.rcvCancel = wrap(async (req, res) => ok(res, await F.receivables.cancelLink(req, req.params.id, req.body?.reason)));
exports.rcvSettle = wrap(async (req, res) => { const r = await F.receivables.settle(req, req.params.id, req.body, idem(req)); ok(res, r.settlement, { replayed: r.replayed }, r.replayed ? 200 : 201); });

/* bank */
exports.bankAccounts = wrap(async (_req, res) => ok(res, await F.bank.listAccounts()));
exports.bankAccountSave = wrap(async (req, res) => ok(res, await F.bank.saveAccount(req, req.params.id, req.body), {}, req.params.id ? 200 : 201));
exports.bankImport = wrap(async (req, res) => ok(res, await F.bank.importStatement(req, req.params.id, req.body), {}, 201));
exports.bankLines = wrap(async (req, res) => ok(res, await F.bank.listLines(req, req.query)));
exports.bankSystem = wrap(async (req, res) => ok(res, await F.bank.unmatchedSystem(req, req.query)));
exports.bankSuggest = wrap(async (req, res) => ok(res, await F.bank.suggestions(req, req.params.id)));
exports.bankMatch = wrap(async (req, res) => { const r = await F.bank.match(req, req.params.id, req.body, idem(req)); ok(res, r.match, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.bankUnmatch = wrap(async (req, res) => ok(res, await F.bank.unmatch(req, req.params.id, req.body?.reason)));
exports.bankExclude = wrap(async (req, res) => ok(res, await F.bank.exclude(req, req.params.id, req.body)));
exports.bankRestore = wrap(async (req, res) => ok(res, await F.bank.restore(req, req.params.id)));
exports.bankReconcile = wrap(async (req, res) => { const r = await F.bank.reconcile(req, req.params.id, req.body, idem(req)); ok(res, r.reconciliation, { replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.bankReport = wrap(async (req, res) => ok(res, await F.bank.report(req, req.query)));

/* tax & P&L */
exports.gst = wrap(async (req, res) => ok(res, await F.gst.report(req, req.query)));
exports.pnl = wrap(async (req, res) => ok(res, await F.pnl.report(req, req.query)));
exports.pnlLines = wrap(async (req, res) => ok(res, await F.pnl.lines(req, req.query)));

/* Phase 13 boundary (read only) */
exports.p13Day = wrap(async (req, res) => ok(res, await F.dashboard.phase13(req, req.params.date)));
exports.p13Payments = wrap(async (req, res) => { core.ymd(req.params.date); ok(res, await F.revenue.daySummary(req.params.date)); });

/* CSV export: the SAME service as the screen, the same permission, and a totals row computed from the exported rows */
const cell = (v) => { let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const rup = (m) => (m == null ? '' : (m / 100).toFixed(2));
const EXPORTS = {
  payments: { perm: 'finance.payments.view', run: (r, q) => F.revenue.payments(r, { ...q, limit: 200, page: 1 }), cols: [['Date', (x) => x.businessDate], ['Department', (x) => x.department], ['Type', (x) => x.kind], ['Description', (x) => x.label], ['Method', (x) => x.method], ['Reference', (x) => x.reference], ['Received by', (x) => x.actorName], ['Amount (INR)', (x) => rup(x.amountMinor)]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + x.amountMinor, 0) },
  refunds: { perm: 'finance.refund.view', run: (r, q) => F.refunds.list(r, q), cols: [['Refund', (x) => x.refundNumber], ['Status', (x) => x.status], ['Original', (x) => x.original?.label], ['Reason', (x) => x.reason], ['Requested by', (x) => x.requestedByName], ['Decided by', (x) => x.decidedByName], ['Paid out by', (x) => x.execution?.byName], ['Amount (INR)', (x) => rup(x.amountMinor)]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + x.amountMinor, 0) },
  expenses: { perm: 'finance.expense.view', run: (r, q) => F.expenses.list(r, q), cols: [['Expense', (x) => x.expenseNumber], ['Date', (x) => x.expenseDate?.toISOString?.().slice(0, 10)], ['Department', (x) => x.department], ['Category', (x) => x.category], ['Description', (x) => x.description], ['Status', (x) => x.status], ['Amount (INR)', (x) => rup(x.amountMinor)]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + x.amountMinor, 0) },
  'vendor-payments': { perm: 'finance.vendor.view', run: (r, q) => F.vendor.list(r, q), cols: [['Payment', (x) => x.paymentNumber], ['Date', (x) => x.paymentDate?.toISOString?.().slice(0, 10)], ['Vendor', (x) => x.vendorName], ['Invoice', (x) => x.invoiceNumber], ['Type', (x) => x.type], ['Method', (x) => x.method], ['Amount (INR)', (x) => rup(x.type === 'Payment' ? x.amountMinor : -x.amountMinor)]], rows: (d) => d.rows, total: (d) => d.netPaidMinor },
  payables: { perm: 'finance.vendor.view', run: (r, q) => F.vendor.payables(r, q), cols: [['Invoice', (x) => x.invoiceNumber], ['Vendor', (x) => x.vendorName], ['Department', (x) => x.department], ['Due', (x) => x.dueDate?.toISOString?.().slice(0, 10)], ['Overdue', (x) => (x.overdue ? 'yes' : '')], ['Outstanding (INR)', (x) => rup(x.outstandingMinor)]], rows: (d) => d.rows, total: (d) => d.totalOutstandingMinor },
  'cash-closing': { perm: 'finance.cash.report.view', run: (r, q) => F.cash.closingReport(r, q), cols: [['Shift', (x) => x.shiftNumber], ['Date', (x) => x.businessDate], ['Counter', (x) => x.counter], ['Cashier', (x) => x.cashier], ['Expected (INR)', (x) => rup(x.expectedMinor)], ['Counted (INR)', (x) => rup(x.countedMinor)], ['Difference (INR)', (x) => rup(x.differenceMinor)], ['Result', (x) => x.result]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + x.differenceMinor, 0), totalLabel: 'Net difference' },
  receivables: { perm: 'finance.receivables.view', run: (r, q) => F.receivables.list(r, q), cols: [['Reference', (x) => x.linkNumber], ['Type', (x) => x.partyType], ['Party', (x) => x.partyName], ['Folio', (x) => x.folioNumber], ['Billed', (x) => x.billedDate?.toISOString?.().slice(0, 10)], ['Age bucket', (x) => x.ageBucket], ['Due', (x) => x.dueDate || ''], ['Status', (x) => x.dueStatus], ['Billed (INR)', (x) => rup(x.billedMinor)], ['Received (INR)', (x) => rup(x.receivedMinor)], ['Outstanding (INR)', (x) => rup(x.outstandingMinor)]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + x.outstandingMinor, 0) },
  gst: { perm: 'finance.gst.view', run: (r, q) => F.gst.report(r, q), cols: [['Date', (x) => x.date], ['Source', (x) => x.source], ['Reference', (x) => x.ref], ['Department', (x) => x.department], ['Classification', (x) => x.classification], ['Value (INR)', (x) => rup(x.valueMinor)], ['Taxable (INR)', (x) => rup(x.taxableMinor)], ['Tax (INR)', (x) => rup(x.taxMinor)]], rows: (d) => d.rows, total: (d) => d.summary.taxCollectedMinor, totalLabel: 'Tax collected' },
  'bank-unmatched': { perm: 'finance.bank.view', run: (r, q) => F.bank.unmatchedSystem(r, q), cols: [['Date', (x) => x.businessDate], ['Reference', (x) => x.sourceRef], ['Description', (x) => x.label], ['Method', (x) => x.method], ['Direction', (x) => x.direction], ['Amount (INR)', (x) => rup(x.amountMinor)]], rows: (d) => d.rows, total: (d) => d.rows.reduce((s, x) => s + (x.direction === 'in' ? x.amountMinor : -x.amountMinor), 0), totalLabel: 'Net (in - out)' },
};
exports.exportCsv = wrap(async (req, res) => {
  const def = EXPORTS[req.params.report]; if (!def) throw bad(`Unknown export. Choose one of: ${Object.keys(EXPORTS).join(', ')}`);
  if (!has(req, def.perm)) throw forbidden(`Missing permission: ${def.perm}`);
  const data = await def.run(req, req.query); const rows = def.rows(data); const lines = [def.cols.map((c) => cell(c[0])).join(',')];
  rows.forEach((r) => lines.push(def.cols.map((c) => cell(c[1](r))).join(',')));
  const totals = def.cols.map((_, i) => (i === 0 ? cell(def.totalLabel || 'TOTAL') : i === def.cols.length - 1 ? cell(rup(def.total(data))) : '')); lines.push(totals.join(','));
  await audit(req, { action: 'export', module: 'Finance', entity: 'Report', entityLabel: `CSV export ${req.params.report} (${rows.length} rows)` });
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="finance-${req.params.report}.csv"`, 'Cache-Control': 'private, no-store' }); res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
});
void Counter;
