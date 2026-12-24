/**
 * Module 9.2 - vendor quotations & comparison.
 * - A quotation stores the vendor's details and every quoted figure as a snapshot: later vendor edits never change it.
 * - Several quotations may belong to one purchase request. The comparison highlights differences and marks the lowest price for
 *   information only: nothing is selected automatically and there is no mandatory number of quotes or lowest-price rule.
 * - Selecting a quotation requires a reason and writes an immutable QuotationComparison record (the figures as compared + the choice).
 */
const { z } = require('zod');
const { VendorQuotation, QuotationComparison, PurchaseRequest, PurchaseOrder, Vendor, Counter } = require('../../models');
const { audit } = require('../audit');
const { parse } = require('../../utils/wrap');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const vendors = require('./vendors');
const C = require('./core');

const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const blank = (t) => t.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const lineIn = z.object({ prLine: oid, description: blank(z.string().trim().max(200)), quantity: z.coerce.number().optional(), unit: blank(z.string().trim().max(20)),
  unitPrice: z.union([z.string(), z.number()]), taxPercent: z.union([z.string(), z.number()]).optional().nullable(), note: blank(z.string().trim().max(300)) });
const bodyIn = z.object({ requestId: oid, vendorId: oid, vendorRef: blank(z.string().trim().max(60)), quotationDate: z.string(), validUntil: blank(z.string()),
  lines: z.array(lineIn).min(1, 'Add at least one quoted item').max(100), charges: z.array(z.object({ label: z.string().optional(), amount: z.union([z.string(), z.number()]).optional() })).optional(),
  terms: blank(z.string().trim().max(1000)), notes: blank(z.string().trim().max(1000)) });
const QUOTABLE = ['Approved', 'Partially Ordered'];

async function build(d, pr, vendor) {
  const qd = C.hotelDate(d.quotationDate, 'Quotation date'); const vu = C.optDate(d.validUntil, 'Validity date');
  if (vu && vu < qd) throw bad('The validity date cannot be before the quotation date');
  const seen = new Set();
  const lines = d.lines.map((l, i) => {
    const n = i + 1; const pl = pr.lines.id(l.prLine); if (!pl) throw bad(`Line ${n}: that item is not on this purchase request`);
    if (seen.has(l.prLine)) throw bad(`Line ${n}: ${pl.description} is quoted twice`); seen.add(l.prLine);
    const quantity = C.cleanQty(l.quantity ?? pl.quantity, `Line ${n} quantity`);
    const unitPriceMinor = C.toMinorStrict(l.unitPrice, `Line ${n} unit price`); const taxPercent = C.cleanTax(l.taxPercent, `Line ${n}`);
    return { prLine: pl._id, item: pl.item, sku: pl.sku, description: l.description || pl.description, quantity, unit: String(l.unit || pl.unit).toLowerCase(), unitPriceMinor, taxPercent, note: l.note, ...C.priceLine({ quantity, unitPriceMinor, taxPercent }) };
  });
  const charges = C.cleanCharges(d.charges);
  return { request: pr._id, requestNumber: pr.requestNumber, requestVersion: pr.version, vendor: vendor._id, vendorSnapshot: C.snapVendor(vendor), vendorRef: d.vendorRef, quotationDate: qd, validUntil: vu, lines, charges, ...C.documentTotals(lines, charges), terms: d.terms, notes: d.notes };
}
const snap = (q) => { const o = q.toObject ? q.toObject() : q; const { revisions, ...rest } = o; return rest; };

