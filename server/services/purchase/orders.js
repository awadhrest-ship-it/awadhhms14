/**
 * Module 9.3 (part 1) - purchase orders.
 *
 * Orders are created only from an APPROVED purchase request (there is no way around the approval): quantities are reserved against the
 * request lines with an atomic, idempotent guard, so a duplicate / concurrent / retried order can never order more than was approved.
 * Prices come from the selected quotation (a snapshot) or, for a "direct" order, are entered by the Purchase Manager and marked as such.
 *
 * Status = Draft -> Issued -> Partially Received -> Fully Received -> Closed | Cancelled. After issue the status is DERIVED from the real
 * receipt quantities (syncStatus): it can never say "Fully Received" while a quantity is outstanding. Closing with something outstanding
 * is an explicit, reasoned short-close. The original terms are snapshotted at issue; later commercial changes are amendments with a
 * reason and a before/after record.
 */
const { z } = require('zod');
const { PurchaseOrder, PurchaseRequest, VendorQuotation, Vendor, GoodsReceipt, PurchaseReturn, VendorInvoice, Attachment, Counter } = require('../../models');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { purchaseSettings, inventorySettings } = require('../settings');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const vendors = require('./vendors');
const C = require('./core');

const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const blank = (t) => t.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const lineIn = z.object({ prLine: oid, quantity: z.coerce.number().optional(), unitPrice: z.union([z.string(), z.number()]).optional().nullable(), taxPercent: z.union([z.string(), z.number()]).optional().nullable(), note: blank(z.string().trim().max(300)) });
const chargesIn = z.array(z.object({ label: z.string().optional(), amount: z.union([z.string(), z.number()]).optional() })).optional();
const createIn = z.object({ requestId: oid, quotationId: blank(oid), vendorId: blank(oid), deliverTo: blank(z.string()), expectedDate: blank(z.string()), terms: blank(z.string().trim().max(1000)), notes: blank(z.string().trim().max(1000)),
  lines: z.array(lineIn).min(1, 'Add at least one line').max(100), charges: chargesIn });
const OPEN = ['Issued', 'Partially Received'];
const REQ_ORDERABLE = ['Approved', 'Partially Ordered', 'Converted'];

/* ------------------------------------------------------------------ request quantity reservation (exactly-once, atomic) */
const resFilter = (po, items, sign) => ({ _id: po.request, ...(sign > 0 ? { orderMarkers: { $ne: po._id }, status: { $in: REQ_ORDERABLE } } : { orderMarkers: po._id }),
  $and: items.map((x) => ({ lines: { $elemMatch: { _id: x.prLine, ...(sign > 0 ? { remainingQ: { $gte: x.q } } : {}) } } })) });
async function reservePr(po) {
  if (po.prReserved || !po.request) return;
  const items = po.lines.map((l) => ({ prLine: l.prLine, q: l.orderedQ }));
  const inc = {}; const af = [];
  items.forEach((x, i) => { inc[`lines.$[l${i}].orderedQ`] = x.q; inc[`lines.$[l${i}].remainingQ`] = -x.q; af.push({ [`l${i}._id`]: x.prLine }); });
  const r = await PurchaseRequest.updateOne(resFilter(po, items, 1), { $inc: inc, $push: { orderMarkers: po._id } }, { arrayFilters: af });
  if (!r.modifiedCount) {
    if (await PurchaseRequest.exists({ _id: po.request, orderMarkers: po._id })) { /* already reserved by an earlier attempt */ }
    else throw conflict('Those quantities are no longer available on the purchase request (they were ordered already, or the request changed).');
  }
  await PurchaseOrder.updateOne({ _id: po._id }, { $set: { prReserved: true } }); po.prReserved = true;
  await syncRequestStatus(po.request);
}
async function releasePr(po) {
  if (!po.request || !po.prReserved) return;
  const items = po.lines.map((l) => ({ prLine: l.prLine, q: l.orderedQ }));
  const inc = {}; const af = [];
  items.forEach((x, i) => { inc[`lines.$[l${i}].orderedQ`] = -x.q; inc[`lines.$[l${i}].remainingQ`] = x.q; af.push({ [`l${i}._id`]: x.prLine }); });
  await PurchaseRequest.updateOne(resFilter(po, items, -1), { $inc: inc, $pull: { orderMarkers: po._id } }, { arrayFilters: af });
  await PurchaseOrder.updateOne({ _id: po._id }, { $set: { prReserved: false } }); po.prReserved = false;
  await syncRequestStatus(po.request);
}
async function syncRequestStatus(requestId) {
  const pr = await PurchaseRequest.findById(requestId).select('status lines'); if (!pr || !['Approved', 'Partially Ordered', 'Converted'].includes(pr.status)) return;
  const ordered = pr.lines.some((l) => l.orderedQ > 0), full = pr.lines.every((l) => l.remainingQ <= 0);
  const status = full ? 'Converted' : ordered ? 'Partially Ordered' : 'Approved';
  if (status !== pr.status) await PurchaseRequest.updateOne({ _id: pr._id, status: pr.status }, { $set: { status } });
}

