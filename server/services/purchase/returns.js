/**
 * Module 9.3 (part 3) - purchase returns ("rejected goods -> purchase return").
 *  - Accepted stock sent back:   a Phase 4 Stock Out through the stock engine (from the department/lot it was received into).
 *  - Rejected goods sent back:   recorded only. They never entered inventory, so NO stock movement is created.
 * The original receipt is never edited or deleted. Eligibility is an atomic guard on the receipt (returnable quantities per line, written
 * together with this return's marker), so returns can never exceed what was received - after earlier returns - even under double-clicks,
 * retries or concurrent requests. Same recovery model as receipts: Posting -> Posted, "Stock-out Failed" is retried / voided safely.
 */
const { z } = require('zod');
const { PurchaseReturn, GoodsReceipt, PurchaseOrder, StockBalance, StockMovement, Counter, Attachment } = require('../../models');
const stock = require('../inventory/stock');
const { audit } = require('../audit');
const { parse, escapeRegex } = require('../../utils/wrap');
const { ApiError, bad, notFound, conflict } = require('../../utils/ApiError');
const { todayStr } = require('../../utils/dates');
const C = require('./core');

const lineIn = z.object({ grnLine: z.string().regex(/^[a-f0-9]{24}$/i), source: z.enum(['accepted', 'rejected']), quantity: z.coerce.number({ invalid_type_error: 'Enter a quantity' }), reason: z.string().trim().max(300).optional().or(z.literal('').transform(() => undefined)) });
const bodyIn = z.object({ grnId: z.string().regex(/^[a-f0-9]{24}$/i), returnDate: z.string().optional().or(z.literal('').transform(() => undefined)), reason: z.string().trim().min(3, 'Enter the reason for the return').max(300),
  notes: z.string().trim().max(1000).optional().or(z.literal('').transform(() => undefined)), lines: z.array(lineIn).min(1, 'Add at least one line').max(100) });
const stockKey = (r) => `prt:${r._id}:stock-out`;
const fieldOf = (src) => (src === 'Accepted stock' ? 'returnableAcceptedQ' : 'returnableRejectedQ');

