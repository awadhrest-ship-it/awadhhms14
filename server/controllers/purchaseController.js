const { z } = require('zod');
const { InventoryItem, Property, PurchaseBudget, QuotationComparison, Attachment, GoodsReceipt, PurchaseReturn, VendorPayment } = require('../models');
const requests = require('../services/purchase/requests');
const budgets = require('../services/purchase/budgets');
const vendors = require('../services/purchase/vendors');
const quotations = require('../services/purchase/quotations');
const orders = require('../services/purchase/orders');
const receipts = require('../services/purchase/receipts');
const returns = require('../services/purchase/returns');
const invoices = require('../services/purchase/invoices');
const payments = require('../services/purchase/payments');
const reports = require('../services/purchase/reports');
const files = require('../services/purchase/files');
const C = require('../services/purchase/core');
const U = require('../services/inventory/units');
const { purchaseSettings, PURCHASE_DEFAULTS, inventorySettings } = require('../services/settings');
const { PURCHASE_APPROVERS } = require('../config/permissions');
const { audit } = require('../services/audit');
const { wrap, parse, escapeRegex } = require('../utils/wrap');
const { bad, notFound, forbidden } = require('../utils/ApiError');
const { Role } = require('../models');
require('../services/purchase/requests');          // registers the 'Purchase' approval handler with the Phase 1 framework

const ok = (res, data, extra = {}, status = 200) => res.status(status).json({ success: true, data, ...extra });
const keyOf = (req) => req.get('Idempotency-Key') || req.body?.idempotencyKey;
const needKey = (req, what) => { const k = keyOf(req); if (!k || String(k).length < 8) throw bad(`An Idempotency-Key (header or "idempotencyKey") of at least 8 characters is required to ${what}. It makes a double-click or retry safe.`); return String(k); };
const q = (req) => req.query || {};

exports.overview = wrap(async (req, res) => ok(res, await reports.overview(req)));

/* settings: approval rules live in the common Phase 1 store (approvalRules.Purchase); everything else under settings.purchase */
exports.getSettings = wrap(async (_req, res) => {
  const s = await purchaseSettings(); const roles = await Role.find({ key: { $in: PURCHASE_APPROVERS } }).select('key name').lean();
  ok(res, { ...s, defaults: PURCHASE_DEFAULTS, approverRoleOptions: roles, stockDepartments: (await inventorySettings()).stockDepartments,
    unconfirmed: ['Approval thresholds and exact hierarchy (Q41)', 'How department budgets are set / their periods and owners (Q32)', 'Current purchase approval process (Q32)', 'Mandatory number of quotations - none enforced', 'Payment terms, credit periods, payment methods and tax rules - none assumed', 'Whether a requester may approve their own request'] });
});
const settingsIn = z.object({
  approval: z.object({ blockSelfApproval: z.boolean().optional(), approverRoles: z.array(z.string()).min(1, 'Choose at least one approver role').optional(), thresholds: z.array(z.object({ minAmount: z.coerce.number().min(0), approverRoles: z.array(z.string()).min(1) })).optional() }).optional(),
  request: z.object({ requireEstimatedPrices: z.boolean().optional() }).optional(),
  quotation: z.object({ requireBeforeOrder: z.boolean().optional(), minimumQuotations: z.coerce.number().int().min(1).max(10).nullable().optional() }).optional(),
  budget: z.object({ enforcement: z.enum(['off', 'warn', 'block']).optional() }).optional(),
  order: z.object({ defaultDeliverTo: z.string().optional() }).optional(),
  invoice: z.object({ requireVerification: z.boolean().optional(), priceTolerancePercent: z.coerce.number().min(0).max(100).nullable().optional() }).optional(),
  payment: z.object({ methods: z.array(z.string().trim().min(1).max(40)).max(20).nullable().optional() }).optional(),
});
exports.updateSettings = wrap(async (req, res) => {
  const d = parse(settingsIn, req.body || {}); const prop = await Property.findOne(); if (!prop) throw notFound('Property not set up');
  const before = await purchaseSettings(); const cur = { ...(prop.settings?.purchase || {}) }; const next = { ...cur };
  for (const k of ['request', 'quotation', 'budget', 'order', 'invoice', 'payment']) if (d[k]) next[k] = { ...(cur[k] || {}), ...d[k] };
  if (d.approval) next.approval = { ...(cur.approval || {}), ...(d.approval.blockSelfApproval != null ? { blockSelfApproval: d.approval.blockSelfApproval } : {}) };
  if (d.order?.defaultDeliverTo && !(await inventorySettings()).stockDepartments.includes(d.order.defaultDeliverTo)) throw bad('Choose a stock department');
  const settings = { ...(prop.settings || {}), purchase: next };
  if (d.approval && (d.approval.approverRoles || d.approval.thresholds)) {                       // the common approval framework's rule for "Purchase"
    const rules = { ...(settings.approvalRules || {}) }; const old = rules.Purchase || {};
    const valid = new Set((await Role.find().select('key').lean()).map((r) => r.key)); const chk = (a) => a.forEach((r) => { if (!valid.has(r)) throw bad(`Unknown role "${r}"`); });
    if (d.approval.approverRoles) chk(d.approval.approverRoles); (d.approval.thresholds || []).forEach((t) => chk(t.approverRoles));
    const thresholds = (d.approval.thresholds || old.thresholds || []).map((t) => ({ minAmount: t.minAmount, approverRoles: t.approverRoles })).sort((a, b) => a.minAmount - b.minAmount);
    rules.Purchase = { required: true, approverRoles: d.approval.approverRoles || old.approverRoles || PURCHASE_APPROVERS, thresholds, configured: true };   // approval is always required for purchases (PDF s8)
    settings.approvalRules = rules;
  }
  prop.settings = settings; prop.markModified('settings'); await prop.save();
  const after = await purchaseSettings();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'PurchaseSettings', entityLabel: 'Purchase settings', oldValue: before, newValue: after });
  ok(res, after);
});