/* ------------------------------------------------------------------ build */
async function receivingDept(requestDept, wanted) {
  const inv = await inventorySettings(); const st = await purchaseSettings();
  const dep = wanted || st.order.defaultDeliverTo;      // goods are received into the configured receiving store unless the order names another stock department (e.g. Bar)
  if (!inv.stockDepartments.includes(dep)) throw bad(`"${dep}" is not a stock department`);
  return dep;
}
async function create(req, b, key) {
  if (key) { const ex = await PurchaseOrder.findOne({ idempotencyKey: C.scopedKey(req, key) }); if (ex) { await reservePr(ex); return { po: ex, replayed: true }; } }
  const d = parse(createIn, b || {});
  const pr = await PurchaseRequest.findById(d.requestId); if (!pr) throw notFound('Purchase request not found');
  if (!['Approved', 'Partially Ordered'].includes(pr.status)) throw conflict(pr.status === 'Converted' ? 'This request has already been fully ordered' : `A purchase order needs an approved request (this one is ${pr.status.toLowerCase()})`);
  const st = await purchaseSettings();
  let quote = null;
  if (d.quotationId) {
    quote = await VendorQuotation.findOne({ _id: d.quotationId, request: pr._id }); if (!quote) throw notFound('Quotation not found for this request');
    if (quote.status === 'Withdrawn' || quote.requestVersion !== pr.version) throw conflict('That quotation cannot be used (withdrawn, or quoted against an earlier version of the request)');
    if (String(pr.selectedQuotation) !== String(quote._id)) throw conflict('Record the quotation selection first (with its reason), then create the order from the selected quotation.');
  } else {
    if (pr.selectedQuotation) throw conflict('A quotation was selected for this request. Create the order from it.');
    if (st.quotation.requireBeforeOrder) throw conflict('The hotel requires a selected quotation before ordering (Purchase → Settings).');
    if (!d.vendorId) throw bad('Choose the vendor');
  }
  const vendor = vendors.assertUsable(await Vendor.findById(quote ? quote.vendor : d.vendorId));
  const items = await C.loadItems(pr.lines.map((l) => l.item)); const units = await C.U.loadUnits(); const seen = new Set();
  const lines = d.lines.map((l, i) => {
    const n = i + 1; const pl = pr.lines.id(l.prLine); if (!pl) throw bad(`Line ${n}: that item is not on the purchase request`);
    if (seen.has(l.prLine)) throw bad(`Line ${n}: ${pl.description} is listed twice`); seen.add(l.prLine);
    const ql = quote?.lines.find((x) => String(x.prLine) === String(l.prLine)); if (quote && !ql) throw bad(`Line ${n}: ${pl.description} is not on the selected quotation`);
    const item = pl.item ? items.get(String(pl.item)) : null; if (pl.item && (!item || !item.active)) throw bad(`Line ${n}: ${pl.description} is no longer an active inventory item`);
    const unit = String(ql?.unit || pl.unit).toLowerCase(); if (!item && unit !== pl.unit) throw bad(`Line ${n}: a non-catalogue line must keep the requested unit (${pl.unit})`);
    const info = C.qtyInfo(item, l.quantity ?? pl.quantity, unit, units);
    const unitPriceMinor = ql ? ql.unitPriceMinor : C.toMinorStrict(l.unitPrice, `Line ${n} unit price`); const taxPercent = ql ? ql.taxPercent : C.cleanTax(l.taxPercent, `Line ${n}`);
    return { prLine: pl._id, quotationLine: ql?._id, item: item?._id, sku: pl.sku, description: pl.description, quantity: info.quantity, unit, baseFactor: info.baseFactor, unitPriceMinor, taxPercent, note: l.note, ...C.priceLine({ quantity: info.quantity, unitPriceMinor, taxPercent }),
      orderedQ: info.qtyQ, acceptedQ: 0, rejectedQ: 0, outstandingQ: info.qtyQ, returnedQ: 0 };
  });
  // charges: the vendor's quoted charges are carried over when the order is the first to use that quotation; otherwise entered explicitly
  const firstUse = quote && !(await PurchaseOrder.exists({ quotation: quote._id, status: { $ne: 'Cancelled' } }));
  const charges = d.charges ? C.cleanCharges(d.charges) : (firstUse ? quote.charges.map((c) => ({ label: c.label, amountMinor: c.amountMinor })) : []);
  const deliverTo = await receivingDept(pr.department, d.deliverTo);
  const po = new PurchaseOrder({ vendor: vendor._id, vendorSnapshot: C.snapVendor(vendor), request: pr._id, requestNumber: pr.requestNumber, quotation: quote?._id, quotationNumber: quote?.quotationNumber,
    priceSource: quote ? 'Quotation' : 'Direct (no quotation)', department: pr.department, deliverTo, poDate: C.hotelDate(require('../../utils/dates').todayStr()), expectedDate: C.optDate(d.expectedDate, 'Expected delivery date'),
    lines, charges, ...C.documentTotals(lines, charges), terms: d.terms ?? quote?.terms, notes: d.notes, status: 'Draft', createdBy: req.user._id, createdByName: req.user.name, history: [C.stamp(req, 'Created', quote ? `From quotation ${quote.quotationNumber}` : 'Direct order (no quotation)')],
    idempotencyKey: key ? C.scopedKey(req, key) : undefined });
  po.committedMinor = 0; po.poNumber = await Counter.next('PO', 4);
  try { await po.save(); } catch (e) { if (C.isDup(e) && key) { const ex = await PurchaseOrder.findOne({ idempotencyKey: C.scopedKey(req, key) }); if (ex) { await reservePr(ex); return { po: ex, replayed: true }; } } throw e; }
  try { await reservePr(po); } catch (e) { if (e.status === 409) await PurchaseOrder.deleteOne({ _id: po._id, prReserved: false, status: 'Draft' }); throw e; }
  await audit(req, { action: 'create', module: 'Purchase', entity: 'PurchaseOrder', entityId: po._id, entityLabel: `${po.poNumber} ${vendor.name}`, newValue: brief(po) });
  return { po, replayed: false };
}
const brief = (po) => ({ poNumber: po.poNumber, vendor: po.vendorSnapshot?.name, request: po.requestNumber, quotation: po.quotationNumber, priceSource: po.priceSource, department: po.department, deliverTo: po.deliverTo, expectedDate: po.expectedDate, totalMinor: po.totalMinor, chargesTotalMinor: po.chargesTotalMinor, charges: po.charges,
  lines: po.lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPriceMinor: l.unitPriceMinor, taxPercent: l.taxPercent, totalMinor: l.totalMinor })) });

