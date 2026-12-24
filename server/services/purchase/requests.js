/**
 * Module 9.1 - Purchase requests & approval.
 *
 * Lifecycle: Draft -> Pending Approval -> Approved -> (Partially Ordered) -> Converted     |  Rejected  |  Cancelled
 *  - Submitting claims the request atomically (Draft -> Pending Approval) and creates ONE approval through the common Phase 1 framework
 *    (type "Purchase"). There is no separate purchase approval system: who may decide comes from approvalRules.Purchase (approverRoles +
 *    optional value tiers - both configurable, nothing invented), and every decision/approver/time is recorded by the framework.
 *  - The approval is tied to the request VERSION. A material change after submission (items, quantities, units, estimated prices,
 *    department) withdraws the pending approval / invalidates the approved one, preserves the submitted version, bumps the version and
 *    sends the request back to Draft: it must be re-submitted and re-approved. Notes-only changes never touch an approval.
 *  - Once purchase orders exist, items can no longer be changed (cancel the order first).
 */
const { z } = require('zod');
const { PurchaseRequest, ApprovalRequest, Vendor, Counter, PurchaseOrder } = require('../../models');
const approvals = require('../approvals');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { purchaseSettings } = require('../settings');
const { DEPARTMENTS } = require('../../config/permissions');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, forbidden, notFound, conflict } = require('../../utils/ApiError');
const C = require('./core');

const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const blank = (t) => t.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const lineIn = z.object({
  _id: blank(oid), item: blank(oid), nonCatalogue: z.boolean().optional(), description: blank(z.string().trim().max(200)),
  quantity: z.coerce.number({ invalid_type_error: 'Enter a quantity' }), unit: blank(z.string().trim().max(20)),
  estUnitPrice: z.union([z.string(), z.number()]).optional().nullable(), preferredVendor: blank(oid), note: blank(z.string().trim().max(300)),
});
const bodyIn = z.object({
  department: blank(z.string()), requiredBy: blank(z.string()), reason: blank(z.string().trim().max(1000)), notes: blank(z.string().trim().max(2000)),
  lines: z.array(lineIn).min(1, 'Add at least one item').max(100, 'Too many lines (max 100)'),
});
const MATERIAL_LOCKED = ['Partially Ordered', 'Converted', 'Cancelled'];

/* ------------------------------------------------------------------ normalisation */
async function normalizeLines(rawLines) {
  const items = await C.loadItems(rawLines.map((l) => l.item));
  const units = await C.U.loadUnits();
  const vendors = new Map((await Vendor.find({ _id: { $in: rawLines.map((l) => l.preferredVendor).filter(Boolean) } }).select('name').lean()).map((v) => [String(v._id), v]));
  return rawLines.map((l, i) => {
    const n = i + 1; const wrap = (fn) => { try { return fn(); } catch (e) { if (e.status) e.message = `Line ${n}: ${e.message}`; throw e; } };
    const out = { };
    if (l._id) out._id = l._id;
    if (l.item && !l.nonCatalogue) {
      const it = items.get(String(l.item)); if (!it) throw bad(`Line ${n}: item not found`); if (!it.active) throw bad(`Line ${n}: ${it.name} is inactive`);
      const unit = String(l.unit || it.purchaseUnit || it.baseUnit).toLowerCase();
      const info = wrap(() => C.qtyInfo(it, l.quantity, unit, units));
      Object.assign(out, { item: it._id, sku: it.sku, nonCatalogue: false, description: l.description || it.name, unit, quantity: info.quantity, baseFactor: info.baseFactor, qtyQ: info.qtyQ });
    } else {
      if (!l.nonCatalogue) throw bad(`Line ${n}: choose an inventory item, or mark the line as not in the catalogue`);
      if (!l.description || l.description.length < 3) throw bad(`Line ${n}: describe what you need`);
      if (!l.unit) throw bad(`Line ${n}: enter a unit (e.g. pcs, box, job)`);
      const info = wrap(() => C.qtyInfo(null, l.quantity, l.unit, units));
      Object.assign(out, { nonCatalogue: true, description: l.description, unit: l.unit, quantity: info.quantity, baseFactor: 1, qtyQ: info.qtyQ });
    }
    const est = wrap(() => C.toMinorStrict(l.estUnitPrice, 'Estimated price', { optional: true }));
    if (est != null) { out.estUnitPriceMinor = est; out.estTotalMinor = C.lineSubtotal(out.quantity, est); } else out.estTotalMinor = 0;
    if (l.preferredVendor) { const v = vendors.get(String(l.preferredVendor)); if (!v) throw bad(`Line ${n}: preferred vendor not found`); out.preferredVendor = v._id; out.preferredVendorName = v.name; }
    out.note = l.note; out.orderedQ = 0; out.remainingQ = out.qtyQ;
    return out;
  });
}
const totals = (lines) => ({ estTotalMinor: C.documentTotals(lines.map((l) => ({ subtotalMinor: l.estTotalMinor || 0 }))).subtotalMinor, estimatesComplete: lines.every((l) => l.estUnitPriceMinor != null) });
/** what an approver approves: changing any of this after submission invalidates the approval */
const signature = (department, lines) => JSON.stringify({ department, lines: lines.map((l) => [String(l.item || ''), l.nonCatalogue ? 1 : 0, l.description, l.quantity, l.unit, l.estUnitPriceMinor ?? null]) });
const snapshot = (pr) => ({ version: pr.version, department: pr.department, requiredBy: pr.requiredBy, reason: pr.reason, notes: pr.notes, estTotalMinor: pr.estTotalMinor,
  lines: pr.lines.map((l) => ({ item: l.item, sku: l.sku, nonCatalogue: l.nonCatalogue, description: l.description, quantity: l.quantity, unit: l.unit, estUnitPriceMinor: l.estUnitPriceMinor, estTotalMinor: l.estTotalMinor, preferredVendorName: l.preferredVendorName })) });
