/**
 * Module 9.4 (part 2) - vendor payment tracking, and the Phase 12 integration boundary.
 *
 * Phase 12 (Accounts & Finance) is NOT built here: no ledger, bank reconciliation, GST or P&L. This file is the single, well-defined place
 * where a vendor payment is recorded; Phase 12 should consume it through:
 *   - the `VendorPayment` collection (immutable rows: type Payment | Reversal, positive `amountMinor`, invoice / vendor / department refs),
 *   - GET /api/purchase/finance/payables  (open vendor liabilities per invoice)  and  GET /api/purchase/finance/payments,
 *   - the in-process domain events 'vendor.payment.recorded' / 'vendor.payment.reversed' (payload below).
 * No second payment system is needed later - only readers of these records.
 *
 * Integrity: a payment is a row with a unique idempotency key (Pending) -> ONE conditional atomic update on the invoice
 * (`outstandingMinor >= amount`, marker not yet applied, invoice payable) -> Posted. Overpayment, double-click, retry and concurrent
 * requests are therefore impossible; a crash between the steps is resumed by the sweeper without applying anything twice. Posted rows are
 * never edited or deleted: a mistake is corrected by a Reversal (reason required, permission purchase.payment.reverse).
 */
const { z } = require('zod');
const { VendorPayment, VendorInvoice, Counter, Attachment } = require('../../models');
const bus = require('../events');
const { audit } = require('../audit');
const { purchaseSettings } = require('../settings');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const { todayStr } = require('../../utils/dates');
const invoices = require('./invoices');
const C = require('./core');

const bodyIn = z.object({ invoiceId: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid invoice'), amount: z.union([z.string(), z.number()]), paymentDate: z.string(), method: z.string().trim().max(40).optional().or(z.literal('').transform(() => undefined)),
  reference: z.string().trim().max(80).optional().or(z.literal('').transform(() => undefined)), note: z.string().trim().max(500).optional().or(z.literal('').transform(() => undefined)) });

async function syncPaymentStatus(invoiceId) {
  const i = await VendorInvoice.findById(invoiceId).select('paidMinor outstandingMinor status'); if (!i) return;
  const ps = i.outstandingMinor <= 0 && i.paidMinor > 0 ? 'Paid' : i.paidMinor > 0 ? 'Part-paid' : 'Unpaid';
  await VendorInvoice.updateOne({ _id: i._id }, { $set: { paymentStatus: ps } });
}
const payload = (p) => ({ payment: String(p._id), paymentNumber: p.paymentNumber, type: p.type, invoice: String(p.invoice), invoiceNumber: p.invoiceNumber, vendor: String(p.vendor), vendorName: p.vendorName, department: p.department, amountMinor: p.amountMinor, paymentDate: p.paymentDate, method: p.method, reference: p.reference });

