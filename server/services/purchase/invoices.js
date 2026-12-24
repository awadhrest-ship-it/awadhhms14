/**
 * Module 9.4 (part 1) - vendor invoices.
 *  - An invoice need not match the order or the receipt exactly. Differences are SHOWN (reconciliation) and may be acknowledged; the
 *    purchase order and the inventory receipt are never altered to make an invoice fit.
 *  - Totals are recomputed on the server in integer paise. After recording, the amounts are immutable (void and re-enter instead);
 *    `paidMinor` / `outstandingMinor` only ever change through payments (see payments.js), guarded atomically.
 *  - The same vendor invoice number cannot be recorded twice for a vendor (unique while the invoice is not cancelled).
 */
const { z } = require('zod');
const { VendorInvoice, Vendor, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorPayment, Counter, Attachment } = require('../../models');
const { audit } = require('../audit');
const { purchaseSettings } = require('../settings');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const { todayStr } = require('../../utils/dates');
const C = require('./core');

const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const blank = (t) => t.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const lineIn = z.object({ poLine: blank(oid), description: z.string().trim().min(2, 'Describe the invoiced item').max(200), quantity: z.coerce.number({ invalid_type_error: 'Enter a quantity' }), unit: blank(z.string().trim().max(20)),
  unitPrice: z.union([z.string(), z.number()]), taxPercent: z.union([z.string(), z.number()]).optional().nullable() });
const bodyIn = z.object({ vendorId: oid, vendorInvoiceNumber: z.string().trim().min(1, 'Enter the vendor\'s invoice number').max(60), invoiceDate: z.string(), dueDate: blank(z.string()), poId: blank(oid), grnIds: z.array(oid).optional(),
  lines: z.array(lineIn).min(1, 'Add at least one invoice line').max(200), charges: z.array(z.object({ label: z.string().optional(), amount: z.union([z.string(), z.number()]).optional() })).optional(), notes: blank(z.string().trim().max(1000)), draft: z.boolean().optional() });

const payableStatuses = (st) => (st.invoice.requireVerification ? ['Approved'] : ['Recorded', 'Approved']);
const overdue = (i, today) => !!i.dueDate && i.dueDate < today && i.outstandingMinor > 0 && !['Cancelled', 'Draft'].includes(i.status);
const decorate = (i) => { const today = C.hotelDate(todayStr()); return { ...i, overdue: overdue(i, today) }; };

async function build(d, vendor, po, grns) {
  const invoiceDate = C.hotelDate(d.invoiceDate, 'Invoice date'); const dueDate = C.optDate(d.dueDate, 'Due date');
  if (dueDate && dueDate < invoiceDate) throw bad('The due date cannot be before the invoice date');
  const lines = d.lines.map((l, i) => {
    const n = i + 1; const quantity = C.cleanQty(l.quantity, `Line ${n} quantity`); const unitPriceMinor = C.toMinorStrict(l.unitPrice, `Line ${n} unit price`); const taxPercent = C.cleanTax(l.taxPercent, `Line ${n}`);
    let item; if (l.poLine) { const pl = po?.lines.id(l.poLine); if (!pl) throw bad(`Line ${n}: that line is not on the linked purchase order`); item = pl.item; }
    return { poLine: l.poLine, item, description: l.description, quantity, unit: l.unit, unitPriceMinor, taxPercent, ...C.priceLine({ quantity, unitPriceMinor, taxPercent }) };
  });
  const charges = C.cleanCharges(d.charges); const tot = C.documentTotals(lines, charges);
  if (tot.totalMinor <= 0) throw bad('The invoice total must be greater than zero');
  return { vendor: vendor._id, vendorSnapshot: C.snapVendor(vendor), vendorInvoiceNumber: d.vendorInvoiceNumber, invoiceKey: C.norm(d.vendorInvoiceNumber), po: po?._id, poNumber: po?.poNumber, department: po?.department, grns: grns.map((g) => g._id),
    invoiceDate, dueDate, lines, charges, ...tot, outstandingMinor: tot.totalMinor, paidMinor: 0, notes: d.notes };
}
async function context(d) {
  const vendor = await Vendor.findById(d.vendorId); if (!vendor) throw notFound('Vendor not found');
  let po = null; if (d.poId) { po = await PurchaseOrder.findById(d.poId); if (!po) throw notFound('Purchase order not found'); if (String(po.vendor) !== String(vendor._id)) throw bad('That purchase order belongs to a different vendor'); if (po.status === 'Draft' || po.status === 'Cancelled') throw bad(`Invoices cannot be linked to a ${po.status.toLowerCase()} order`); }
  const grns = d.grnIds?.length ? await GoodsReceipt.find({ _id: { $in: d.grnIds }, vendor: vendor._id, ...(po ? { po: po._id } : {}) }) : []; if ((d.grnIds || []).length !== grns.length) throw bad('One of the goods receipts does not belong to this vendor / order');
  return { vendor, po, grns };
}
async function dupCheck(vendorId, key, exceptId) {
  if (await VendorInvoice.exists({ vendor: vendorId, activeKey: `${vendorId}|${key}`, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })) throw conflict('An invoice with this number is already recorded for this vendor.');
}

