/**
 * FinanceTxn projection (a READ MODEL; the operational records stay the source of truth and are never written here).
 *
 *  - One row per source transaction, keyed by a stable unique `sourceRef`:  gp:<Payment>  rp:<RestaurantPayment>  vp:/vr:<VendorPayment>  rf:<Refund>  ex:<Expense>
 *  - Idempotent: rows are inserted with $setOnInsert on the unique key, so repeated / concurrent / replayed processing can never create a second row or change a first one.
 *  - Not event-only: `sync()` reads the persisted sources (incremental, by `updatedAt` watermark with an overlap window) so a missed in-memory event is harmless.
 *    Events (`vendor.payment.*`) only make the projection appear sooner.
 *  - Recovery: `rebuild()` resets the watermarks and re-reads every source (optionally purging the read model first; nothing operational is touched).
 *  - Only money that really moved is projected: guest / restaurant payments, POSTED vendor payments & reversals, EXECUTED refunds, PAID expenses.
 *    Room-service folio postings are charges (Folio.charges), never payments, so they are never projected as receipts.
 */
const { Payment, RestaurantPayment, VendorPayment, Refund, Expense, FinanceTxn, FinanceSync, Folio, User, RestaurantBill } = require('../../models');
const { BanquetBooking } = require('../../models/banquet');
const { financeSettings, classify, istDate, isDup } = require('./core');
const M = require('../restaurant/money');

const OVERLAP_MS = 15 * 60 * 1000; const BATCH = 500;
let running = null; let lastRun = 0;