/* catalogue search for requesters (department managers have no inventory.view permission) */
exports.items = wrap(async (req, res) => {
  const f = { active: true }; const s = String(q(req).search || '').slice(0, 60); if (s) { const r = new RegExp(escapeRegex(s), 'i'); f.$or = [{ name: r }, { sku: r }]; }
  const units = await U.loadUnits(); const rows = await InventoryItem.find(f).select('sku name baseUnit purchaseUnit conversions trackExpiry lastPurchase').sort({ name: 1 }).limit(40).lean();
  ok(res, rows.map((i) => ({ ...i, units: U.convertibleUnits(i, units).map((u) => u.code || u) })));
});
exports.departments = wrap(async (req, res) => ok(res, { departments: require('../config/permissions').DEPARTMENTS, stockDepartments: (await inventorySettings()).stockDepartments, all: C.canAll(req), own: req.user.department }));

/* requests */
exports.requestList = wrap(async (req, res) => ok(res, await requests.list(req, q(req))));
exports.requestGet = wrap(async (req, res) => ok(res, await requests.get(req, req.params.id)));
exports.requestCreate = wrap(async (req, res) => { const { pr, replayed } = await requests.create(req, req.body, keyOf(req)); ok(res, C.expand(pr), { replayed }, replayed ? 200 : 201); });
exports.requestUpdate = wrap(async (req, res) => ok(res, C.expand(await requests.update(req, req.params.id, req.body))));
exports.requestSubmit = wrap(async (req, res) => { const r = await requests.submit(req, req.params.id); ok(res, C.expand(r.pr), { approval: r.approval, budget: r.budget }); });
exports.requestWithdraw = wrap(async (req, res) => ok(res, C.expand(await requests.withdraw(req, req.params.id))));
exports.requestCancel = wrap(async (req, res) => ok(res, C.expand(await requests.cancel(req, req.params.id, req.body?.reason))));