function resolveDepartment(req, d) {
  const dep = d || req.user.department;
  if (!DEPARTMENTS.includes(dep)) throw bad('Choose a valid department');
  if (!C.canAll(req) && dep !== req.user.department) throw forbidden(`You can only raise requests for ${req.user.department}`);
  return dep;
}
function assertEditor(req, pr) {
  if (!req.permissions.has('purchase.request.create')) throw forbidden('You cannot change purchase requests');
  C.assertRequestAccess(req, pr);
}
const isOwnerRole = (req) => req.user.role?.key === 'hotel_owner';

/* ------------------------------------------------------------------ approvals plumbing */
async function withdrawApproval(pr, why, outcome, req) {
  if (!pr.approval) return;
  const ar = await ApprovalRequest.findById(pr.approval).lean();
  if (ar && ar.status === 'Pending') await ApprovalRequest.updateOne({ _id: ar._id, status: 'Pending' }, { $set: { status: 'Rejected', rejectionReason: `Withdrawn: ${why}`, approvedAt: new Date() } });
  pr.approvalHistory.push({ approval: pr.approval, number: ar?.requestNumber, version: pr.version, outcome, at: new Date(), by: req.user?._id, byName: req.user?.name, reason: why, amountMinor: pr.estTotalMinor });
}