async function create(req, b, key) {
  const k = key ? C.scopedKey(req, key) : undefined;
  if (k) { const ex = await VendorInvoice.findOne({ idempotencyKey: k }); if (ex) return { inv: ex, replayed: true }; }
  const d = parse(bodyIn, b || {}); const { vendor, po, grns } = await context(d); const st = await purchaseSettings();
  const doc = await build(d, vendor, po, grns); await dupCheck(vendor._id, doc.invoiceKey);
  const inv = new VendorInvoice({ ...doc, activeKey: `${vendor._id}|${doc.invoiceKey}`, status: d.draft ? 'Draft' : (st.invoice.requireVerification ? 'Pending Verification' : 'Recorded'), createdBy: req.user._id, createdByName: req.user.name, idempotencyKey: k, history: [C.stamp(req, d.draft ? 'Saved as draft' : 'Recorded')] });
  inv.invoiceNumber = await Counter.next('VIN', 4);
  try { await inv.save(); } catch (e) { if (C.isDup(e)) { const again = k && await VendorInvoice.findOne({ idempotencyKey: k }); if (again) return { inv: again, replayed: true }; throw conflict('An invoice with this number is already recorded for this vendor.'); } throw e; }
  await audit(req, { action: 'create', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} ${vendor.name} #${inv.vendorInvoiceNumber}`, newValue: { totalMinor: inv.totalMinor, po: inv.poNumber, status: inv.status, lines: inv.lines.length } });
  return { inv, replayed: false };
}
async function updateDraft(req, id, b) {
  const inv = await VendorInvoice.findById(id); if (!inv) throw notFound('Invoice not found');
  if (inv.status !== 'Draft') throw conflict('A recorded invoice cannot be edited. Void it and enter a corrected one - the original stays in the audit trail.');
  const d = parse(bodyIn, { ...b, vendorId: String(inv.vendor) }); const { vendor, po, grns } = await context(d); const doc = await build(d, vendor, po, grns); await dupCheck(vendor._id, doc.invoiceKey, inv._id);
  const before = { totalMinor: inv.totalMinor, vendorInvoiceNumber: inv.vendorInvoiceNumber };
  inv.set({ ...doc, activeKey: `${vendor._id}|${doc.invoiceKey}` }); inv.history.push(C.stamp(req, 'Draft edited')); await inv.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} (draft)`, oldValue: before, newValue: { totalMinor: inv.totalMinor, vendorInvoiceNumber: inv.vendorInvoiceNumber } });
  return inv;
}
async function transition(req, id, from, to, action, extra = {}, note) {
  const inv = await VendorInvoice.findOneAndUpdate({ _id: id, status: { $in: [].concat(from) } }, { $set: { status: to, ...extra }, $push: { history: C.stamp(req, action, note) } }, { new: true });
  if (!inv) { const cur = await VendorInvoice.findById(id).select('status'); if (!cur) throw notFound('Invoice not found'); throw conflict(`This invoice is ${cur.status.toLowerCase()}`); }
  await audit(req, { action: 'status', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} → ${to}`, note });
  return inv;
}
async function record(req, id) { const st = await purchaseSettings(); return transition(req, id, 'Draft', st.invoice.requireVerification ? 'Pending Verification' : 'Recorded', 'Recorded'); }
const verify = (req, id) => transition(req, id, 'Pending Verification', 'Approved', 'Verified', { verifiedBy: req.user._id, verifiedAt: new Date() });
async function dispute(req, id, reason) {
  if (String(reason || '').trim().length < 3) throw bad('Enter the reason for the dispute');
  const cur = await VendorInvoice.findById(id).select('status'); if (!cur) throw notFound('Invoice not found');
  return transition(req, id, ['Recorded', 'Pending Verification', 'Approved'], 'Disputed', 'Disputed', { statusBeforeDispute: cur.status, disputeReason: String(reason).trim() }, reason);
}
async function resolveDispute(req, id, note) {
  const cur = await VendorInvoice.findById(id); if (!cur) throw notFound('Invoice not found'); if (cur.status !== 'Disputed') throw conflict('This invoice is not disputed');
  return transition(req, id, 'Disputed', cur.statusBeforeDispute || 'Recorded', 'Dispute resolved', { disputeReason: undefined }, note);
}
async function voidInvoice(req, id, reason) {
  if (String(reason || '').trim().length < 3) throw bad('Enter the reason for voiding this invoice');
  const inv = await VendorInvoice.findOneAndUpdate({ _id: id, status: { $ne: 'Cancelled' }, paidMinor: 0 }, { $set: { status: 'Cancelled', cancelReason: String(reason).trim(), cancelledAt: new Date(), outstandingMinor: 0 }, $unset: { activeKey: 1 }, $push: { history: C.stamp(req, 'Voided', reason) } }, { new: true });
  if (!inv) { const cur = await VendorInvoice.findById(id).select('status paidMinor'); if (!cur) throw notFound('Invoice not found'); throw conflict(cur.status === 'Cancelled' ? 'This invoice is already void' : 'Payments are recorded against this invoice. Reverse them first.'); }
  await audit(req, { action: 'delete', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} voided`, note: reason });
  return inv;
}
async function patchMeta(req, id, b) {
  const inv = await VendorInvoice.findById(id); if (!inv) throw notFound('Invoice not found'); if (inv.status === 'Cancelled') throw conflict('A void invoice cannot be changed');
  const before = { dueDate: inv.dueDate, notes: inv.notes };
  if ('dueDate' in b) { const dd = C.optDate(b.dueDate, 'Due date'); if (dd && dd < inv.invoiceDate) throw bad('The due date cannot be before the invoice date'); inv.dueDate = dd; }
  if ('notes' in b) inv.notes = String(b.notes || '').slice(0, 1000);
  inv.history.push(C.stamp(req, 'Details updated')); await inv.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} details`, oldValue: before, newValue: { dueDate: inv.dueDate, notes: inv.notes } });
  return inv;
}

