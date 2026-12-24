/**
 * Purchase reports (PDF s5 lists no purchase reports; the client's Q43 asks whether they are needed, so these are provisional and
 * read-only). Every figure comes from persisted records. Stages are reported separately - requested, approved, ordered, received,
 * invoiced, paid - and are never added together (see budgets.js for the single non-duplicated commitment figure).
 */
const { PurchaseRequest, VendorQuotation, QuotationComparison, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorInvoice, VendorPayment, Vendor, PurchaseBudget } = require('../../models');
const budgets = require('./budgets');
const requests = require('./requests');
const receipts = require('./receipts');
const { bad } = require('../../utils/ApiError');
const { todayStr } = require('../../utils/dates');
const C = require('./core');

const R = (m) => C.rupees(m);
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const money = (key, label) => ({ key, label, type: 'money' });
const col = (key, label, type) => ({ key, label, type });
const range = (q, field) => (q.from || q.to ? { [field]: { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) } } : {});
const eq = (q, ...keys) => Object.fromEntries(keys.filter((k) => q[k]).map((k) => [k, q[k]]));

const DEFS = {
  'requests': { title: 'Purchase requests', perm: 'purchase.reports', columns: [col('number', 'Request'), col('date', 'Date'), col('department', 'Department'), col('requestedBy', 'Requested by'), col('status', 'Status'), col('lines', 'Items', 'number'), money('estimated', 'Estimated value'), col('requiredBy', 'Required by')], totals: ['lines', 'estimated'],
    async fetch(req, q) { const f = { ...(C.deptScope(req) ? { department: C.deptScope(req) } : eq(q, 'department')), ...range(q, 'requestDate'), ...(q.status ? { status: q.status } : {}) };
      return (await PurchaseRequest.find(f).sort({ requestDate: -1 }).limit(2000).lean()).map((r) => ({ number: r.requestNumber, date: day(r.requestDate), department: r.department, requestedBy: r.requestedByName, status: r.status, lines: r.lines.length, estimated: R(r.estTotalMinor), requiredBy: day(r.requiredBy) })); } },
  'approvals': { title: 'Purchase approvals', columns: [col('number', 'Request'), col('department', 'Department'), col('version', 'Version', 'number'), col('approval', 'Approval ref'), col('outcome', 'Outcome'), col('by', 'By'), col('at', 'When'), money('amount', 'Value'), col('reason', 'Reason')], totals: ['amount'],
    async fetch(req, q) { const rows = []; const f = { ...(C.deptScope(req) ? { department: C.deptScope(req) } : eq(q, 'department')), ...range(q, 'requestDate') };
      for (const r of await PurchaseRequest.find(f).sort({ requestDate: -1 }).limit(1000).lean()) for (const h of r.approvalHistory || []) if (!q.status || h.outcome === q.status) rows.push({ number: r.requestNumber, department: r.department, version: h.version, approval: h.number, outcome: h.outcome, by: h.byName, at: day(h.at), amount: R(h.amountMinor), reason: h.reason });
      return rows; } },
  'budgets': { title: 'Department budgets', columns: [col('department', 'Department'), col('budget', 'Budget'), col('period', 'Period'), money('amount', 'Budget amount'), money('requested', 'Requested (pending)'), money('approved', 'Approved, not ordered'), money('ordered', 'Order commitments'), money('commitment', 'Total commitment'), money('received', 'Received'), money('invoiced', 'Invoiced'), money('paid', 'Paid'), money('remaining', 'Remaining')], totals: [],
    async fetch(req, q) { const o = await budgets.overview(req, q); const rows = o.budgets.map((b) => ({ department: b.department, budget: `${b.budgetNumber} ${b.name}`, period: `${day(b.startDate)} → ${day(b.endDate)}`, amount: b.amount, requested: b.figures.requested, approved: b.figures.approvedNotOrdered, ordered: b.figures.poCommitted, commitment: b.figures.totalCommitment, received: b.figures.received, invoiced: b.figures.invoiced, paid: b.figures.paid, remaining: b.remaining }));
      return [...rows, ...o.notConfigured.map((d) => ({ department: d, budget: 'Not configured' }))]; } },
  'quotations': { title: 'Vendor quotations', columns: [col('number', 'Quotation'), col('request', 'Request'), col('vendor', 'Vendor'), col('vendorRef', 'Vendor ref'), col('date', 'Date'), col('validUntil', 'Valid until'), col('status', 'Status'), money('total', 'Total')], totals: ['total'],
    async fetch(req, q) { C.needAll(req); return (await VendorQuotation.find({ ...eq(q, 'vendor'), ...range(q, 'quotationDate'), ...(q.status ? { status: q.status } : {}) }).sort({ quotationDate: -1 }).limit(2000).lean()).map((x) => ({ number: x.quotationNumber, request: x.requestNumber, vendor: x.vendorSnapshot?.name, vendorRef: x.vendorRef, date: day(x.quotationDate), validUntil: day(x.validUntil), status: x.status, total: R(x.totalMinor) })); } },
  'comparison': { title: 'Quotation comparison & selection', columns: [col('request', 'Request'), col('quotation', 'Quotation'), col('vendor', 'Vendor'), money('total', 'Quoted total'), col('status', 'Status'), col('selectedBy', 'Decided by'), col('reason', 'Reason'), col('at', 'When')], totals: [],
    async fetch(req, q) { C.needAll(req); const rows = []; const qs = await VendorQuotation.find({ status: { $ne: 'Withdrawn' }, ...range(q, 'quotationDate') }).lean(); const by = new Map();
      for (const x of qs) { const a = by.get(String(x.request)) || []; a.push(x); by.set(String(x.request), a); }
      const sel = new Map((await QuotationComparison.find({ active: true }).lean()).map((s) => [String(s.request), s]));
      for (const list of by.values()) { if (list.length < 2) continue; const s = sel.get(String(list[0].request)); for (const x of list) rows.push({ request: x.requestNumber, quotation: x.quotationNumber, vendor: x.vendorSnapshot?.name, total: R(x.totalMinor), status: x.status, selectedBy: s && String(s.selectedQuotation) === String(x._id) ? s.selectedByName : '', reason: s && String(s.selectedQuotation) === String(x._id) ? s.reason : '', at: s && String(s.selectedQuotation) === String(x._id) ? day(s.selectedAt) : '' }); }
      return rows; } },
  'orders': { title: 'Purchase orders', columns: [col('number', 'Order'), col('date', 'Date'), col('vendor', 'Vendor'), col('department', 'Department'), col('request', 'Request'), col('status', 'Status'), money('total', 'Order total'), money('committed', 'Commitment')], totals: ['total', 'committed'],
    async fetch(req, q) { C.needAll(req); return (await PurchaseOrder.find({ ...eq(q, 'vendor', 'department'), ...range(q, 'poDate'), ...(q.status ? { status: q.status } : {}), ...(q.item ? { 'lines.item': q.item } : {}) }).sort({ poDate: -1 }).limit(2000).lean()).map((p) => ({ number: p.poNumber, date: day(p.poDate), vendor: p.vendorSnapshot?.name, department: p.department, request: p.requestNumber, status: p.status, total: R(p.totalMinor), committed: R(p.committedMinor) })); } },
  'pending-delivery': { title: 'Pending deliveries', columns: [col('number', 'Order'), col('vendor', 'Vendor'), col('expected', 'Expected'), col('overdue', 'Overdue?'), col('item', 'Item'), col('unit', 'Unit'), col('ordered', 'Ordered', 'number'), col('received', 'Accepted', 'number'), col('outstanding', 'Outstanding', 'number')], totals: [],
    async fetch(req, q) { C.needAll(req); const today = todayStr(); const rows = [];
      for (const p of await PurchaseOrder.find({ status: { $in: ['Issued', 'Partially Received'] }, ...eq(q, 'vendor', 'department'), ...range(q, 'poDate') }).sort({ expectedDate: 1 }).limit(1000).lean()) for (const l of p.lines) if (l.outstandingQ > 0 && (!q.item || String(l.item) === q.item)) rows.push({ number: p.poNumber, vendor: p.vendorSnapshot?.name, expected: day(p.expectedDate), overdue: p.expectedDate && day(p.expectedDate) < today ? 'Yes' : '', item: l.description, unit: l.unit, ordered: l.quantity, received: C.enteredQty(l.acceptedQ, l.baseFactor), outstanding: C.enteredQty(l.outstandingQ, l.baseFactor) });
      return rows; } },
  'receipts': { title: 'Goods received', columns: [col('grn', 'Receipt'), col('date', 'Date'), col('po', 'Order'), col('vendor', 'Vendor'), col('item', 'Item'), col('unit', 'Unit'), col('ordered', 'Ordered', 'number'), col('received', 'Received', 'number'), col('accepted', 'Accepted', 'number'), col('rejected', 'Rejected', 'number'), money('value', 'Accepted value'), col('stock', 'Stock movement')], totals: ['received', 'accepted', 'rejected', 'value'],
    async fetch(req, q) { C.needAll(req); const rows = [];
      for (const g of await GoodsReceipt.find({ status: 'Posted', ...eq(q, 'vendor'), ...range(q, 'receiptDate'), ...(q.item ? { 'lines.item': q.item } : {}) }).sort({ receiptDate: -1 }).limit(1000).lean()) for (const l of g.lines) if (!q.item || String(l.item) === q.item) rows.push({ grn: g.grnNumber, date: day(g.receiptDate), po: g.poNumber, vendor: g.vendorSnapshot?.name, item: l.description, unit: l.unit, ordered: l.orderedQuantity, received: l.receivedQuantity, accepted: l.acceptedQuantity, rejected: l.rejectedQuantity, value: R(C.lineSubtotal(l.acceptedQuantity, l.unitPriceMinor)), stock: g.stockMovementNumber });
      return rows; } },
  'rejected': { title: 'Rejected goods', columns: [col('grn', 'Receipt'), col('date', 'Date'), col('po', 'Order'), col('vendor', 'Vendor'), col('item', 'Item'), col('unit', 'Unit'), col('rejected', 'Rejected', 'number'), col('returned', 'Returned', 'number'), col('awaiting', 'Awaiting return', 'number'), col('reason', 'Reason'), col('by', 'Rejected by'), col('status', 'Status')], totals: ['rejected', 'returned', 'awaiting'],
    async fetch(req, q) { return (await receipts.rejected(req, q)).map((r) => ({ grn: r.grnNumber, date: day(r.date), po: r.poNumber, vendor: r.vendorName, item: r.description, unit: r.unit, rejected: r.rejectedQuantity, returned: r.returnedQuantity, awaiting: r.awaitingReturnQuantity, reason: r.reason, by: r.rejectedByName, status: r.status })); } },
  'returns': { title: 'Purchase returns', columns: [col('number', 'Return'), col('date', 'Date'), col('vendor', 'Vendor'), col('grn', 'Receipt'), col('po', 'Order'), col('item', 'Item'), col('source', 'Source'), col('quantity', 'Quantity', 'number'), col('unit', 'Unit'), money('value', 'Value'), col('stock', 'Stock movement'), col('reason', 'Reason')], totals: ['value'],
    async fetch(req, q) { C.needAll(req); const rows = [];
      for (const r of await PurchaseReturn.find({ status: 'Posted', ...eq(q, 'vendor'), ...range(q, 'returnDate') }).sort({ returnDate: -1 }).limit(1000).lean()) for (const l of r.lines) if (!q.item || String(l.item) === q.item) rows.push({ number: r.returnNumber, date: day(r.returnDate), vendor: r.vendorSnapshot?.name, grn: r.grnNumber, po: r.poNumber, item: l.description, source: l.source, quantity: l.quantity, unit: l.unit, value: R(l.valueMinor), stock: r.stockMovementNumber, reason: r.reason });
      return rows; } },
  'invoices': { title: 'Vendor invoices', columns: [col('number', 'Invoice'), col('vendorInvoice', 'Vendor invoice no.'), col('vendor', 'Vendor'), col('po', 'Order'), col('date', 'Date'), col('due', 'Due'), col('status', 'Status'), col('payment', 'Payment'), money('total', 'Total'), money('paid', 'Paid'), money('outstanding', 'Outstanding')], totals: ['total', 'paid', 'outstanding'],
    async fetch(req, q) { C.needAll(req); const today = C.hotelDate(todayStr()); const f = { ...eq(q, 'vendor', 'department'), ...range(q, 'invoiceDate'), ...(q.status ? { status: q.status } : {}) };
      return (await VendorInvoice.find(f).sort({ invoiceDate: -1 }).limit(2000).lean()).map((i) => ({ number: i.invoiceNumber, vendorInvoice: i.vendorInvoiceNumber, vendor: i.vendorSnapshot?.name, po: i.poNumber, date: day(i.invoiceDate), due: day(i.dueDate), status: i.dueDate && i.dueDate < today && i.outstandingMinor > 0 && !['Cancelled', 'Draft'].includes(i.status) ? `${i.status} (overdue)` : i.status, payment: i.paymentStatus, total: R(i.totalMinor), paid: R(i.paidMinor), outstanding: R(i.outstandingMinor) })); } },
  'outstanding': { title: 'Outstanding vendor balances', columns: [col('vendor', 'Vendor'), col('invoices', 'Open invoices', 'number'), money('invoiced', 'Invoiced'), money('paid', 'Paid'), money('outstanding', 'Outstanding'), money('overdue', 'Of which overdue'), col('oldestDue', 'Oldest due date')], totals: ['invoices', 'invoiced', 'paid', 'outstanding', 'overdue'],
    async fetch(req, q) { C.needAll(req); const today = C.hotelDate(todayStr()); const m = new Map();
      for (const i of await VendorInvoice.find({ status: { $nin: ['Draft', 'Cancelled'] }, outstandingMinor: { $gt: 0 }, ...eq(q, 'vendor', 'department'), ...range(q, 'invoiceDate') }).lean()) { const k = String(i.vendor); const r = m.get(k) || { vendor: i.vendorSnapshot?.name, invoices: 0, invoiced: 0, paid: 0, outstanding: 0, overdue: 0, oldestDue: '' };
        r.invoices += 1; r.invoiced += i.totalMinor; r.paid += i.paidMinor; r.outstanding += i.outstandingMinor; if (i.dueDate && i.dueDate < today) r.overdue += i.outstandingMinor; if (i.dueDate && (!r.oldestDue || day(i.dueDate) < r.oldestDue)) r.oldestDue = day(i.dueDate); m.set(k, r); }
      return [...m.values()].map((r) => ({ ...r, invoiced: R(r.invoiced), paid: R(r.paid), outstanding: R(r.outstanding), overdue: R(r.overdue) })).sort((a, b) => b.outstanding - a.outstanding); } },
  'payments': { title: 'Vendor payment tracking', columns: [col('number', 'Payment'), col('date', 'Date'), col('type', 'Type'), col('vendor', 'Vendor'), col('invoice', 'Invoice'), col('method', 'Method'), col('reference', 'Reference'), money('amount', 'Amount (reversals negative)'), col('by', 'Recorded by'), col('reason', 'Reversal reason')], totals: ['amount'],
    async fetch(req, q) { C.needAll(req); return (await VendorPayment.find({ status: 'Posted', ...eq(q, 'vendor', 'department', 'method'), ...range(q, 'paymentDate') }).sort({ paymentDate: -1 }).limit(2000).lean()).map((p) => ({ number: p.paymentNumber, date: day(p.paymentDate), type: p.type, vendor: p.vendorName, invoice: p.invoiceNumber, method: p.method, reference: p.reference, amount: R(p.type === 'Payment' ? p.amountMinor : -p.amountMinor), by: p.recordedByName, reason: p.reversalReason })); } },
  'vendor-history': { title: 'Vendor purchase history', columns: [col('vendor', 'Vendor'), col('quotations', 'Quotations', 'number'), col('orders', 'Orders', 'number'), money('ordered', 'Ordered'), col('rejectedLines', 'Rejected lines', 'number'), col('returns', 'Returns', 'number'), money('invoiced', 'Invoiced'), money('paid', 'Paid'), money('outstanding', 'Outstanding')], totals: ['quotations', 'orders', 'ordered', 'rejectedLines', 'returns', 'invoiced', 'paid', 'outstanding'],
    async fetch(req, q) { C.needAll(req); const rows = [];
      for (const v of await Vendor.find(q.vendor ? { _id: q.vendor } : {}).sort({ name: 1 }).limit(300).lean()) {
        const [qn, pos, rej, ret, inv, pay] = await Promise.all([VendorQuotation.countDocuments({ vendor: v._id, ...range(q, 'quotationDate') }), PurchaseOrder.find({ vendor: v._id, status: { $in: ['Issued', 'Partially Received', 'Fully Received', 'Closed'] }, ...range(q, 'poDate') }).select('totalMinor').lean(),
          GoodsReceipt.find({ vendor: v._id, status: 'Posted', hasRejections: true, ...range(q, 'receiptDate') }).select('lines').lean(), PurchaseReturn.countDocuments({ vendor: v._id, status: 'Posted', ...range(q, 'returnDate') }),
          VendorInvoice.find({ vendor: v._id, status: { $nin: ['Draft', 'Cancelled'] }, ...range(q, 'invoiceDate') }).select('totalMinor outstandingMinor').lean(), VendorPayment.find({ vendor: v._id, status: 'Posted', ...range(q, 'paymentDate') }).select('amountMinor type').lean()]);
        if (!qn && !pos.length && !inv.length && !pay.length) continue;
        rows.push({ vendor: v.name, quotations: qn, orders: pos.length, ordered: R(pos.reduce((s, p) => s + p.totalMinor, 0)), rejectedLines: rej.reduce((s, g) => s + g.lines.filter((l) => l.rejectedQ > 0).length, 0), returns: ret, invoiced: R(inv.reduce((s, i) => s + i.totalMinor, 0)), paid: R(pay.reduce((s, p) => s + (p.type === 'Payment' ? p.amountMinor : -p.amountMinor), 0)), outstanding: R(inv.reduce((s, i) => s + i.outstandingMinor, 0)) });
      }
      return rows; } },
};