/* ------------------------------------------------------------------ issue */
async function issue(req, id) {
  const po0 = await PurchaseOrder.findById(id); if (!po0) throw notFound('Purchase order not found');
  if (po0.status !== 'Draft') throw conflict(`This order is already ${po0.status.toLowerCase()}`);
  vendors.assertUsable(await Vendor.findById(po0.vendor));
  await reservePr(po0);
  const pr = await PurchaseRequest.findById(po0.request).select('lines status');
  if (!pr || !['Approved', 'Partially Ordered', 'Converted'].includes(pr.status)) throw conflict('The purchase request is no longer approved, so this order cannot be issued.');
  const prPortion = po0.lines.reduce((s, l) => { const pl = pr.lines.id(l.prLine); return s + (pl && pl.qtyQ > 0 ? Math.round((pl.estTotalMinor || 0) * l.orderedQ / pl.qtyQ) : 0); }, 0);
  const budget = await require('./budgets').checkEnforcement(req, { department: po0.department, date: po0.poDate, deltaMinor: po0.totalMinor - prPortion, stage: 'order' });
  if (budget.state === 'block') throw conflict(budget.message, { budget });
  const po = await PurchaseOrder.findOneAndUpdate({ _id: id, status: 'Draft' }, { $set: { status: 'Issued', issuedAt: new Date(), issuedBy: req.user._id, committedMinor: po0.totalMinor, original: brief(po0) }, $push: { history: C.stamp(req, 'Issued') } }, { new: true });
  if (!po) throw conflict('This order was just issued');
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseOrder', entityId: po._id, entityLabel: `${po.poNumber} issued`, newValue: brief(po) });
  await notify({ type: 'purchase_order', title: 'Purchase order issued', message: `${po.poNumber} to ${po.vendorSnapshot?.name} - ${po.deliverTo} will receive the goods`, link: `/purchase/orders/${po._id}`, severity: 'info', permission: 'purchase.receive' });
  return { po, budget };
}