/* ------------------------------------------------------------------ reconciliation (read-only comparison) */
async function reconciliation(req, id) {
  C.needAll(req); const inv = await VendorInvoice.findById(id).lean(); if (!inv) throw notFound('Invoice not found');
  if (!inv.po) return C.expand({ linked: false, invoice: { totalMinor: inv.totalMinor }, flags: [{ level: 'info', text: 'No purchase order is linked to this invoice, so it cannot be compared with an order or a receipt.' }], rows: [], reconciliation: inv.reconciliation });
  const st = await purchaseSettings(); const tol = st.invoice.priceTolerancePercent;
  const [po, grns, others] = await Promise.all([PurchaseOrder.findById(inv.po).lean(), GoodsReceipt.find({ po: inv.po, status: 'Posted' }).lean(), VendorInvoice.find({ po: inv.po, status: { $ne: 'Cancelled' }, _id: { $ne: inv._id } }).select('lines invoiceNumber').lean()]);
  const flags = []; const rows = [];
  const actual = new Map(); for (const g of grns) for (const l of g.lines) if (l.acceptedQuantity > 0) { const a = actual.get(String(l.poLine)) || []; a.push(l.unitPriceMinor); actual.set(String(l.poLine), a); }
  const otherQty = new Map(); for (const o of others) for (const l of o.lines) if (l.poLine) otherQty.set(String(l.poLine), (otherQty.get(String(l.poLine)) || 0) + l.quantity);
  let receivedValue = 0;
  for (const pl of po.lines) {
    const net = C.enteredQty(Math.max(0, pl.acceptedQ - pl.returnedQ), pl.baseFactor); const il = inv.lines.filter((l) => String(l.poLine) === String(pl._id)); const invQty = il.reduce((s, l) => s + l.quantity, 0);
    const invPrice = il.length ? il[0].unitPriceMinor : null; const prices = actual.get(String(pl._id)) || []; const rcvPrice = prices.length ? Math.max(...prices) : null;
    receivedValue += C.lineSubtotal(net, rcvPrice ?? pl.unitPriceMinor);
    const rowFlags = []; const billedAll = invQty + (otherQty.get(String(pl._id)) || 0);
    if (il.length && billedAll > net + 1e-9) rowFlags.push(`Billed ${C.U.round6(billedAll)} ${pl.unit} in total but only ${net} ${pl.unit} received (net of returns)`);
    if (il.length && invPrice != null && invPrice !== pl.unitPriceMinor && (tol == null || Math.abs(invPrice - pl.unitPriceMinor) * 100 > pl.unitPriceMinor * tol)) rowFlags.push('Invoice price differs from the order price');
    if (il.length && invPrice != null && rcvPrice != null && invPrice !== rcvPrice) rowFlags.push('Invoice price differs from the price recorded on receipt');
    if (!il.length && net > 0 && !(otherQty.get(String(pl._id)))) rowFlags.push('Received but not on this invoice');
    rows.push({ poLine: pl._id, description: pl.description, unit: pl.unit, ordered: pl.quantity, received: C.enteredQty(pl.acceptedQ, pl.baseFactor), returned: C.enteredQty(pl.returnedQ, pl.baseFactor), netReceived: net, invoiced: invQty, invoicedElsewhere: otherQty.get(String(pl._id)) || 0, orderPriceMinor: pl.unitPriceMinor, receiptPriceMinor: rcvPrice, invoicePriceMinor: invPrice, flags: rowFlags });
    rowFlags.forEach((t) => flags.push({ level: 'warn', text: `${pl.description}: ${t}` }));
  }
  for (const l of inv.lines.filter((x) => !x.poLine)) flags.push({ level: 'warn', text: `${l.description}: not linked to an order line` });
  if (!grns.length) flags.push({ level: 'warn', text: 'No goods have been received against this order yet.' });
  if (inv.totalMinor !== po.totalMinor) flags.push({ level: 'info', text: `Invoice total ₹${C.rupees(inv.totalMinor).toLocaleString('en-IN')} differs from the order total ₹${C.rupees(po.totalMinor).toLocaleString('en-IN')}.` });
  return C.expand({ linked: true, order: { poNumber: po.poNumber, totalMinor: po.totalMinor }, receivedValueMinor: receivedValue, invoice: { totalMinor: inv.totalMinor, subtotalMinor: inv.subtotalMinor, taxMinor: inv.taxMinor, chargesTotalMinor: inv.chargesTotalMinor },
    differenceFromOrderMinor: inv.totalMinor - po.totalMinor, flags, rows, discrepancies: flags.filter((f) => f.level === 'warn').length, reconciliation: inv.reconciliation });
}
async function reconcile(req, id, note) {
  const rec = await reconciliation(req, id); const n = rec.discrepancies;
  if (n > 0 && String(note || '').trim().length < 3) throw bad('There are differences: enter a note explaining why the invoice is accepted as it is');
  const inv = await VendorInvoice.findByIdAndUpdate(id, { $set: { reconciliation: { status: n ? 'Discrepancy acknowledged' : 'Matched', checkedBy: req.user._id, checkedByName: req.user.name, checkedAt: new Date(), note: String(note || '').trim() || undefined, discrepancies: rec.flags.filter((f) => f.level === 'warn') } }, $push: { history: C.stamp(req, n ? 'Reconciled with differences' : 'Reconciled - matched', note) } }, { new: true });
  await audit(req, { action: 'update', module: 'Purchase', entity: 'VendorInvoice', entityId: inv._id, entityLabel: `${inv.invoiceNumber} reconciliation`, newValue: inv.reconciliation, note });
  return inv;
}