async function run(req, key, q = {}) {
  const d = DEFS[key]; if (!d) throw bad('Unknown report');
  const rows = await d.fetch(req, q);
  const totals = {}; for (const t of d.totals || []) totals[t] = Math.round(rows.reduce((s, r) => s + (Number(r[t]) || 0), 0) * 100) / 100;
  return { key, title: d.title, columns: d.columns, rows, totals, count: rows.length, filters: q, note: 'Stages are reported separately (requested, approved, ordered, received, invoiced, paid) and are never added together.' };
}
const catalogue = () => Object.entries(DEFS).map(([key, d]) => ({ key, title: d.title }));
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (rep) => [rep.columns.map((c) => csvCell(c.label)).join(','), ...rep.rows.map((r) => rep.columns.map((c) => csvCell(r[c.key])).join(','))].join('\n');

/* ------------------------------------------------------------------ overview */
async function overview(req) {
  const sc = C.deptScope(req); const all = C.canAll(req); const today = C.hotelDate(todayStr());
  const reqF = sc ? { department: sc } : {};
  const [pending, approved, drafts, mine] = await Promise.all([PurchaseRequest.countDocuments({ ...reqF, status: 'Pending Approval' }), PurchaseRequest.countDocuments({ ...reqF, status: { $in: ['Approved', 'Partially Ordered'] } }), PurchaseRequest.countDocuments({ ...reqF, status: 'Draft' }), PurchaseRequest.countDocuments({ requestedBy: req.user._id, status: { $in: ['Rejected'] } })]);
  const out = { requests: { pendingApproval: pending, awaitingOrder: approved, drafts, rejectedMine: mine } };
  if (all) {
    const [openPo, pendingDelivery, failedGrn, failedRet, rej, invOpen, invOver, vendors, pos] = await Promise.all([PurchaseOrder.countDocuments({ status: 'Draft' }), PurchaseOrder.countDocuments({ status: { $in: ['Issued', 'Partially Received'] } }), GoodsReceipt.countDocuments({ status: { $in: ['Stock-in Failed', 'Posting'] } }), PurchaseReturn.countDocuments({ status: { $in: ['Stock-out Failed', 'Posting'] } }),
      (await receipts.rejected(req, { status: 'Awaiting return' })).length, VendorInvoice.find({ status: { $nin: ['Draft', 'Cancelled'] }, outstandingMinor: { $gt: 0 } }).select('outstandingMinor dueDate').lean(), VendorInvoice.countDocuments({ status: { $nin: ['Draft', 'Cancelled'] }, outstandingMinor: { $gt: 0 }, dueDate: { $lt: today } }), Vendor.countDocuments({ active: true }),
      PurchaseOrder.find({ status: { $in: ['Issued', 'Partially Received'] }, expectedDate: { $lt: today } }).countDocuments()]);
    Object.assign(out, { orders: { drafts: openPo, pendingDelivery, overdueDelivery: pos, needAttention: failedGrn + failedRet, receiptsFailed: failedGrn, returnsFailed: failedRet }, rejectedAwaitingReturn: rej,
      invoices: { open: invOpen.length, overdue: invOver, outstandingMinor: invOpen.reduce((s, i) => s + i.outstandingMinor, 0) }, activeVendors: vendors });
  }
  out.budgets = await budgets.overview(req, {});
  return C.expand(out);
}

module.exports = { run, catalogue, toCsv, overview, DEFS };
