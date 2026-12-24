/** Vendor directory + supplier history (Module 9.2). Vendors with history are never deleted - only deactivated. */
const { z } = require('zod');
const { Vendor, VendorQuotation, QuotationComparison, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorInvoice, VendorPayment, Counter } = require('../../models');
const { audit } = require('../audit');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const C = require('./core');

const text = (n) => z.string().trim().max(n).optional().or(z.literal('').transform(() => undefined));
const schema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{1,19}$/, 'Vendor code: 2-20 letters / numbers (. _ - allowed)').optional().or(z.literal('').transform(() => undefined)),
  name: z.string().trim().min(2, 'Enter the vendor name').max(120),
  contactPerson: text(80), phone: text(30), address: text(300), notes: text(1000), taxId: text(40), paymentTerms: text(200),
  email: z.string().trim().toLowerCase().email('Enter a valid e-mail address').optional().or(z.literal('').transform(() => undefined)),
  creditDays: z.coerce.number().int().min(0).max(3650).optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined)),
});

async function list(req, q = {}) {
  C.needAll(req);
  const f = {};
  if (q.active === 'true' || q.active === 'false') f.active = q.active === 'true';
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ name: r }, { code: r }, { contactPerson: r }, { phone: r }, { email: r }]; }
  return Vendor.find(f).sort({ name: 1 }).limit(Math.min(Number(q.limit) || 300, 500)).lean();
}
async function get(req, id) {
  C.needAll(req);
  const v = await Vendor.findById(id).lean(); if (!v) throw notFound('Vendor not found');
  return v;
}
async function create(req, body) {
  const d = parse(schema, body || {});
  const nameKey = C.norm(d.name); if (!nameKey) throw bad('Enter the vendor name');
  if (await Vendor.exists({ nameKey })) throw conflict('A vendor with this name already exists');
  const code = d.code || await Counter.next('VND', 4);
  if (await Vendor.exists({ code })) throw conflict(`Vendor code ${code} is already used`);
  try {
    const v = await Vendor.create({ ...d, code, nameKey, createdBy: req.user._id, updatedBy: req.user._id });
    await audit(req, { action: 'create', module: 'Purchase', entity: 'Vendor', entityId: v._id, entityLabel: `${v.code} ${v.name}`, newValue: v });
    return v;
  } catch (e) { if (C.isDup(e)) throw conflict('A vendor with this name or code already exists'); throw e; }
}
async function update(req, id, body) {
  const v = await Vendor.findById(id); if (!v) throw notFound('Vendor not found');
  const d = parse(schema.partial({ name: true }), body || {});
  const before = v.toObject();
  if (d.name && C.norm(d.name) !== v.nameKey) {
    const nameKey = C.norm(d.name); if (!nameKey) throw bad('Enter the vendor name');
    if (await Vendor.exists({ nameKey, _id: { $ne: v._id } })) throw conflict('A vendor with this name already exists');
    v.nameKey = nameKey;
  }
  for (const k of ['name', 'contactPerson', 'phone', 'email', 'address', 'notes', 'taxId', 'paymentTerms', 'creditDays']) if (k in (body || {})) v[k] = d[k] === undefined ? undefined : d[k];   // vendor code never changes once issued: documents refer to it
  v.updatedBy = req.user._id; await v.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'Vendor', entityId: v._id, entityLabel: `${v.code} ${v.name}`, oldValue: before, newValue: v });
  return v;                                                    // recorded quotations / orders keep their own vendor snapshot, so this edit changes nothing historical
}
async function setActive(req, id, active, reason) {
  const v = await Vendor.findById(id); if (!v) throw notFound('Vendor not found');
  if (!active && String(reason || '').trim().length < 3) throw bad('Enter a reason for deactivating this vendor');
  if (v.active === !!active) return v;
  const before = v.toObject();
  v.active = !!active; v.deactivatedReason = active ? undefined : String(reason).trim(); v.deactivatedAt = active ? undefined : new Date(); v.updatedBy = req.user._id; await v.save();
  await audit(req, { action: 'status', module: 'Purchase', entity: 'Vendor', entityId: v._id, entityLabel: `${v.code} ${v.name} ${active ? 'reactivated' : 'deactivated'}`, oldValue: before, newValue: v, note: reason });
  return v;
}
/** New quotations / orders need an active vendor. Historical records and settling existing invoices do not. */
function assertUsable(v) { if (!v) throw notFound('Vendor not found'); if (!v.active) throw bad(`${v.name} is inactive. Reactivate the vendor to use it for new purchases.`); return v; }