/* ------------------------------------------------------------------ derived status */
async function syncStatus(poId) {
  const po = await PurchaseOrder.findById(poId).select('status lines'); if (!po || !['Issued', 'Partially Received', 'Fully Received'].includes(po.status)) return po;
  const anyReceipt = po.lines.some((l) => l.acceptedQ > 0 || l.rejectedQ > 0) || await GoodsReceipt.exists({ po: po._id, status: 'Posted' });
  const full = po.lines.every((l) => l.outstandingQ <= 0);
  const status = full ? 'Fully Received' : anyReceipt ? 'Partially Received' : 'Issued';
  if (status !== po.status) await PurchaseOrder.updateOne({ _id: po._id, status: po.status }, { $set: { status } });
  return { ...po.toObject(), status };
}

/* ------------------------------------------------------------------ amend (controlled change of an issued order) */
async function amend(req, id, b) {
  const reason = String(b?.reason || '').trim(); if (reason.length < 3) throw bad('Enter the reason for the change');
  const po = await PurchaseOrder.findById(id); if (!po) throw notFound('Purchase order not found');
  if (!['Draft', ...OPEN].includes(po.status)) throw conflict(`A ${po.status.toLowerCase()} order cannot be amended`);
  const before = brief(po); const units = await C.U.loadUnits(); const set = {}; const inc = {}; const af = []; const guards = [];
  const newLines = po.lines.map((l) => l.toObject());
  const prDelta = []; // quantity changes to reserve / release on the request
  for (const [i, ch] of (b.lines || []).entries()) {
    const idx = newLines.findIndex((l) => String(l._id) === String(ch.lineId)); if (idx < 0) throw bad(`Change ${i + 1}: line not found`);
    const l = newLines[idx]; const item = l.item ? (await C.loadItems([l.item])).get(String(l.item)) : null;
    if (ch.quantity != null && ch.quantity !== '') { const info = C.qtyInfo(item, ch.quantity, l.unit, units); const delta = info.qtyQ - l.orderedQ; if (delta) { l.quantity = info.quantity; prDelta.push({ prLine: l.prLine, delta }); inc[`lines.$[a${idx}].orderedQ`] = delta; inc[`lines.$[a${idx}].outstandingQ`] = delta; if (delta < 0) guards.push({ lines: { $elemMatch: { _id: l._id, outstandingQ: { $gte: -delta } } } }); l.orderedQ += delta; l.outstandingQ += delta; } }
    if (ch.unitPrice != null && ch.unitPrice !== '') l.unitPriceMinor = C.toMinorStrict(ch.unitPrice, `Change ${i + 1} unit price`);
    if ('taxPercent' in ch) l.taxPercent = C.cleanTax(ch.taxPercent, `Change ${i + 1}`);
    Object.assign(l, C.priceLine({ quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, taxPercent: l.taxPercent }));
  }
  const charges = b.charges ? C.cleanCharges(b.charges) : po.charges.map((c) => ({ label: c.label, amountMinor: c.amountMinor }));
  const tot = C.documentTotals(newLines, charges);
  newLines.forEach((l, idx) => { for (const k of ['quantity', 'unitPriceMinor', 'taxPercent', 'subtotalMinor', 'taxMinor', 'totalMinor']) if (l[k] !== undefined) set[`lines.$[a${idx}].${k}`] = l[k]; af.push({ [`a${idx}._id`]: l._id }); });
  Object.assign(set, { charges, subtotalMinor: tot.subtotalMinor, taxMinor: tot.taxMinor, chargesTotalMinor: tot.chargesTotalMinor, totalMinor: tot.totalMinor });
  if (OPEN.includes(po.status)) set.committedMinor = tot.totalMinor;
  if ('expectedDate' in b) set.expectedDate = C.optDate(b.expectedDate, 'Expected delivery date') || null; if ('notes' in b) set.notes = b.notes; if ('terms' in b) set.terms = b.terms;
  const after = { ...brief({ ...po.toObject(), lines: newLines, charges, ...tot }) };
  // request quantities: reserve increases first (guarded), release decreases after the order change succeeded
  const inc2 = prDelta.filter((x) => x.delta > 0);
  if (inc2.length && po.request) await adjustPr(po, inc2, +1);
  const rev = po.rev;
  const r = await PurchaseOrder.updateOne({ _id: po._id, rev, status: po.status, ...(guards.length ? { $and: guards } : {}) }, { $set: set, $inc: { ...inc, rev: 1 }, $push: { revisions: { rev: rev + 1, at: new Date(), by: req.user._id, byName: req.user.name, reason, before, after }, history: C.stamp(req, 'Amended', reason) } }, { arrayFilters: af });
  if (!r.modifiedCount) { if (inc2.length && po.request) await adjustPr(po, inc2.map((x) => ({ ...x, delta: -x.delta })), -1); throw conflict('The order changed while you were editing it (a receipt may have been recorded). Reload and try again.'); }
  const dec = prDelta.filter((x) => x.delta < 0); if (dec.length && po.request) await adjustPr(po, dec, -1);
  await syncStatus(po._id); await syncRequestStatus(po.request);
  await audit(req, { action: 'update', module: 'Purchase', entity: 'PurchaseOrder', entityId: po._id, entityLabel: `${po.poNumber} amended (rev ${rev + 1})`, oldValue: before, newValue: after, note: reason });
  return PurchaseOrder.findById(po._id);
}
async function adjustPr(po, list, sign) {
  const inc = {}; const af = []; const guards = [];
  list.forEach((x, i) => { inc[`lines.$[p${i}].orderedQ`] = x.delta; inc[`lines.$[p${i}].remainingQ`] = -x.delta; af.push({ [`p${i}._id`]: x.prLine }); guards.push({ lines: { $elemMatch: { _id: x.prLine, ...(x.delta > 0 ? { remainingQ: { $gte: x.delta } } : {}) } } }); });
  const r = await PurchaseRequest.updateOne({ _id: po.request, $and: guards }, { $inc: inc }, { arrayFilters: af });
  if (!r.modifiedCount && sign > 0) throw conflict('The purchase request does not have that much left to order. Quantities cannot exceed what was approved.');
}