/* ------------------------------------------------------------------ queries */
async function list(req, q = {}) {
  const f = {}; const sc = C.deptScope(req);
  if (sc) f.department = sc; else if (q.department) f.department = q.department;
  if (q.status) f.status = { $in: String(q.status).split(',') };
  if (q.from || q.to) f.requestDate = { ...(q.from ? { $gte: C.hotelDate(q.from) } : {}), ...(q.to ? { $lte: C.hotelDate(q.to) } : {}) };
  if (q.item) f['lines.item'] = q.item;
  if (q.mine === 'true') f.requestedBy = req.user._id;
  if (q.search) { const r = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ requestNumber: r }, { 'lines.description': r }, { requestedByName: r }]; }
  const rows = await PurchaseRequest.find(f).select('-versions -history -approvalHistory').sort({ requestDate: -1, createdAt: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean();
  return C.expand(rows);
}
async function get(req, id) {
  const pr = await PurchaseRequest.findById(id); if (!pr) throw notFound('Purchase request not found');
  C.assertRequestAccess(req, pr);
  const o = pr.toObject();
  const ar = pr.approval ? await ApprovalRequest.findById(pr.approval).populate('requestedBy approver', 'name').lean() : null;
  const pos = C.canAll(req) ? await PurchaseOrder.find({ request: pr._id }).select('poNumber status totalMinor vendorSnapshot poDate').sort({ createdAt: 1 }).lean() : [];
  const canDecide = !!ar && ar.status === 'Pending' && (await approvals.canDecide(req.user, ar)) && !(await selfBlocked(req, ar));
  return C.expand({ ...o, approvalDetail: ar, canDecide, orders: pos });
}

/* ------------------------------------------------------------------ create / edit */
async function create(req, body, key) {
  if (!req.permissions.has('purchase.request.create')) throw forbidden('You cannot create purchase requests');
  if (key) { const ex = await PurchaseRequest.findOne({ idempotencyKey: C.scopedKey(req, key) }); if (ex) return { pr: ex, replayed: true }; }
  const d = parse(bodyIn, body || {});
  const department = resolveDepartment(req, d.department);
  const lines = await normalizeLines(d.lines);
  const pr = new PurchaseRequest({ department, requestedBy: req.user._id, requestedByName: req.user.name, requestDate: C.hotelDate(require('../../utils/dates').todayStr()), requiredBy: C.optDate(d.requiredBy, 'Required-by date'),
    lines, reason: d.reason, notes: d.notes, ...totals(lines), status: 'Draft', version: 1, createdBy: req.user._id, updatedBy: req.user._id, history: [C.stamp(req, 'Created')],
    idempotencyKey: key ? C.scopedKey(req, key) : undefined });
  if (pr.requiredBy && pr.requiredBy < pr.requestDate) throw bad('The required-by date cannot be before the request date');
  pr.requestNumber = await Counter.next('PRQ', 4);
  try { await pr.save(); } catch (e) { if (C.isDup(e) && key) { const ex = await PurchaseRequest.findOne({ idempotencyKey: C.scopedKey(req, key) }); if (ex) return { pr: ex, replayed: true }; } throw e; }
  await audit(req, { action: 'create', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} ${pr.department}`, newValue: snapshot(pr) });
  return { pr, replayed: false };
}

async function update(req, id, body) {
  const pr = await PurchaseRequest.findById(id); if (!pr) throw notFound('Purchase request not found');
  assertEditor(req, pr);
  if (pr.status === 'Cancelled') throw conflict('A cancelled request cannot be changed');
  const d = parse(bodyIn, body || {});
  const department = resolveDepartment(req, d.department || pr.department);
  const newLines = await normalizeLines(d.lines.map((l) => ({ ...l, _id: undefined })));   // ids are regenerated: a changed request is a new version
  const before = snapshot(pr);
  const material = signature(department, newLines) !== signature(pr.department, pr.lines);
  const nonMaterial = { requiredBy: C.optDate(d.requiredBy, 'Required-by date'), reason: d.reason, notes: d.notes };
  if (nonMaterial.requiredBy && nonMaterial.requiredBy < pr.requestDate) throw bad('The required-by date cannot be before the request date');
  if (!material) {                                                                    // reason / notes / dates / preferred vendor / line notes: allowed any time, approval untouched
    pr.set({ ...nonMaterial, updatedBy: req.user._id });
    pr.lines.forEach((l, i) => { l.note = newLines[i].note; l.preferredVendor = newLines[i].preferredVendor; l.preferredVendorName = newLines[i].preferredVendorName; });
    pr.history.push(C.stamp(req, 'Updated', 'Non-material change (approval unaffected)')); await pr.save();
    await audit(req, { action: 'update', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} (details)`, oldValue: before, newValue: snapshot(pr) });
    return pr;
  }
  if (MATERIAL_LOCKED.includes(pr.status)) throw conflict(`Items cannot be changed while the request is ${pr.status.toLowerCase()}. Cancel its purchase orders first, or raise a new request.`);
  if (pr.status === 'Pending Approval') { await withdrawApproval(pr, 'the request was edited after submission', 'Withdrawn', req); }
  else if (pr.status === 'Approved') { await withdrawApproval(pr, 'the approved request was edited - it must be approved again', 'Invalidated', req); }
  else if (pr.status === 'Rejected') { /* a rejected request may be revised and re-submitted; its rejection stays in the approval history */ }
  const wasSubmitted = pr.status !== 'Draft';
  pr.set({ department, ...nonMaterial, lines: newLines, ...totals(newLines), updatedBy: req.user._id });
  if (wasSubmitted) { pr.version += 1; pr.status = 'Draft'; pr.approval = undefined; pr.approvedAt = undefined; pr.decision = undefined; pr.selectedQuotation = undefined; pr.submittedAt = undefined; }
  pr.history.push(C.stamp(req, 'Updated', wasSubmitted ? `Changed after submission - now version ${pr.version}; re-submit for approval` : 'Draft edited'));
  await pr.save();
  await audit(req, { action: 'update', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} v${pr.version}`, oldValue: before, newValue: snapshot(pr), note: wasSubmitted ? 'Material change after submission: approval withdrawn / invalidated' : undefined });
  return pr;
}

/* ------------------------------------------------------------------ submit / withdraw / cancel */
async function submit(req, id) {
  const pr0 = await PurchaseRequest.findById(id); if (!pr0) throw notFound('Purchase request not found');
  assertEditor(req, pr0);
  if (pr0.status !== 'Draft') throw conflict(`This request is already ${pr0.status.toLowerCase()}`);
  if (!pr0.reason || pr0.reason.trim().length < 3) throw bad('Enter the reason / business justification before submitting');
  const st = await purchaseSettings();
  const tiers = st.approvalRule.thresholds || [];
  if ((st.request.requireEstimatedPrices || tiers.length) && !pr0.estimatesComplete) throw bad(tiers.length ? 'Enter an estimated price on every line: the approver is chosen by the value of the request.' : 'Enter an estimated price on every line before submitting.');
  const rule = await approvals.ruleFor('Purchase', C.rupees(pr0.estTotalMinor));
  if (!rule.approverRoles.length) throw bad('No approver is configured for purchase requests. Set one under Purchase → Settings.');
  const budget = await require('./budgets').checkEnforcement(req, { department: pr0.department, date: pr0.requestDate, deltaMinor: pr0.estTotalMinor, stage: 'request' });
  if (budget.state === 'block') throw conflict(budget.message, { budget });
  // claim: only one concurrent submit can move Draft -> Pending Approval
  const pr = await PurchaseRequest.findOneAndUpdate({ _id: id, status: 'Draft' }, { $set: { status: 'Pending Approval', submittedAt: new Date() } }, { new: true });
  if (!pr) throw conflict('This request was just submitted');
  try {
    const ar = await approvals.createRequest(req, { type: 'Purchase', referenceModel: 'PurchaseRequest', referenceId: pr._id, referenceLabel: `${pr.requestNumber} · ${pr.department} · ₹${C.rupees(pr.estTotalMinor).toLocaleString('en-IN')}`,
      payload: { requestId: String(pr._id), version: pr.version, department: pr.department, requestNumber: pr.requestNumber }, amount: C.rupees(pr.estTotalMinor), comments: pr.reason });
    pr.approval = ar._id; pr.versions.push({ version: pr.version, savedAt: new Date(), savedBy: req.user._id, savedByName: req.user.name, reason: 'Submitted for approval', snapshot: snapshot(pr) });
    pr.history.push(C.stamp(req, 'Submitted', `Approval ${ar.requestNumber}; approvers: ${ar.approverRoles.join(', ')}`)); await pr.save();
    await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} submitted (v${pr.version})`, newValue: snapshot(pr) });
    return { pr, approval: ar, budget };
  } catch (e) { await PurchaseRequest.updateOne({ _id: id, status: 'Pending Approval', approval: { $in: [null, undefined] } }, { $set: { status: 'Draft' }, $unset: { submittedAt: 1 } }); throw e; }
}