async function applyGuard(ret) {
  if (ret.guardApplied) return;
  const inc = {}; const af = []; const guards = [];
  ret.lines.forEach((l, i) => { const f = fieldOf(l.source); inc[`lines.$[r${i}].${f}`] = -l.qtyQ; af.push({ [`r${i}._id`]: l.grnLine }); guards.push({ lines: { $elemMatch: { _id: l.grnLine, [f]: { $gte: l.qtyQ } } } }); });
  const r = await GoodsReceipt.updateOne({ _id: ret.grn, status: 'Posted', appliedReturns: { $ne: ret._id }, $and: guards }, { $inc: inc, $push: { appliedReturns: ret._id } }, { arrayFilters: af });
  if (!r.modifiedCount && !(await GoodsReceipt.exists({ _id: ret.grn, appliedReturns: ret._id }))) {
    const why = 'That quantity is no longer returnable (it was returned already, or the receipt changed).';
    await PurchaseReturn.updateOne({ _id: ret._id, status: { $ne: 'Posted' } }, { $set: { status: 'Voided', voidReason: why } });
    throw conflict(why);
  }
  await PurchaseReturn.updateOne({ _id: ret._id }, { $set: { guardApplied: true } }); ret.guardApplied = true;
}
async function applyToPo(ret, sign = 1) {                  // accepted goods returned -> the order's returnedQ (information for reconciliation / reports), exactly once
  const acc = ret.lines.filter((l) => l.source === 'Accepted stock' && l.poLine); if (!acc.length || !ret.po) return;
  const inc = {}; const af = [];
  acc.forEach((l, i) => { inc[`lines.$[p${i}].returnedQ`] = sign * l.qtyQ; af.push({ [`p${i}._id`]: l.poLine }); });
  await PurchaseOrder.updateOne(sign > 0 ? { _id: ret.po, appliedReturns: { $ne: ret._id } } : { _id: ret.po, appliedReturns: ret._id }, { $inc: inc, ...(sign > 0 ? { $push: { appliedReturns: ret._id } } : { $pull: { appliedReturns: ret._id } }) }, { arrayFilters: af });
}
async function postStockOut(req, ret) {
  const lines = []; 
  for (const l of ret.lines.filter((x) => x.source === 'Accepted stock' && x.item)) {
    const lotKey = stock.lotKeyFor({ lotNo: l.lotNo, expiryDate: l.expiryDate });
    const lot = lotKey !== 'DEFAULT' ? await StockBalance.findOne({ item: l.item, department: l.stockDepartment, lotKey }).select('_id').lean() : null;
    lines.push({ item: l.item, quantity: l.quantity, unit: l.unit, fromDepartment: l.stockDepartment, ...(lot ? { lotId: lot._id } : {}) });
  }
  if (!lines.length) return null;
  const { movement } = await stock.postMovement(req, { type: 'Stock Out', lines, idempotencyKey: stockKey(ret), rawKey: true, source: 'purchase-return', trusted: true, reason: `Purchase return ${ret.returnNumber}: ${ret.reason}`,
    reference: { model: 'PurchaseReturn', id: ret._id, label: ret.returnNumber }, notes: `${ret.grnNumber} · ${ret.poNumber}` });
  return movement;
}
async function run(req, ret) {
  if (ret.status === 'Voided') throw conflict(`${ret.returnNumber} was voided${ret.voidReason ? `: ${ret.voidReason}` : ''}`);
  await applyGuard(ret); await applyToPo(ret);
  let movement = null;
  try { movement = ret.stockMovement ? await StockMovement.findById(ret.stockMovement) : await postStockOut(req, ret); }
  catch (e) {
    await PurchaseReturn.updateOne({ _id: ret._id, status: { $ne: 'Posted' } }, { $set: { status: 'Stock-out Failed', stockError: String(e.message).slice(0, 300) } });
    if (e instanceof ApiError) throw new ApiError(e.status, `${ret.returnNumber} was saved but the stock-out did not complete: ${e.message} The stock has not been touched; fix the cause and use Retry, or void the return.`, { returnId: String(ret._id) });
    throw e;
  }
  const won = await PurchaseReturn.findOneAndUpdate({ _id: ret._id, status: { $ne: 'Posted' } }, { $set: { status: 'Posted', postedAt: new Date(), ...(movement ? { stockMovement: movement._id, stockMovementNumber: movement.movementNumber } : {}) }, $unset: { stockError: 1 } }, { new: true });
  if (won) await audit(req, { action: 'create', module: 'Purchase', entity: 'PurchaseReturn', entityId: won._id, entityLabel: `${won.returnNumber} → ${won.vendorSnapshot?.name} (${won.grnNumber})`, newValue: { reason: won.reason, stockMovement: won.stockMovementNumber, totalValueMinor: won.totalValueMinor, lines: won.lines.map((l) => ({ item: l.description, quantity: l.quantity, unit: l.unit, source: l.source })) } });
  return won || (await PurchaseReturn.findById(ret._id));
}