/* ------------------------------------------------------------------ cancel / close */
async function cancel(req, id, reason) {
  if (String(reason || '').trim().length < 3) throw bad('Enter a reason for cancelling the order');
  const po = await PurchaseOrder.findById(id); if (!po) throw notFound('Purchase order not found');
  if (!['Draft', 'Issued'].includes(po.status)) throw conflict(po.status === 'Cancelled' ? 'This order is already cancelled' : 'Goods have been received against this order. Close it instead (a short-close needs a reason).');
  if (await GoodsReceipt.exists({ po: po._id, status: { $ne: 'Voided' } })) throw conflict('A goods receipt exists for this order. Close it instead.');
  if (await VendorInvoice.exists({ po: po._id, status: { $ne: 'Cancelled' } })) throw conflict('A vendor invoice is linked to this order. Void the invoice first.');
  const done = await PurchaseOrder.findOneAndUpdate({ _id: id, status: { $in: ['Draft', 'Issued'] }, appliedReceipts: { $size: 0 } }, { $set: { status: 'Cancelled', cancelReason: String(reason).trim(), cancelledAt: new Date(), committedMinor: 0 }, $push: { history: C.stamp(req, 'Cancelled', reason) } }, { new: true });
  if (!done) throw conflict('Goods were just received against this order');
  await releasePr(done); await syncRequestStatus(done.request);
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseOrder', entityId: done._id, entityLabel: `${done.poNumber} cancelled`, note: reason });
  return done;
}
async function close(req, id, reason) {
  const po = await PurchaseOrder.findById(id); if (!po) throw notFound('Purchase order not found');
  if (!['Partially Received', 'Fully Received'].includes(po.status)) throw conflict('Only an order that has received goods can be closed. Cancel an order nothing arrived for.');
  const short = po.lines.some((l) => l.outstandingQ > 0);
  if (short && String(reason || '').trim().length < 3) throw bad('Part of this order was never received: enter the reason for closing it short');
  if (await GoodsReceipt.exists({ po: po._id, status: { $in: ['Posting', 'Stock-in Failed'] } })) throw conflict('A goods receipt for this order is not finished (stock-in pending). Retry or void it first.');
  let committed = po.totalMinor;
  if (short) {                                                           // commitment shrinks to what was actually accepted (net of nothing else - returns are tracked separately)
    const acc = po.lines.map((l) => C.priceLine({ quantity: C.enteredQty(l.acceptedQ, l.baseFactor), unitPriceMinor: l.unitPriceMinor, taxPercent: l.taxPercent }));
    const accSub = acc.reduce((s, x) => s + x.subtotalMinor, 0); const accTotal = acc.reduce((s, x) => s + x.totalMinor, 0);
    committed = accTotal + (po.subtotalMinor > 0 ? Math.round(po.chargesTotalMinor * accSub / po.subtotalMinor) : 0);
  }
  const done = await PurchaseOrder.findOneAndUpdate({ _id: id, status: { $in: ['Partially Received', 'Fully Received'] } }, { $set: { status: 'Closed', closedAt: new Date(), closeReason: String(reason || '').trim() || undefined, committedMinor: committed }, $push: { history: C.stamp(req, short ? 'Closed (short)' : 'Closed', reason) } }, { new: true });
  if (!done) throw conflict('This order was just changed');
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseOrder', entityId: done._id, entityLabel: `${done.poNumber} closed${short ? ' short' : ''}`, note: reason });
  return done;
}