/* ------------------------------------------------------------------ queries */
async function list(req, q = {}) {
  C.needAll(req); const f = {}; const today = C.hotelDate(todayStr());
  if (q.vendor) f.vendor = q.vendor; if (q.po) f.po = q.po; if (q.department) f.department = q.department; if (q.paymentStatus) f.paymentStatus = q.paymentStatus;
  if (q.status) f.status = { $in: String(q.status).split(',') };
  if (q.overdue === 'true') { f.dueDate = { $lt: today }; f.outstandingMinor = { $gt: 0 }; f.status = { $nin: ['Cancelled', 'Draft'] }; }
  if (q.from || q.to) f.invoiceDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ invoiceNumber: r }, { vendorInvoiceNumber: r }, { poNumber: r }, { 'vendorSnapshot.name': r }]; }
  const rows = await VendorInvoice.find(f).select('-history -appliedPayments -lines').sort({ invoiceDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean();
  return C.expand(rows.map(decorate));
}
async function get(req, id) {
  C.needAll(req); const inv = await VendorInvoice.findById(id).select('-appliedPayments').lean(); if (!inv) throw notFound('Invoice not found');
  const [payments, files] = await Promise.all([VendorPayment.find({ invoice: inv._id }).sort({ createdAt: 1 }).lean(), Attachment.find({ entityType: 'VendorInvoice', entityId: inv._id }).lean()]);
  const st = await purchaseSettings();
  return C.expand({ ...decorate(inv), payments, attachments: files, payable: payableStatuses(st).includes(inv.status), requireVerification: st.invoice.requireVerification });
}
/** Verifies outstanding = total - net posted payments for every invoice (should always return []). */
async function checkBalances() {
  const bad = []; const invs = await VendorInvoice.find({ status: { $ne: 'Draft' } }).select('totalMinor paidMinor outstandingMinor status').lean();
  const pays = await VendorPayment.aggregate([{ $match: { status: 'Posted' } }, { $group: { _id: '$invoice', net: { $sum: { $cond: [{ $eq: ['$type', 'Payment'] }, '$amountMinor', { $multiply: ['$amountMinor', -1] }] } } } }]);
  const net = new Map(pays.map((p) => [String(p._id), p.net]));
  for (const i of invs) { const p = net.get(String(i._id)) || 0; const exp = i.status === 'Cancelled' ? 0 : i.totalMinor - p; if (i.paidMinor !== p || i.outstandingMinor !== exp) bad.push({ invoice: i._id, paid: i.paidMinor, ledgerPaid: p, outstanding: i.outstandingMinor, expected: exp }); }
  return bad;
}

module.exports = { create, updateDraft, record, verify, dispute, resolveDispute, voidInvoice, patchMeta, reconciliation, reconcile, list, get, checkBalances, payableStatuses };