/** Everything recorded for one vendor. Only persisted records - no invented performance scores. */
async function history(req, id) {
  C.needAll(req);
  const vendor = await Vendor.findById(id).lean(); if (!vendor) throw notFound('Vendor not found');
  const [quotations, selections, orders, receipts, returns, invoices, payments] = await Promise.all([
    VendorQuotation.find({ vendor: id }).sort({ quotationDate: -1 }).limit(200).lean(),
    QuotationComparison.find({ selectedQuotation: { $in: (await VendorQuotation.find({ vendor: id }).select('_id').lean()).map((x) => x._id) } }).sort({ selectedAt: -1 }).limit(100).lean(),
    PurchaseOrder.find({ vendor: id }).sort({ poDate: -1 }).limit(200).lean(),
    GoodsReceipt.find({ vendor: id, status: { $ne: 'Voided' } }).sort({ receiptDate: -1 }).limit(200).lean(),
    PurchaseReturn.find({ vendor: id, status: { $ne: 'Voided' } }).sort({ returnDate: -1 }).limit(200).lean(),
    VendorInvoice.find({ vendor: id }).sort({ invoiceDate: -1 }).limit(200).lean(),
    VendorPayment.find({ vendor: id }).sort({ paymentDate: -1 }).limit(300).lean(),
  ]);
  // price history for the same inventory item: what this vendor quoted, what was ordered and what was actually paid per unit on receipt
  const prices = [];
  for (const q of quotations) for (const l of q.lines) if (l.item) prices.push({ item: l.item, description: l.description, kind: 'Quoted', ref: q.quotationNumber, date: q.quotationDate, unit: l.unit, unitPriceMinor: l.unitPriceMinor });
  for (const o of orders.filter((x) => x.status !== 'Draft' && x.status !== 'Cancelled')) for (const l of o.lines) if (l.item) prices.push({ item: l.item, description: l.description, kind: 'Ordered', ref: o.poNumber, date: o.poDate, unit: l.unit, unitPriceMinor: l.unitPriceMinor });
  for (const g of receipts) for (const l of g.lines) if (l.item && l.acceptedQuantity > 0) prices.push({ item: l.item, description: l.description, kind: 'Received', ref: g.grnNumber, date: g.receiptDate, unit: l.unit, unitPriceMinor: l.unitPriceMinor });
  prices.sort((a, b) => new Date(b.date) - new Date(a.date));
  const net = (type) => payments.filter((p) => p.type === type && p.status === 'Posted').reduce((s, p) => s + p.amountMinor, 0);
  const live = invoices.filter((i) => i.status !== 'Cancelled');
  const rejected = receipts.flatMap((g) => g.lines.filter((l) => l.rejectedQuantity > 0).map((l) => ({ grn: g.grnNumber, grnId: g._id, date: g.receiptDate, description: l.description, rejectedQuantity: l.rejectedQuantity, unit: l.unit, reason: l.rejectionReason })));
  return C.expand({ vendor, quotations, selections, orders, receipts, rejected, returns, invoices, payments, prices: prices.slice(0, 300),
    totals: { ordersMinor: orders.filter((o) => ['Issued', 'Partially Received', 'Fully Received', 'Closed'].includes(o.status)).reduce((s, o) => s + o.totalMinor, 0), invoicedMinor: live.reduce((s, i) => s + i.totalMinor, 0),
      paidMinor: net('Payment') - net('Reversal'), outstandingMinor: live.reduce((s, i) => s + i.outstandingMinor, 0) } });
}

module.exports = { list, get, create, update, setActive, assertUsable, history };