async function create(req, b, key) {
  const k = C.scopedKey(req, key);
  const ex = await PurchaseReturn.findOne({ idempotencyKey: k }); if (ex) return { ret: await run(req, ex), replayed: true };
  const d = parse(bodyIn, b || {});
  const grn = await GoodsReceipt.findById(d.grnId); if (!grn) throw notFound('Goods receipt not found');
  if (grn.status !== 'Posted') throw conflict(`Returns are made against a completed receipt (this one is ${grn.status.toLowerCase()})`);
  const returnDate = d.returnDate ? C.hotelDate(d.returnDate, 'Return date') : C.hotelDate(todayStr());
  if (returnDate > C.hotelDate(todayStr())) throw bad('The return date cannot be in the future');
  if (returnDate < grn.receiptDate) throw bad('The return date cannot be before the receipt date');
  const seen = new Set();
  const lines = d.lines.map((l, i) => {
    const n = i + 1; const gl = grn.lines.id(l.grnLine); if (!gl) throw bad(`Line ${n}: that item is not on this receipt`);
    const source = l.source === 'accepted' ? 'Accepted stock' : 'Rejected goods'; const dupe = `${l.grnLine}|${source}`; if (seen.has(dupe)) throw bad(`Line ${n}: ${gl.description} (${source.toLowerCase()}) is listed twice`); seen.add(dupe);
    const quantity = C.cleanQty(l.quantity, `Line ${n} quantity`); const qtyQ = C.qFromEntered(quantity, gl.baseFactor);
    const avail = source === 'Accepted stock' ? gl.returnableAcceptedQ : gl.returnableRejectedQ;
    if (qtyQ > avail) throw conflict(`Line ${n}: only ${C.enteredQty(avail, gl.baseFactor)} ${gl.unit} of ${gl.description} (${source.toLowerCase()}) can still be returned for ${grn.grnNumber}`);
    return { grnLine: gl._id, poLine: gl.poLine, item: gl.item, sku: gl.sku, description: gl.description, source, quantity, unit: gl.unit, baseFactor: gl.baseFactor, qtyQ, unitPriceMinor: gl.unitPriceMinor, valueMinor: C.lineSubtotal(quantity, gl.unitPriceMinor),
      lotNo: gl.lotNo, expiryDate: gl.expiryDate, stockDepartment: gl.stockDepartment, reason: l.reason || d.reason };
  });
  const ret = new PurchaseReturn({ vendor: grn.vendor, vendorSnapshot: grn.vendorSnapshot, po: grn.po, poNumber: grn.poNumber, grn: grn._id, grnNumber: grn.grnNumber, returnDate, reason: d.reason, notes: d.notes, lines,
    totalValueMinor: lines.reduce((s, l) => s + l.valueMinor, 0), status: 'Posting', createdBy: req.user._id, createdByName: req.user.name, idempotencyKey: k, history: [C.stamp(req, 'Return recorded')] });
  ret.returnNumber = await Counter.next('PRT', 4);
  try { await ret.save(); } catch (e) { if (C.isDup(e)) { const again = await PurchaseReturn.findOne({ idempotencyKey: k }); if (again) return { ret: await run(req, again), replayed: true }; } throw e; }
  return { ret: await run(req, ret), replayed: false };
}
async function retry(req, id) { const r = await PurchaseReturn.findById(id); if (!r) throw notFound('Purchase return not found'); if (r.status === 'Posted') return { ret: r, replayed: true }; return { ret: await run(req, r), replayed: true }; }
async function voidReturn(req, id, reason) {
  if (String(reason || '').trim().length < 3) throw bad('Enter a reason');
  const ret = await PurchaseReturn.findById(id); if (!ret) throw notFound('Purchase return not found');
  if (ret.status === 'Voided') return ret;
  const mv = await StockMovement.findOne({ idempotencyKey: stockKey(ret) }).select('status');
  if (ret.status === 'Posted' || ret.stockMovement || mv?.status === 'Posted') throw conflict('Stock already left for this return. A posted return is never rewritten.');
  if (ret.guardApplied) {
    const inc = {}; const af = [];
    ret.lines.forEach((l, i) => { inc[`lines.$[r${i}].${fieldOf(l.source)}`] = l.qtyQ; af.push({ [`r${i}._id`]: l.grnLine }); });
    await GoodsReceipt.updateOne({ _id: ret.grn, appliedReturns: ret._id }, { $inc: inc, $pull: { appliedReturns: ret._id } }, { arrayFilters: af });
    await applyToPo(ret, -1);
  }
  ret.status = 'Voided'; ret.voidReason = String(reason).trim(); ret.guardApplied = false; ret.history.push(C.stamp(req, 'Voided', reason)); await ret.save();
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseReturn', entityId: ret._id, entityLabel: `${ret.returnNumber} voided`, note: reason });
  return ret;
}
async function resumeStuck(olderThanMs = 60 * 1000) {
  const stuck = await PurchaseReturn.find({ status: 'Posting', updatedAt: { $lt: new Date(Date.now() - olderThanMs) } }); let n = 0;
  for (const r of stuck) { try { await run({ user: null }, r); n += 1; } catch (e) { console.error(`resume ${r.returnNumber} failed: ${e.message}`); } }
  return n;
}
async function list(req, q = {}) {
  C.needAll(req); const f = {}; if (q.vendor) f.vendor = q.vendor; if (q.po) f.po = q.po; if (q.grn) f.grn = q.grn; if (q.item) f['lines.item'] = q.item; if (q.status) f.status = q.status;
  if (q.from || q.to) f.returnDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ returnNumber: r }, { poNumber: r }, { grnNumber: r }, { 'vendorSnapshot.name': r }]; }
  return C.expand(await PurchaseReturn.find(f).select('-history').sort({ returnDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean());
}
async function get(req, id) { C.needAll(req); const r = await PurchaseReturn.findById(id).lean(); if (!r) throw notFound('Purchase return not found'); return C.expand({ ...r, attachments: await Attachment.find({ entityType: 'PurchaseReturn', entityId: r._id }).lean() }); }

module.exports = { create, retry, voidReturn, resumeStuck, list, get, run };
