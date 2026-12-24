/**
 * Module 9.3 (part 2) - goods receipt -> stock-in, and rejected goods.
 *
 * There is NO second inventory system. Accepted quantities enter stock only through the Phase 4 engine (stock.postMovement, type Stock In);
 * this file never touches StockBalance / StockLedger. Exactly-once behaviour (no MongoDB transactions needed):
 *   1. The receipt row is inserted first (unique idempotency key) in status Posting with a full snapshot of what was received.
 *   2. The purchase-order quantities are changed by ONE conditional atomic update on the order document: it only matches if every line still
 *      has enough outstanding quantity (no over-receipt, no duplicate receipt of the same quantity) and this receipt's marker is not yet in
 *      `appliedReceipts`; it writes the new quantities and the marker together. A retry matches nothing and is recognised as "already applied".
 *   3. The Stock In movement uses the stable key `grn:<receiptId>:stock-in`; the engine replays instead of doubling it.
 *   4. The receipt flips to Posted exactly once (the winner audits). A failure in step 3 leaves the receipt "Stock-in Failed" with the PO
 *      already reserved - Retry (or re-sending the same request, or the start-up / 2-minute sweeper) resumes without duplicating anything.
 * Only ACCEPTED quantity enters stock. Rejected quantity is recorded (reason, who, when) and never touches inventory.
 * Over-receipt is NOT supported: a receipt cannot exceed the order's outstanding quantity. If the vendor sent more, amend the order first
 * (a controlled, audited change that is itself capped by what was approved).
 */
const { z } = require('zod');
const { GoodsReceipt, PurchaseOrder, StockMovement, Counter, Attachment } = require('../../models');
const stock = require('../inventory/stock');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { inventorySettings } = require('../settings');
const { parse, escapeRegex } = require('../../utils/wrap');
const { ApiError, bad, notFound, conflict } = require('../../utils/ApiError');
const { todayStr } = require('../../utils/dates');
const orders = require('./orders');
const C = require('./core');

const blank = (t) => t.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const num = z.union([z.string(), z.number()]).optional().nullable();
const lineIn = z.object({ poLine: z.string().regex(/^[a-f0-9]{24}$/i), receivedQuantity: num, acceptedQuantity: num, rejectedQuantity: num, unitPrice: num,
  lotNo: blank(z.string().trim().max(40)), expiryDate: blank(z.string()), rejectionReason: blank(z.string().trim().max(300)), rejectionNotes: blank(z.string().trim().max(500)), toDepartment: blank(z.string()) });
const bodyIn = z.object({ poId: z.string().regex(/^[a-f0-9]{24}$/i), receiptDate: blank(z.string()), deliveryNote: blank(z.string().trim().max(60)), notes: blank(z.string().trim().max(1000)), lines: z.array(lineIn).min(1, 'Add at least one line').max(100) });
const OPEN = ['Issued', 'Partially Received'];
const has = (v) => v !== undefined && v !== null && v !== '';
const stockKey = (g) => `grn:${g._id}:stock-in`;