/* budgets */
exports.budgetList = wrap(async (req, res) => ok(res, await budgets.list(req, q(req))));
exports.budgetOverview = wrap(async (req, res) => ok(res, await budgets.overview(req, q(req))));
exports.budgetCreate = wrap(async (req, res) => ok(res, await budgets.create(req, req.body), {}, 201));
exports.budgetUpdate = wrap(async (req, res) => ok(res, await budgets.update(req, req.params.id, req.body)));
exports.budgetGet = wrap(async (req, res) => { const b = await PurchaseBudget.findById(req.params.id).lean(); if (!b) throw notFound('Budget not found'); if (!C.canAll(req) && b.department !== req.user.department) throw forbidden('This budget belongs to another department'); ok(res, C.expand(b)); });

/* vendors */
exports.vendorList = wrap(async (req, res) => ok(res, await vendors.list(req, q(req))));
exports.vendorGet = wrap(async (req, res) => ok(res, await vendors.get(req, req.params.id)));
exports.vendorCreate = wrap(async (req, res) => ok(res, await vendors.create(req, req.body), {}, 201));
exports.vendorUpdate = wrap(async (req, res) => ok(res, await vendors.update(req, req.params.id, req.body)));
exports.vendorActive = wrap(async (req, res) => ok(res, await vendors.setActive(req, req.params.id, req.body?.active !== false, req.body?.reason)));
exports.vendorHistory = wrap(async (req, res) => ok(res, await vendors.history(req, req.params.id)));

/* quotations */
exports.quoteList = wrap(async (req, res) => ok(res, await quotations.list(req, q(req))));
exports.quoteGet = wrap(async (req, res) => ok(res, await quotations.get(req, req.params.id)));
exports.quoteCreate = wrap(async (req, res) => ok(res, await quotations.create(req, req.body), {}, 201));
exports.quoteUpdate = wrap(async (req, res) => ok(res, await quotations.update(req, req.params.id, req.body)));
exports.quoteWithdraw = wrap(async (req, res) => ok(res, await quotations.withdraw(req, req.params.id, req.body?.reason)));
exports.comparison = wrap(async (req, res) => ok(res, await quotations.comparison(req, req.params.id)));
exports.selectQuote = wrap(async (req, res) => ok(res, await quotations.select(req, req.params.id, req.body?.quotationId, req.body?.reason)));
exports.comparisonGet = wrap(async (req, res) => { C.needAll(req); const c = await QuotationComparison.findById(req.params.id).lean(); if (!c) throw notFound('Comparison record not found'); ok(res, C.expand(c)); });

/* purchase orders */
exports.orderList = wrap(async (req, res) => ok(res, await orders.list(req, q(req))));
exports.orderGet = wrap(async (req, res) => ok(res, await orders.get(req, req.params.id)));
exports.orderCreate = wrap(async (req, res) => { const { po, replayed } = await orders.create(req, req.body, needKey(req, 'create a purchase order')); ok(res, C.expand(orders.view(po)), { replayed }, replayed ? 200 : 201); });
exports.orderIssue = wrap(async (req, res) => { const r = await orders.issue(req, req.params.id); ok(res, C.expand(orders.view(r.po)), { budget: r.budget }); });
exports.orderAmend = wrap(async (req, res) => ok(res, C.expand(orders.view(await orders.amend(req, req.params.id, req.body || {})))));
exports.orderCancel = wrap(async (req, res) => ok(res, C.expand(orders.view(await orders.cancel(req, req.params.id, req.body?.reason)))));
exports.orderClose = wrap(async (req, res) => ok(res, C.expand(orders.view(await orders.close(req, req.params.id, req.body?.reason)))));
exports.invoiceDraft = wrap(async (req, res) => ok(res, await orders.invoiceDraft(req, req.params.id)));

/* goods receipts */
exports.receiptList = wrap(async (req, res) => ok(res, await receipts.list(req, q(req))));
exports.receiptGet = wrap(async (req, res) => ok(res, await receipts.get(req, req.params.id)));
exports.receiptCreate = wrap(async (req, res) => { const { grn, replayed } = await receipts.create(req, req.body, needKey(req, 'record a goods receipt')); ok(res, C.expand(grn), { replayed }, replayed ? 200 : 201); });
exports.receiptRetry = wrap(async (req, res) => ok(res, C.expand((await receipts.retry(req, req.params.id)).grn)));
exports.receiptVoid = wrap(async (req, res) => ok(res, C.expand(await receipts.voidReceipt(req, req.params.id, req.body?.reason))));
exports.rejectedList = wrap(async (req, res) => ok(res, await receipts.rejected(req, q(req))));