async function names(ids) { const u = await User.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(String))] } }).select('name').lean(); return Object.fromEntries(u.map((x) => [String(x._id), x.name])); }
async function bulk(rows) {
  if (!rows.length) return 0;
  try { const r = await FinanceTxn.bulkWrite(rows.map((d) => ({ updateOne: { filter: { sourceRef: d.sourceRef }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false }); return r.upsertedCount || 0; }
  catch (e) { if (isDup(e) || e.writeErrors?.every?.((w) => w.code === 11000)) return e.result?.upsertedCount || 0; throw e; }
}
const base = (s, d) => ({ ...d, methodClass: classify(d.method, s), projectedAt: new Date() });

/** Rows for one batch of each source type. */
const builders = {
  async 'guest-payment'(docs, s) {
    const nm = await names(docs.map((p) => p.receivedBy)); const fo = await Folio.find({ _id: { $in: docs.map((p) => p.folio) } }).select('folioNumber').lean(); const fn = Object.fromEntries(fo.map((f) => [String(f._id), f.folioNumber]));
    return docs.map((p) => base(s, { sourceRef: `gp:${p._id}`, kind: 'guest-receipt', direction: 'in', amountMinor: M.toMinor(p.amount), department: 'Front Office', method: p.method, reference: p.reference,
      label: `${fn[String(p.folio)] || 'Folio'} ${p.kind === 'Advance' ? 'advance' : 'payment'}`, occurredAt: p.receivedAt || p.createdAt, businessDate: istDate(p.receivedAt || p.createdAt), actor: p.receivedBy, actorName: nm[String(p.receivedBy)],
      sourceModel: 'Payment', sourceId: p._id, link: { folio: p.folio, reservation: p.reservation, guest: p.guest }, advance: p.kind === 'Advance' }));
  },
  async 'restaurant-payment'(docs, s) {
    const nm = await names(docs.map((p) => p.receivedBy));
    return docs.map((p) => base(s, { sourceRef: `rp:${p._id}`, kind: 'restaurant-receipt', direction: 'in', amountMinor: p.amountMinor, department: 'Restaurant', method: p.method, reference: p.reference,
      label: `Restaurant bill ${p.billNumber || ''}`.trim(), occurredAt: p.receivedAt || p.createdAt, businessDate: p.businessDate || istDate(p.receivedAt || p.createdAt), actor: p.receivedBy, actorName: p.receivedByName || nm[String(p.receivedBy)],
      sourceModel: 'RestaurantPayment', sourceId: p._id, link: { bill: p.bill } }));
  },
  async 'vendor-payment'(docs, s) {
    const posted = docs.filter((p) => p.status === 'Posted');
    return posted.map((p) => { const rev = p.type === 'Reversal'; return base(s, { sourceRef: `${rev ? 'vr' : 'vp'}:${p._id}`, kind: rev ? 'vendor-reversal' : 'vendor-payment', direction: rev ? 'in' : 'out', amountMinor: p.amountMinor, department: p.department || 'Purchase',
      method: p.method, reference: p.reference, label: `${p.paymentNumber} ${p.vendorName || ''} ${p.invoiceNumber || ''}`.trim(), occurredAt: p.postedAt || p.createdAt, businessDate: istDate(p.paymentDate), actor: p.recordedBy, actorName: p.recordedByName,
      sourceModel: 'VendorPayment', sourceId: p._id, link: { invoice: p.invoice, vendor: p.vendor, refundOf: rev && p.reversalOf ? `vp:${p.reversalOf}` : undefined } }); });
  },
  async 'banquet-payment'(docs, s) {
    return docs.flatMap((b) => (b.payments || []).map((p) => base(s, { sourceRef: `bq:${p._id}`, kind: 'banquet-receipt', direction: 'in', amountMinor: p.amountPaise, department: 'Sales', method: p.method, reference: p.reference,
      label: `Banquet ${b.reference}`, occurredAt: p.receivedAt, businessDate: istDate(p.receivedAt), actor: p.receivedBy, actorName: p.receivedByName, sourceModel: 'BanquetBooking', sourceId: b._id, link: {} })));
  },
  async refund(docs, s) {
    return docs.filter((r) => r.status === 'Executed' && r.execution?.at).map((r) => base(s, { sourceRef: `rf:${r._id}`, kind: 'refund', direction: 'out', amountMinor: r.amountMinor, department: r.original?.department,
      method: r.execution.method || r.original?.method, reference: r.execution.reference, label: `${r.refundNumber} refund of ${r.original?.label || r.sourceRef}`, occurredAt: r.execution.at, businessDate: istDate(r.execution.at), actor: r.execution.by, actorName: r.execution.byName,
      sourceModel: 'Refund', sourceId: r._id, link: { refundOf: r.sourceRef } }));
  },
  async expense(docs, s) {
    return docs.filter((e) => e.status === 'Paid' && e.payment?.at).map((e) => base(s, { sourceRef: `ex:${e._id}`, kind: 'expense', direction: 'out', amountMinor: e.amountMinor, department: e.department, method: e.payment.method || e.paymentMethod,
      reference: e.payment.reference || e.reference, label: `${e.expenseNumber} ${e.category || 'Expense'}: ${String(e.description).slice(0, 60)}`, occurredAt: e.payment.at, businessDate: istDate(e.payment.at), actor: e.payment.by, actorName: e.payment.byName,
      sourceModel: 'Expense', sourceId: e._id, link: {} }));
  },
};
const SOURCES = { 'guest-payment': Payment, 'restaurant-payment': RestaurantPayment, 'vendor-payment': VendorPayment, refund: Refund, expense: Expense, 'banquet-payment': BanquetBooking };

async function syncOne(key, s, { deep = false } = {}) {
  const Model = SOURCES[key]; const st = await FinanceSync.findById(key).lean();
  const wm = deep || !st?.watermark ? null : new Date(st.watermark.getTime() - OVERLAP_MS);
  let added = 0; let maxSeen = st?.watermark || null; let lastId = null;
  for (;;) {                                                       // page by _id (stable), filtered by the updatedAt watermark; idempotent upserts make overlap harmless
    const f = {}; if (wm) f.updatedAt = { $gte: wm }; if (lastId) f._id = { $gt: lastId };
    const docs = await Model.find(f).sort({ _id: 1 }).limit(BATCH).lean(); if (!docs.length) break;
    added += await bulk(await builders[key](docs, s));
    docs.forEach((d) => { const u = d.updatedAt || d.createdAt; if (u && (!maxSeen || u > maxSeen)) maxSeen = u; });
    lastId = docs[docs.length - 1]._id; if (docs.length < BATCH) break;
  }
  await FinanceSync.updateOne({ _id: key }, { $set: { watermark: maxSeen, lastRunAt: new Date(), lastCount: added } }, { upsert: true });
  return added;
}

/** Bring the read model up to date (incremental, cheap). Concurrent callers share one run. Reads always sync first so they can never miss a just-recorded payment. */
async function sync({ force = false, deep = false } = {}) {
  if (running) return running;
  running = (async () => { try { const s = await financeSettings(); const out = {}; for (const k of Object.keys(SOURCES)) out[k] = await syncOne(k, s, { deep }); lastRun = Date.now(); return out; } finally { running = null; } })();
  return running;
}
const ensureFresh = () => sync({});
/** Recovery: re-read every source. `purge` empties the read model first (safe: it holds no information that is not in the sources). */
async function rebuild({ purge = false } = {}) {
  if (running) await running;
  if (purge) await FinanceTxn.deleteMany({});
  await FinanceSync.deleteMany({});
  const r = await sync({ force: true, deep: true }); const total = await FinanceTxn.countDocuments();
  return { rebuilt: r, total, purged: !!purge };
}
/** Re-apply the method classification to the read model (after Finance settings change). */
async function reclassify() {
  const s = await financeSettings(); const methods = await FinanceTxn.distinct('method'); let changed = 0;
  for (const m of methods) { const r = await FinanceTxn.updateMany({ method: m, methodClass: { $ne: classify(m, s) } }, { $set: { methodClass: classify(m, s) } }); changed += r.modifiedCount; }
  return changed;
}
/** Project one source document immediately (used right after a refund execution / expense payment so reports are instantly right). */
async function projectDoc(key, doc) { const s = await financeSettings(); return bulk(await builders[key]([doc.toObject ? doc.toObject() : doc], s)); }

module.exports = { sync, ensureFresh, rebuild, reclassify, projectDoc, SOURCES };