/* ------------------------------------------------------------------ queries */
function view(po) {
  const o = po.toObject ? po.toObject() : po;
  o.lines = o.lines.map((l) => ({ ...l, remainingQuantity: C.enteredQty(l.outstandingQ, l.baseFactor), acceptedQuantity: C.enteredQty(l.acceptedQ, l.baseFactor), rejectedQuantity: C.enteredQty(l.rejectedQ, l.baseFactor), returnedQuantity: C.enteredQty(l.returnedQ, l.baseFactor) }));
  return o;
}
async function list(req, q = {}) {
  C.needAll(req); const f = {};
  if (q.vendor) f.vendor = q.vendor; if (q.department) f.department = q.department; if (q.request) f.request = q.request; if (q.item) f['lines.item'] = q.item;
  if (q.status) f.status = { $in: String(q.status).split(',') };
  if (q.pending === 'true') { f.status = { $in: OPEN }; f['lines.outstandingQ'] = { $gt: 0 }; }
  if (q.from || q.to) f.poDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ poNumber: r }, { requestNumber: r }, { 'vendorSnapshot.name': r }, { 'lines.description': r }]; }
  const rows = await PurchaseOrder.find(f).select('-original -revisions -history -appliedReceipts').sort({ poDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean();
  return C.expand(rows.map(view));
}
async function get(req, id) {
  C.needAll(req); const po = await PurchaseOrder.findById(id); if (!po) throw notFound('Purchase order not found');
  const [receipts, returns, invoices, files] = await Promise.all([
    GoodsReceipt.find({ po: po._id }).select('-history').sort({ createdAt: 1 }).lean(), PurchaseReturn.find({ po: po._id }).select('-history').sort({ createdAt: 1 }).lean(),
    VendorInvoice.find({ po: po._id }).select('invoiceNumber vendorInvoiceNumber invoiceDate totalMinor paidMinor outstandingMinor status paymentStatus').sort({ createdAt: 1 }).lean(), Attachment.find({ entityType: 'PurchaseOrder', entityId: po._id }).lean(),
  ]);
  return C.expand({ ...view(po), receipts, returns, invoices, attachments: files });
}
/** Prefill for a vendor invoice: net received (accepted - returned) that is not invoiced yet, at the order price. */
async function invoiceDraft(req, id) {
  C.needAll(req); const po = await PurchaseOrder.findById(id).lean(); if (!po) throw notFound('Purchase order not found');
  const invs = await VendorInvoice.find({ po: po._id, status: { $ne: 'Cancelled' } }).select('lines').lean();
  const billed = new Map(); for (const i of invs) for (const l of i.lines) if (l.poLine) billed.set(String(l.poLine), (billed.get(String(l.poLine)) || 0) + l.quantity);
  const lines = po.lines.map((l) => { const net = C.enteredQty(Math.max(0, l.acceptedQ - l.returnedQ), l.baseFactor); const qty = Math.max(0, C.U.round6(net - (billed.get(String(l._id)) || 0)));
    return { poLine: l._id, description: l.description, quantity: qty, unit: l.unit, unitPriceMinor: l.unitPriceMinor, taxPercent: l.taxPercent }; }).filter((l) => l.quantity > 0);
  const grns = await GoodsReceipt.find({ po: po._id, status: 'Posted' }).select('grnNumber').lean();
  return C.expand({ po: { _id: po._id, poNumber: po.poNumber, vendor: po.vendor, vendorName: po.vendorSnapshot?.name, department: po.department }, lines, grns });
}

module.exports = { create, issue, amend, cancel, close, syncStatus, syncRequestStatus, releasePr, list, get, view, invoiceDraft, brief };