async function create(req, b) {
  const d = parse(bodyIn, b || {});
  const pr = await PurchaseRequest.findById(d.requestId); if (!pr) throw notFound('Purchase request not found');
  if (!QUOTABLE.includes(pr.status)) throw conflict(`Quotations are recorded for approved requests (this one is ${pr.status.toLowerCase()})`);
  const vendor = vendors.assertUsable(await Vendor.findById(d.vendorId));
  const q = new VendorQuotation({ ...(await build(d, pr, vendor)), createdBy: req.user._id, updatedBy: req.user._id });
  q.quotationNumber = await Counter.next('QTN', 4); await q.save();
  await audit(req, { action: 'create', module: 'Purchase', entity: 'VendorQuotation', entityId: q._id, entityLabel: `${q.quotationNumber} ${vendor.name} → ${pr.requestNumber}`, newValue: snap(q) });
  return C.expand(q);
}
async function update(req, id, b) {
  const q = await VendorQuotation.findById(id); if (!q) throw notFound('Quotation not found');
  if (q.status === 'Withdrawn') throw conflict('A withdrawn quotation cannot be changed');
  if (await PurchaseOrder.exists({ quotation: q._id, status: { $ne: 'Cancelled' } })) throw conflict('A purchase order already uses this quotation. Its figures are locked.');
  const d = parse(bodyIn, { ...(b || {}), requestId: String(q.request), vendorId: String(q.vendor) });
  const pr = await PurchaseRequest.findById(q.request); const vendor = await Vendor.findById(q.vendor);
  const before = snap(q); const next = await build(d, pr, vendor);
  next.vendorSnapshot = q.vendorSnapshot;                                  // the vendor details at the time of quoting stay as recorded
  q.revisions.push({ rev: q.rev, at: new Date(), by: req.user._id, byName: req.user.name, reason: String(b?.changeReason || 'Corrected').slice(0, 200), snapshot: before });
  q.set({ ...next, rev: q.rev + 1, updatedBy: req.user._id }); await q.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'VendorQuotation', entityId: q._id, entityLabel: `${q.quotationNumber} rev ${q.rev}`, oldValue: before, newValue: snap(q) });
  return C.expand(q);
}
async function withdraw(req, id, reason) {
  const q = await VendorQuotation.findById(id); if (!q) throw notFound('Quotation not found');
  if (String(reason || '').trim().length < 3) throw bad('Enter a reason');
  if (await PurchaseOrder.exists({ quotation: q._id, status: { $ne: 'Cancelled' } })) throw conflict('A purchase order uses this quotation');
  const was = q.status; q.status = 'Withdrawn'; await q.save();
  if (was === 'Selected') { await PurchaseRequest.updateOne({ _id: q.request, selectedQuotation: q._id }, { $unset: { selectedQuotation: 1 } }); await QuotationComparison.updateMany({ selectedQuotation: q._id, active: true }, { $set: { active: false, supersededAt: new Date(), supersededReason: `Quotation withdrawn: ${reason}` } }); }
  await audit(req, { action: 'status', module: 'Purchase', entity: 'VendorQuotation', entityId: q._id, entityLabel: `${q.quotationNumber} withdrawn`, note: reason });
  return C.expand(q);
}
async function list(req, q = {}) {
  C.needAll(req); const f = {};
  if (q.request) f.request = q.request; if (q.vendor) f.vendor = q.vendor; if (q.status) f.status = q.status;
  if (q.from || q.to) f.quotationDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  return C.expand(await VendorQuotation.find(f).select('-revisions').sort({ quotationDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean());
}
async function get(req, id) { C.needAll(req); const q = await VendorQuotation.findById(id).lean(); if (!q) throw notFound('Quotation not found'); return C.expand(q); }

/** Side-by-side figures per requested line. Differences are shown; the cheapest is flagged for information and never chosen for the user. */
async function comparison(req, requestId) {
  C.needAll(req);
  const pr = await PurchaseRequest.findById(requestId).lean(); if (!pr) throw notFound('Purchase request not found');
  const quotes = await VendorQuotation.find({ request: pr._id, status: { $ne: 'Withdrawn' } }).sort({ createdAt: 1 }).lean();
  const today = C.hotelDate(require('../../utils/dates').todayStr());
  const cols = quotes.map((q) => {
    const cells = {};
    for (const l of q.lines) cells[String(l.prLine)] = { quoted: true, quantity: l.quantity, unit: l.unit, unitPriceMinor: l.unitPriceMinor, taxPercent: l.taxPercent, totalMinor: l.totalMinor, note: l.note };
    return { id: q._id, quotationNumber: q.quotationNumber, vendorId: q.vendor, vendorName: q.vendorSnapshot?.name, vendorRef: q.vendorRef, quotationDate: q.quotationDate, validUntil: q.validUntil,
      expired: !!q.validUntil && q.validUntil < today, stale: q.requestVersion !== pr.version, status: q.status, subtotalMinor: q.subtotalMinor, taxMinor: q.taxMinor, charges: q.charges, chargesTotalMinor: q.chargesTotalMinor, totalMinor: q.totalMinor, terms: q.terms, notes: q.notes, cells, coverage: Object.keys(cells).length };
  });
  const rows = pr.lines.map((pl) => {
    const key = String(pl._id); const priced = cols.filter((c) => c.cells[key] && !c.stale).map((c) => c.cells[key].unitPriceMinor); const lowest = priced.length ? Math.min(...priced) : null;
    for (const c of cols) { const cell = c.cells[key]; if (!cell) continue; cell.unitMismatch = cell.unit !== pl.unit; cell.qtyMismatch = cell.quantity !== pl.quantity; cell.isLowestUnitPrice = !c.stale && lowest != null && cell.unitPriceMinor === lowest && priced.length > 1; cell.aboveLowestMinor = lowest != null ? cell.unitPriceMinor - lowest : 0; }
    return { prLine: pl._id, description: pl.description, quantity: pl.quantity, unit: pl.unit, estUnitPriceMinor: pl.estUnitPriceMinor, differs: new Set(cols.filter((c) => c.cells[key]).map((c) => c.cells[key].unitPriceMinor)).size > 1 };
  });
  const comparable = cols.filter((c) => !c.stale && c.coverage === pr.lines.length);
  const lowestTotal = comparable.length > 1 ? comparable.reduce((a, b) => (b.totalMinor < a.totalMinor ? b : a)) : null;
  const selection = await QuotationComparison.findOne({ request: pr._id, active: true }).lean();
  const history = await QuotationComparison.find({ request: pr._id }).select('-snapshot').sort({ selectedAt: -1 }).lean();
  return C.expand({ request: { _id: pr._id, requestNumber: pr.requestNumber, department: pr.department, status: pr.status, version: pr.version }, rows, quotations: cols.map((c) => ({ ...c, isLowestTotal: lowestTotal && String(lowestTotal.id) === String(c.id), complete: c.coverage === pr.lines.length })),
    note: 'The lowest price is marked for information only. Choose the quotation that suits the hotel and record the reason.', selection, history });
}

async function select(req, requestId, quotationId, reason) {
  const pr = await PurchaseRequest.findById(requestId); if (!pr) throw notFound('Purchase request not found');
  if (!QUOTABLE.includes(pr.status)) throw conflict(`A quotation can be selected for an approved request (this one is ${pr.status.toLowerCase()})`);
  if (String(reason || '').trim().length < 3) throw bad('Enter the reason for choosing this quotation');
  const q = await VendorQuotation.findOne({ _id: quotationId, request: pr._id }); if (!q) throw notFound('Quotation not found for this request');
  if (q.status === 'Withdrawn') throw conflict('That quotation was withdrawn');
  if (q.requestVersion !== pr.version) throw conflict('That quotation was recorded against an earlier version of the request. Record a new quotation.');
  const prevSel = pr.selectedQuotation && String(pr.selectedQuotation) !== String(q._id) ? pr.selectedQuotation : null;
  if (prevSel && await PurchaseOrder.exists({ quotation: prevSel, status: { $ne: 'Cancelled' } })) throw conflict('A purchase order already uses the previously selected quotation. Cancel it before choosing another.');
  const cmp = await comparison(req, requestId);
  const rec = await QuotationComparison.create({ comparisonNumber: await Counter.next('QCP', 4), request: pr._id, requestNumber: pr.requestNumber, quotations: cmp.quotations.map((c) => c.id), snapshot: cmp,
    selectedQuotation: q._id, selectedVendorName: q.vendorSnapshot?.name, selectedTotalMinor: q.totalMinor, reason: String(reason).trim(), selectedBy: req.user._id, selectedByName: req.user.name });
  await QuotationComparison.updateMany({ request: pr._id, active: true, _id: { $ne: rec._id } }, { $set: { active: false, supersededAt: new Date(), supersededReason: `Replaced by ${rec.comparisonNumber}` } });
  await VendorQuotation.updateMany({ request: pr._id, status: { $in: ['Received', 'Selected', 'Not Selected'] }, _id: { $ne: q._id } }, { $set: { status: 'Not Selected' } });
  q.status = 'Selected'; q.selectedAt = new Date(); await q.save();
  pr.selectedQuotation = q._id; pr.history.push(C.stamp(req, 'Quotation selected', `${q.quotationNumber} (${q.vendorSnapshot?.name}): ${reason}`)); await pr.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'QuotationComparison', entityId: rec._id, entityLabel: `${rec.comparisonNumber} ${pr.requestNumber} → ${q.quotationNumber}`, newValue: { selected: q.quotationNumber, vendor: q.vendorSnapshot?.name, totalMinor: q.totalMinor, reason }, note: reason });
  return C.expand(rec);
}

module.exports = { create, update, withdraw, list, get, comparison, select };