/* ------------------------------------------------------------------ validation / snapshot */
async function buildLines(po, d, inv) {
  const items = await C.loadItems(po.lines.map((l) => l.item)); const seen = new Set(); const today = C.hotelDate(todayStr());
  const out = d.lines.map((l, i) => {
    const n = i + 1; const pl = po.lines.id(l.poLine); if (!pl) throw bad(`Line ${n}: that item is not on this purchase order`);
    if (seen.has(l.poLine)) throw bad(`Line ${n}: ${pl.description} is listed twice - enter the total received for it once`); seen.add(l.poLine);
    const rcv = has(l.receivedQuantity) ? C.cleanQty(l.receivedQuantity, `Line ${n} received quantity`) : null;
    const rej = has(l.rejectedQuantity) ? Number(l.rejectedQuantity) : null; const acc = has(l.acceptedQuantity) ? Number(l.acceptedQuantity) : null;
    for (const [v, lab] of [[rej, 'rejected'], [acc, 'accepted']]) if (v != null && (!Number.isFinite(v) || v < 0)) throw bad(`Line ${n}: ${lab} quantity must be zero or more`);
    let received, accepted, rejected;
    if (rcv != null) { received = rcv; if (rej != null) { rejected = rej; accepted = acc != null ? acc : received - rej; } else if (acc != null) { accepted = acc; rejected = received - acc; } else { accepted = received; rejected = 0; } }
    else { if (acc == null && rej == null) throw bad(`Line ${n}: enter the quantity received`); accepted = acc ?? 0; rejected = rej ?? 0; received = accepted + rejected; }
    const mic = (x) => Math.round(x * 1e6);
    if (mic(accepted) < 0 || mic(rejected) < 0) throw bad(`Line ${n}: accepted and rejected quantities cannot be negative`);
    if (mic(accepted) + mic(rejected) !== mic(received)) throw bad(`Line ${n}: accepted (${accepted}) + rejected (${rejected}) must equal the quantity received (${received})`);
    if (mic(received) <= 0) throw bad(`Line ${n}: nothing was received`);
    const acceptedQ = C.qFromEntered(accepted, pl.baseFactor), rejectedQ = C.qFromEntered(rejected, pl.baseFactor), receivedQ = acceptedQ + rejectedQ;
    if (receivedQ > pl.outstandingQ) throw conflict(`Line ${n}: only ${C.enteredQty(pl.outstandingQ, pl.baseFactor)} ${pl.unit} of ${pl.description} is still outstanding on ${po.poNumber}; ${received} ${pl.unit} would be an over-receipt. Over-receipt is not allowed - amend the order first.`);
    const item = pl.item ? items.get(String(pl.item)) : null;
    let expiryDate, lotNo;
    if (item && acceptedQ > 0) {
      if (!item.active) throw bad(`Line ${n}: ${item.name} is inactive`);
      if (l.expiryDate) { expiryDate = C.hotelDate(l.expiryDate, `Line ${n} expiry date`); if (expiryDate < today) throw bad(`Line ${n}: ${item.name} is already past its expiry date`); }
      else if (item.trackExpiry) throw bad(`Line ${n}: ${item.name} is expiry-tracked - enter its expiry date`);
      if (l.lotNo) { lotNo = String(l.lotNo).trim(); if (!/^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/.test(lotNo)) throw bad(`Line ${n}: batch number may only contain letters, numbers and . _ / # -`); }
    }
    if (rejectedQ > 0 && String(l.rejectionReason || '').trim().length < 3) throw bad(`Line ${n}: enter the reason the goods were rejected`);
    const unitPriceMinor = has(l.unitPrice) ? C.toMinorStrict(l.unitPrice, `Line ${n} actual price`) : pl.unitPriceMinor;
    const dep = item ? (l.toDepartment || po.deliverTo) : undefined; if (dep && !inv.stockDepartments.includes(dep)) throw bad(`Line ${n}: "${dep}" is not a stock department`);
    return { poLine: pl._id, item: pl.item, sku: pl.sku, description: pl.description, unit: pl.unit, baseFactor: pl.baseFactor, orderedQuantity: pl.quantity, previouslyReceivedQuantity: C.enteredQty(pl.acceptedQ, pl.baseFactor), remainingBefore: C.enteredQty(pl.outstandingQ, pl.baseFactor),
      receivedQuantity: C.U.round6(received), acceptedQuantity: C.U.round6(accepted), rejectedQuantity: C.U.round6(rejected), receivedQ, acceptedQ, rejectedQ, unitPriceMinor, poUnitPriceMinor: pl.unitPriceMinor, priceVaries: unitPriceMinor !== pl.unitPriceMinor,
      lotNo, expiryDate, stockDepartment: dep, rejectionReason: rejectedQ > 0 ? String(l.rejectionReason).trim() : undefined, rejectionNotes: l.rejectionNotes, returnableAcceptedQ: acceptedQ, returnableRejectedQ: rejectedQ };
  });
  return out;
}