async function withdraw(req, id) {
  const pr = await PurchaseRequest.findById(id); if (!pr) throw notFound('Purchase request not found');
  assertEditor(req, pr);
  if (pr.status !== 'Pending Approval') throw conflict('Only a request that is waiting for approval can be withdrawn');
  await withdrawApproval(pr, 'withdrawn by the requester', 'Withdrawn', req);
  pr.status = 'Draft'; pr.approval = undefined; pr.submittedAt = undefined; pr.version += 1; pr.history.push(C.stamp(req, 'Withdrawn', 'Back to draft (version bumped)')); await pr.save();
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} withdrawn from approval` });
  return pr;
}

async function cancel(req, id, reason) {
  const pr = await PurchaseRequest.findById(id); if (!pr) throw notFound('Purchase request not found');
  assertEditor(req, pr);
  if (String(reason || '').trim().length < 3) throw bad('Enter a reason for cancelling this request');
  if (['Cancelled', 'Converted'].includes(pr.status)) throw conflict(`A ${pr.status.toLowerCase()} request cannot be cancelled`);
  if (await PurchaseOrder.exists({ request: pr._id, status: { $ne: 'Cancelled' } })) throw conflict('Cancel its purchase orders first');
  if (pr.status === 'Pending Approval') await withdrawApproval(pr, 'request cancelled', 'Withdrawn', req);
  pr.status = 'Cancelled'; pr.cancelReason = String(reason).trim(); pr.history.push(C.stamp(req, 'Cancelled', pr.cancelReason)); await pr.save();
  await audit(req, { action: 'status', module: 'Purchase', entity: 'PurchaseRequest', entityId: pr._id, entityLabel: `${pr.requestNumber} cancelled`, note: pr.cancelReason });
  return pr;
}

/* ------------------------------------------------------------------ approval handlers (called by the Phase 1 framework) */
async function selfBlocked(req, ar) {
  const st = await purchaseSettings();
  return !!st.approval.blockSelfApproval && String(ar.requestedBy?._id || ar.requestedBy) === String(req.user._id) && !isOwnerRole(req);
}
const stale = () => bad('This request was changed or withdrawn after it was submitted, so this approval is no longer valid.');
async function onApproved(ar, req) {
  if (await selfBlocked(req, ar)) throw forbidden('Requesters cannot approve their own purchase request (setting: Purchase → Settings)');
  const now = new Date();
  const pr = await PurchaseRequest.findOneAndUpdate({ _id: ar.referenceId, status: 'Pending Approval', approval: ar._id, version: ar.payload?.version },
    { $set: { status: 'Approved', approvedAt: now, decision: { by: req.user._id, byName: req.user.name, at: now, comments: req.body?.comments },
      }, $push: { approvalHistory: { approval: ar._id, number: ar.requestNumber, version: ar.payload?.version, outcome: 'Approved', at: now, by: req.user._id, byName: req.user.name, amountMinor: C.M.toMinor(ar.amount) }, history: C.stamp(req, 'Approved', ar.requestNumber) } }, { new: true });
  if (!pr) throw stale();
  await notify({ type: 'purchase_approved', title: 'Purchase request approved', message: `${pr.requestNumber} (${pr.department}) is ready for quotations / a purchase order`, link: `/purchase/requests/${pr._id}`, severity: 'info', permission: 'purchase.order.manage' });
}
async function onRejected(ar, req) {
  const now = new Date(); const reason = String(req.body?.reason || '').trim();
  const pr = await PurchaseRequest.findOneAndUpdate({ _id: ar.referenceId, status: 'Pending Approval', approval: ar._id, version: ar.payload?.version },
    { $set: { status: 'Rejected', decision: { by: req.user._id, byName: req.user.name, at: now, reason, comments: req.body?.comments } },
      $push: { approvalHistory: { approval: ar._id, number: ar.requestNumber, version: ar.payload?.version, outcome: 'Rejected', at: now, by: req.user._id, byName: req.user.name, reason, amountMinor: C.M.toMinor(ar.amount) }, history: C.stamp(req, 'Rejected', reason) } }, { new: true });
  if (!pr) throw stale();
}
approvals.registerHandler('Purchase', { apply: onApproved, onReject: onRejected });

/** Everything the Phase 12 / budget code needs about stage totals lives in budgets.js; this is the request-side summary for the overview. */
async function pendingFor(req) {
  const sc = C.deptScope(req);
  return PurchaseRequest.find({ status: { $in: ['Pending Approval', 'Approved', 'Partially Ordered'] }, ...(sc ? { department: sc } : {}) }).select('requestNumber department status estTotalMinor requestDate requiredBy').lean();
}

module.exports = { list, get, create, update, submit, withdraw, cancel, snapshot, signature, normalizeLines, totals, pendingFor, selfBlocked, bodyIn };