/* purchase returns */
exports.returnList = wrap(async (req, res) => ok(res, await returns.list(req, q(req))));
exports.returnGet = wrap(async (req, res) => ok(res, await returns.get(req, req.params.id)));
exports.returnCreate = wrap(async (req, res) => { const { ret, replayed } = await returns.create(req, req.body, needKey(req, 'record a purchase return')); ok(res, C.expand(ret), { replayed }, replayed ? 200 : 201); });
exports.returnRetry = wrap(async (req, res) => ok(res, C.expand((await returns.retry(req, req.params.id)).ret)));
exports.returnVoid = wrap(async (req, res) => ok(res, C.expand(await returns.voidReturn(req, req.params.id, req.body?.reason))));

/* invoices & payments */
exports.invoiceList = wrap(async (req, res) => ok(res, await invoices.list(req, q(req))));
exports.invoiceGet = wrap(async (req, res) => ok(res, await invoices.get(req, req.params.id)));
exports.invoiceCreate = wrap(async (req, res) => { const { inv, replayed } = await invoices.create(req, req.body, keyOf(req)); ok(res, C.expand(inv), { replayed }, replayed ? 200 : 201); });
exports.invoiceUpdate = wrap(async (req, res) => ok(res, C.expand(await invoices.updateDraft(req, req.params.id, req.body))));
exports.invoiceMeta = wrap(async (req, res) => ok(res, C.expand(await invoices.patchMeta(req, req.params.id, req.body || {}))));
exports.invoiceRecord = wrap(async (req, res) => ok(res, C.expand(await invoices.record(req, req.params.id))));
exports.invoiceVerify = wrap(async (req, res) => ok(res, C.expand(await invoices.verify(req, req.params.id))));
exports.invoiceDispute = wrap(async (req, res) => ok(res, C.expand(await invoices.dispute(req, req.params.id, req.body?.reason))));
exports.invoiceResolve = wrap(async (req, res) => ok(res, C.expand(await invoices.resolveDispute(req, req.params.id, req.body?.note))));
exports.invoiceVoid = wrap(async (req, res) => ok(res, C.expand(await invoices.voidInvoice(req, req.params.id, req.body?.reason))));
exports.invoiceReconciliation = wrap(async (req, res) => ok(res, await invoices.reconciliation(req, req.params.id)));
exports.invoiceReconcile = wrap(async (req, res) => ok(res, C.expand(await invoices.reconcile(req, req.params.id, req.body?.note))));
exports.paymentList = wrap(async (req, res) => ok(res, await payments.list(req, q(req))));
exports.paymentRecord = wrap(async (req, res) => { const { payment, replayed } = await payments.record(req, req.body, needKey(req, 'record a payment')); ok(res, C.expand(payment), { replayed }, replayed ? 200 : 201); });
exports.paymentReverse = wrap(async (req, res) => { const { payment, replayed } = await payments.reverse(req, req.params.id, req.body?.reason, needKey(req, 'reverse a payment')); ok(res, C.expand(payment), { replayed }, replayed ? 200 : 201); });
exports.payables = wrap(async (req, res) => ok(res, await payments.payables(req, q(req))));

/* reports */
exports.reportList = wrap(async (_req, res) => ok(res, reports.catalogue()));
exports.report = wrap(async (req, res) => {
  const rep = await reports.run(req, req.params.key, q(req));
  if (q(req).format === 'csv') { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="purchase-${req.params.key}.csv"` }); return res.send(`\uFEFF${reports.toCsv(rep)}`); }
  ok(res, rep);
});

/* documents */
exports.fileUpload = wrap(async (req, res) => { const a = await files.upload(req, req.params.type, req.params.id); ok(res, a, {}, 201); });
exports.fileList = wrap(async (req, res) => ok(res, await files.list(req, req.params.type, req.params.id)));