/* ------------------------------------------------------------------ pipeline */
async function applyToPo(grn) {
  if (grn.poApplied) return;
  const inc = {}; const af = []; const guards = [];
  grn.lines.forEach((l, i) => { inc[`lines.$[g${i}].acceptedQ`] = l.acceptedQ; inc[`lines.$[g${i}].rejectedQ`] = l.rejectedQ; inc[`lines.$[g${i}].outstandingQ`] = -l.acceptedQ; af.push({ [`g${i}._id`]: l.poLine });
    guards.push({ lines: { $elemMatch: { _id: l.poLine, outstandingQ: { $gte: l.receivedQ } } } }); });
  const r = await PurchaseOrder.updateOne({ _id: grn.po, status: { $in: OPEN }, appliedReceipts: { $ne: grn._id }, $and: guards }, { $inc: inc, $push: { appliedReceipts: grn._id } }, { arrayFilters: af });
  if (!r.modifiedCount && !(await PurchaseOrder.exists({ _id: grn.po, appliedReceipts: grn._id }))) {
    const why = 'The order has no longer enough outstanding quantity (another receipt was recorded first, or the order was closed / cancelled).';
    await GoodsReceipt.updateOne({ _id: grn._id, status: { $ne: 'Posted' } }, { $set: { status: 'Voided', voidReason: why } });
    throw conflict(why);
  }
  await GoodsReceipt.updateOne({ _id: grn._id }, { $set: { poApplied: true } }); grn.poApplied = true;
}
async function postStock(req, grn) {
  const lines = grn.lines.filter((l) => l.item && l.acceptedQ > 0).map((l) => ({ item: l.item, quantity: l.acceptedQuantity, unit: l.unit, toDepartment: l.stockDepartment, unitPrice: C.rupees(l.unitPriceMinor), expiryDate: l.expiryDate ? new Date(l.expiryDate).toISOString().slice(0, 10) : undefined, lotNo: l.lotNo, supplier: grn.vendorSnapshot?.name }));
  if (!lines.length) return null;
  const { movement } = await stock.postMovement(req, { type: 'Stock In', lines, idempotencyKey: stockKey(grn), rawKey: true, source: 'purchase', trusted: true,
    reference: { model: 'GoodsReceipt', id: grn._id, label: grn.grnNumber }, notes: `${grn.poNumber} · ${grn.grnNumber}${grn.deliveryNote ? ` · challan ${grn.deliveryNote}` : ''}` });
  return movement;
}
/** Idempotent: safe to call again after any interruption. */
async function run(req, grn) {
  if (grn.status === 'Voided') throw conflict(`${grn.grnNumber} was voided${grn.voidReason ? `: ${grn.voidReason}` : ''}`);
  await applyToPo(grn);
  let movement = null;
  try { movement = grn.stockMovement ? await StockMovement.findById(grn.stockMovement) : await postStock(req, grn); }
  catch (e) {
    await GoodsReceipt.updateOne({ _id: grn._id, status: { $ne: 'Posted' } }, { $set: { status: 'Stock-in Failed', stockError: String(e.message).slice(0, 300) } });
    await notify({ type: 'purchase_stockin_failed', title: 'Goods receipt needs attention', message: `${grn.grnNumber}: stock-in failed (${e.message}). Retry it from Goods receipts.`, link: `/purchase/receipts/${grn._id}`, severity: 'urgent', permission: 'purchase.receive' });
    if (e instanceof ApiError) throw new ApiError(e.status, `${grn.grnNumber} was saved but stock-in did not complete: ${e.message} Use Retry on the receipt - nothing is duplicated.`, { receiptId: String(grn._id) });
    throw e;
  }
  const won = await GoodsReceipt.findOneAndUpdate({ _id: grn._id, status: { $ne: 'Posted' } }, { $set: { status: 'Posted', postedAt: new Date(), ...(movement ? { stockMovement: movement._id, stockMovementNumber: movement.movementNumber } : {}) }, $unset: { stockError: 1 } }, { new: true });
  await orders.syncStatus(grn.po);
  if (won) {
    await audit(req, { action: 'create', module: 'Purchase', entity: 'GoodsReceipt', entityId: won._id, entityLabel: `${won.grnNumber} ← ${won.poNumber}`, newValue: { vendor: won.vendorSnapshot?.name, stockMovement: won.stockMovementNumber, lines: won.lines.map((l) => ({ item: l.description, ordered: l.orderedQuantity, received: l.receivedQuantity, accepted: l.acceptedQuantity, rejected: l.rejectedQuantity, unit: l.unit, priceMinor: l.unitPriceMinor, reason: l.rejectionReason })) } });
    if (won.hasRejections) await notify({ type: 'purchase_rejected_goods', title: 'Goods rejected on receipt', message: `${won.grnNumber} (${won.poNumber}, ${won.vendorSnapshot?.name}) has rejected goods awaiting a purchase return or replacement`, link: `/purchase/rejected`, severity: 'warning', permission: 'purchase.return' });
  }
  return won || (await GoodsReceipt.findById(grn._id));
}