/** Apply a Pending payment / reversal to its invoice exactly once, then mark it Posted. */
async function apply(req, p) {
  if (p.status === 'Posted') return p;
  const st = await purchaseSettings();
  if (p.type === 'Payment') {
    const r = await VendorInvoice.updateOne({ _id: p.invoice, status: { $in: invoices.payableStatuses(st) }, appliedPayments: { $ne: p._id }, outstandingMinor: { $gte: p.amountMinor } },
      { $inc: { paidMinor: p.amountMinor, outstandingMinor: -p.amountMinor }, $push: { appliedPayments: p._id } });
    if (!r.modifiedCount && !(await VendorInvoice.exists({ _id: p.invoice, appliedPayments: p._id }))) {
      await VendorPayment.deleteOne({ _id: p._id, status: 'Pending' });                          // never became real: no trace in the ledger, nothing was applied
      const inv = await VendorInvoice.findById(p.invoice).select('status outstandingMinor invoiceNumber');
      if (inv && !invoices.payableStatuses(st).includes(inv.status)) throw conflict(inv.status === 'Pending Verification' ? 'This invoice must be verified before it can be paid.' : `A ${inv.status.toLowerCase()} invoice cannot be paid.`);
      throw conflict(`The payment exceeds what is outstanding on ${inv?.invoiceNumber || 'the invoice'} (₹${C.rupees(inv?.outstandingMinor || 0).toLocaleString('en-IN')}). Overpayment is not allowed.`);
    }
  } else {
    const r = await VendorInvoice.updateOne({ _id: p.invoice, appliedPayments: { $ne: p._id }, paidMinor: { $gte: p.amountMinor } }, { $inc: { paidMinor: -p.amountMinor, outstandingMinor: p.amountMinor }, $push: { appliedPayments: p._id } });
    if (!r.modifiedCount && !(await VendorInvoice.exists({ _id: p.invoice, appliedPayments: p._id }))) { await VendorPayment.deleteOne({ _id: p._id, status: 'Pending' }); await VendorPayment.updateOne({ _id: p.reversalOf, reversedBy: p._id }, { $unset: { reversedBy: 1 } }); throw conflict('The reversal does not fit the invoice balance.'); }
  }
  await syncPaymentStatus(p.invoice);
  const won = await VendorPayment.findOneAndUpdate({ _id: p._id, status: 'Pending' }, { $set: { status: 'Posted', postedAt: new Date() } }, { new: true });
  if (won) {
    await audit(req, { action: won.type === 'Payment' ? 'create' : 'update', module: 'Purchase', entity: 'VendorPayment', entityId: won._id, entityLabel: `${won.paymentNumber} ${won.type} ${won.vendorName} ${won.invoiceNumber}`, newValue: payload(won), note: won.reversalReason });
    await bus.publishAsync(won.type === 'Payment' ? 'vendor.payment.recorded' : 'vendor.payment.reversed', payload(won), { req });
  }
  return won || (await VendorPayment.findById(p._id));
}

async function record(req, b, key) {
  const k = C.scopedKey(req, key);
  const ex = await VendorPayment.findOne({ idempotencyKey: k }); if (ex) return { payment: await apply(req, ex), replayed: true };
  const d = parse(bodyIn, b || {}); const st = await purchaseSettings();
  const inv = await VendorInvoice.findById(d.invoiceId); if (!inv) throw notFound('Invoice not found');
  const amountMinor = C.toMinorStrict(d.amount, 'Payment amount', { allowZero: false });
  if (!invoices.payableStatuses(st).includes(inv.status)) throw conflict(inv.status === 'Pending Verification' ? 'This invoice must be verified before it can be paid.' : `A ${inv.status.toLowerCase()} invoice cannot be paid.`);
  if (amountMinor > inv.outstandingMinor) throw conflict(`The payment exceeds what is outstanding (₹${C.rupees(inv.outstandingMinor).toLocaleString('en-IN')}). Overpayment is not allowed.`);
  const paymentDate = C.hotelDate(d.paymentDate, 'Payment date'); if (paymentDate > C.hotelDate(todayStr())) throw bad('The payment date cannot be in the future');
  const methods = st.effectivePaymentMethods; let method = d.method;
  if (methods.length) { if (!method) throw bad('Choose the payment method'); if (!methods.includes(method)) throw bad(`"${method}" is not a configured payment method`); }
  const p = new VendorPayment({ type: 'Payment', invoice: inv._id, invoiceNumber: inv.invoiceNumber, vendorInvoiceNumber: inv.vendorInvoiceNumber, vendor: inv.vendor, vendorName: inv.vendorSnapshot?.name, department: inv.department, amountMinor, paymentDate, method, reference: d.reference, note: d.note,
    status: 'Pending', recordedBy: req.user._id, recordedByName: req.user.name, idempotencyKey: k });
  p.paymentNumber = await Counter.next('VPY', 4);
  try { await p.save(); } catch (e) { if (C.isDup(e)) { const again = await VendorPayment.findOne({ idempotencyKey: k }); if (again) return { payment: await apply(req, again), replayed: true }; } throw e; }
  return { payment: await apply(req, p), replayed: false };
}