async function create(req, b, key) {
  const k = C.scopedKey(req, key);
  const ex = await GoodsReceipt.findOne({ idempotencyKey: k }); if (ex) return { grn: await run(req, ex), replayed: true };
  const d = parse(bodyIn, b || {});
  const po = await PurchaseOrder.findById(d.poId); if (!po) throw notFound('Purchase order not found');
  if (!OPEN.includes(po.status)) throw conflict(po.status === 'Fully Received' ? 'Everything on this order has already been received.' : `Goods cannot be received against a ${po.status.toLowerCase()} order`);
  const receiptDate = d.receiptDate ? C.hotelDate(d.receiptDate, 'Receipt date') : C.hotelDate(todayStr());
  if (receiptDate > C.hotelDate(todayStr())) throw bad('The receipt date cannot be in the future');
  if (d.deliveryNote && await GoodsReceipt.exists({ po: po._id, status: { $ne: 'Voided' }, deliveryNote: new RegExp(`^${escapeRegex(d.deliveryNote)}$`, 'i') })) throw conflict(`Delivery note ${d.deliveryNote} was already recorded for ${po.poNumber}. If this is a different delivery, use another reference.`);
  const lines = await buildLines(po, d, await inventorySettings());
  const hasRej = lines.some((l) => l.rejectedQ > 0);
  const grn = new GoodsReceipt({ po: po._id, poNumber: po.poNumber, vendor: po.vendor, vendorSnapshot: po.vendorSnapshot, receiptDate, deliveryNote: d.deliveryNote, receivedBy: req.user._id, receivedByName: req.user.name,
    ...(hasRej ? { rejectedBy: req.user._id, rejectedByName: req.user.name, rejectedAt: new Date() } : {}), lines, notes: d.notes, status: 'Posting', idempotencyKey: k, hasRejections: hasRej, history: [C.stamp(req, 'Receipt recorded')] });
  grn.grnNumber = await Counter.next('GRN', 4);
  try { await grn.save(); } catch (e) { if (C.isDup(e)) { const again = await GoodsReceipt.findOne({ idempotencyKey: k }); if (again) return { grn: await run(req, again), replayed: true }; } throw e; }
  return { grn: await run(req, grn), replayed: false };
}
async function retry(req, id) {
  const grn = await GoodsReceipt.findById(id); if (!grn) throw notFound('Goods receipt not found');
  if (grn.status === 'Posted') return { grn, replayed: true };
  return { grn: await run(req, grn), replayed: true };
}
/** Cancel a receipt whose stock-in never happened (e.g. it keeps failing): the order quantities are given back. Never possible once stock was added. */
async function voidReceipt(req, id, reason) {
  if (String(reason || '').trim().length < 3) throw bad('Enter a reason');
  const grn = await GoodsReceipt.findById(id); if (!grn) throw notFound('Goods receipt not found');
  if (grn.status === 'Voided') return grn;
  const mv = await StockMovement.findOne({ idempotencyKey: stockKey(grn) }).select('status');
  if (grn.status === 'Posted' || grn.stockMovement || mv?.status === 'Posted') throw conflict('Stock was already added for this receipt. Use a purchase return to send goods back - receipts are never rewritten.');
  if (grn.appliedReturns?.length) throw conflict('Returns exist for this receipt');
  if (grn.poApplied) {
    const inc = {}; const af = [];
    grn.lines.forEach((l, i) => { inc[`lines.$[g${i}].acceptedQ`] = -l.acceptedQ; inc[`lines.$[g${i}].rejectedQ`] = -l.rejectedQ; inc[`lines.$[g${i}].outstandingQ`] = l.acceptedQ; af.push({ [`g${i}._id`]: l.poLine }); });
    await PurchaseOrder.updateOne({ _id: grn.po, appliedReceipts: grn._id }, { $inc: inc, $pull: { appliedReceipts: grn._id } }, { arrayFilters: af });
  }
  grn.status = 'Voided'; grn.voidReason = String(reason).trim(); grn.poApplied = false; grn.history.push(C.stamp(req, 'Voided', reason)); await grn.save();
  await orders.syncStatus(grn.po);
  await audit(req, { action: 'status', module: 'Purchase', entity: 'GoodsReceipt', entityId: grn._id, entityLabel: `${grn.grnNumber} voided`, note: reason });
  return grn;
}
/** start-up / interval sweep: finish receipts that were interrupted mid-way */
async function resumeStuck(olderThanMs = 60 * 1000) {
  const stuck = await GoodsReceipt.find({ status: 'Posting', updatedAt: { $lt: new Date(Date.now() - olderThanMs) } }); let n = 0;
  for (const g of stuck) { try { await run({ user: null }, g); n += 1; } catch (e) { console.error(`resume ${g.grnNumber} failed: ${e.message}`); } }
  return n;
}

/* ------------------------------------------------------------------ queries */
async function list(req, q = {}) {
  C.needAll(req); const f = {};
  if (q.vendor) f.vendor = q.vendor; if (q.po) f.po = q.po; if (q.item) f['lines.item'] = q.item; if (q.status) f.status = q.status; if (q.rejected === 'true') f.hasRejections = true;
  if (q.from || q.to) f.receiptDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ grnNumber: r }, { poNumber: r }, { 'vendorSnapshot.name': r }, { deliveryNote: r }]; }
  return C.expand(await GoodsReceipt.find(f).select('-history -appliedReturns').sort({ receiptDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean());
}
async function get(req, id) {
  C.needAll(req); const g = await GoodsReceipt.findById(id).lean(); if (!g) throw notFound('Goods receipt not found');
  const files = await Attachment.find({ entityType: 'GoodsReceipt', entityId: g._id }).lean();
  const lines = g.lines.map((l) => ({ ...l, returnableAcceptedQuantity: C.enteredQty(l.returnableAcceptedQ, l.baseFactor), returnableRejectedQuantity: C.enteredQty(l.returnableRejectedQ, l.baseFactor) }));
  return C.expand({ ...g, lines, attachments: files });
}
/** Register of rejected goods (one row per rejected receipt line) with how much was returned already. */
async function rejected(req, q = {}) {
  C.needAll(req); const f = { hasRejections: true, status: { $ne: 'Voided' } }; if (q.vendor) f.vendor = q.vendor;
  if (q.from || q.to) f.receiptDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  const grns = await GoodsReceipt.find(f).sort({ receiptDate: -1 }).limit(500).lean(); const rows = [];
  for (const g of grns) for (const l of g.lines) if (l.rejectedQ > 0) {
    const toReturn = C.enteredQty(l.returnableRejectedQ, l.baseFactor);
    rows.push({ grn: g._id, grnNumber: g.grnNumber, grnLine: l._id, po: g.po, poNumber: g.poNumber, vendor: g.vendor, vendorName: g.vendorSnapshot?.name, date: g.receiptDate, description: l.description, unit: l.unit, rejectedQuantity: l.rejectedQuantity, returnedQuantity: C.U.round6(l.rejectedQuantity - toReturn), awaitingReturnQuantity: toReturn,
      reason: l.rejectionReason, notes: l.rejectionNotes, rejectedByName: g.rejectedByName, rejectedAt: g.rejectedAt, status: toReturn > 0 ? 'Awaiting return' : 'Returned', grnStatus: g.status });
  }
  return rows.filter((r) => !q.status || r.status === q.status);
}

module.exports = { create, retry, voidReceipt, resumeStuck, list, get, rejected, run };