/** Correct a mistaken payment: a separate Reversal row; the original is never edited or deleted. */
async function reverse(req, paymentId, reason, key) {
  if (String(reason || '').trim().length < 3) throw bad('Enter the reason for the reversal');
  const k = C.scopedKey(req, key);
  const ex = await VendorPayment.findOne({ idempotencyKey: k }); if (ex) return { payment: await apply(req, ex), replayed: true };
  const orig = await VendorPayment.findById(paymentId); if (!orig) throw notFound('Payment not found');
  if (orig.type !== 'Payment' || orig.status !== 'Posted') throw conflict('Only a recorded payment can be reversed');
  if (orig.reversedBy) throw conflict('This payment has already been reversed');
  const rev = new VendorPayment({ type: 'Reversal', invoice: orig.invoice, invoiceNumber: orig.invoiceNumber, vendorInvoiceNumber: orig.vendorInvoiceNumber, vendor: orig.vendor, vendorName: orig.vendorName, department: orig.department, amountMinor: orig.amountMinor,
    paymentDate: C.hotelDate(todayStr()), method: orig.method, reference: orig.reference, reversalOf: orig._id, reversalReason: String(reason).trim(), status: 'Pending', recordedBy: req.user._id, recordedByName: req.user.name, idempotencyKey: k });
  rev.paymentNumber = await Counter.next('VPY', 4);
  const claim = await VendorPayment.updateOne({ _id: orig._id, reversedBy: { $exists: false } }, { $set: { reversedBy: rev._id } });      // only one reversal can ever claim a payment
  if (!claim.modifiedCount) throw conflict('This payment has already been reversed');
  try { await rev.save(); } catch (e) { await VendorPayment.updateOne({ _id: orig._id, reversedBy: rev._id }, { $unset: { reversedBy: 1 } }); if (C.isDup(e)) { const again = await VendorPayment.findOne({ idempotencyKey: k }); if (again) return { payment: await apply(req, again), replayed: true }; } throw e; }
  return { payment: await apply(req, rev), replayed: false };
}
async function resumeStuck(olderThanMs = 60 * 1000) {
  const stuck = await VendorPayment.find({ status: 'Pending', updatedAt: { $lt: new Date(Date.now() - olderThanMs) } }); let n = 0;
  for (const p of stuck) { try { await apply({ user: null }, p); n += 1; } catch (e) { console.error(`resume ${p.paymentNumber} failed: ${e.message}`); } }
  return n;
}

async function list(req, q = {}) {
  C.needAll(req); const f = { status: 'Posted' };
  if (q.vendor) f.vendor = q.vendor; if (q.invoice) f.invoice = q.invoice; if (q.department) f.department = q.department; if (q.type) f.type = q.type; if (q.method) f.method = q.method;
  if (q.from || q.to) f.paymentDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ paymentNumber: r }, { invoiceNumber: r }, { vendorInvoiceNumber: r }, { vendorName: r }, { reference: r }]; }
  return C.expand(await VendorPayment.find(f).sort({ paymentDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 300, 1000)).lean());
}
/** Phase 12 read model: every unpaid / part-paid invoice with its due date. */
async function payables(req, q = {}) {
  C.needAll(req); const today = C.hotelDate(todayStr());
  const rows = await VendorInvoice.find({ status: { $nin: ['Draft', 'Cancelled'] }, outstandingMinor: { $gt: 0 }, ...(q.vendor ? { vendor: q.vendor } : {}) }).select('invoiceNumber vendorInvoiceNumber vendor vendorSnapshot poNumber department invoiceDate dueDate totalMinor paidMinor outstandingMinor status paymentStatus').sort({ dueDate: 1 }).lean();
  return C.expand(rows.map((i) => ({ ...i, vendorName: i.vendorSnapshot?.name, overdue: !!i.dueDate && i.dueDate < today })));
}

module.exports = { record, reverse, resumeStuck, list, payables, apply };
