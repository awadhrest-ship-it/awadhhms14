/**
 * Module 12.3 - cash counters & cashier shift closing.
 *
 *   Expected cash = Opening cash + Cash received - Cash paid out +/- approved cash adjustments      (all computed on the SERVER)
 *   Difference    = Counted cash - Expected cash        (negative = Shortage, positive = Excess)
 *
 * Attribution (honest limits): the source workflows record WHO took a payment and WHEN, not a counter or shift. A cash transaction therefore belongs to a shift when
 *   it is CASH (Finance settings classify methods) AND its recorder is the shift's cashier AND it happened inside [opened, closed]. A cashier has at most one open shift
 *   (unique index), so the counter is the one of that shift. Cash recorded by someone with no open shift is listed as UNATTRIBUTED - never guessed into a shift.
 *   Not counted: non-cash methods, room-service folio postings (charges, not payments), pending / failed vendor payments, unpaid or unapproved expenses, other cashiers' money.
 * A closed shift keeps an immutable closing snapshot (with every source reference). Corrections are CashAdjustment entries approved AFTER closing ("post-close"): they are
 * shown beside the snapshot and change the reconciled difference, never the stored figures. Original payments are never touched.
 * Shift names / timings, the number of cashiers and what the "common" counter covers are TBC: counters are data, shift labels are free text.
 */
const { z } = require('zod');
const { CashCounter, CashierShift, CashAdjustment, FinanceTxn, User, Counter } = require('../../models');
const { audit } = require('../audit');
const { notify } = require('../notify');
const bus = require('../events');
const { parse } = require('../../utils/wrap');
const { bad, conflict, forbidden, notFound } = require('../../utils/ApiError');
const { toMinor, rupees, isDup, financeSettings, period, ymd, istDate, startOf, endOf, sum, PC } = require('./core');
const proj = require('./projection');

const inr = (m) => `₹${rupees(m).toLocaleString('en-IN')}`;
const hist = (req, action, note) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note });
const keyOf = (req, k) => { const key = String(k || req.headers?.['idempotency-key'] || req.body?.idempotencyKey || '').trim(); if (!key || key.length > 120) throw bad('An Idempotency-Key is required (so a retry can never repeat this action)'); return `${req.user._id}:${key}`; };
const has = (req, p) => req.permissions.has(p);

/* ------------------------------------------------------------------ counters */
const counterIn = z.object({ code: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(60), kind: z.enum(['Reception', 'Common', 'Other']).default('Other'), coverageNote: z.string().trim().max(300).optional().or(z.literal('')),
  departments: z.array(z.string().trim().max(40)).max(12).optional(), assignedUsers: z.array(z.string().regex(/^[a-f0-9]{24}$/i)).max(50).optional(), active: z.boolean().optional() });
const listCounters = async () => PC.expand(await CashCounter.find().sort({ kind: 1, name: 1 }).populate('assignedUsers', 'name').lean());
async function saveCounter(req, id, input) {
  const d = parse(id ? counterIn.partial() : counterIn, input); const before = id ? await CashCounter.findById(id) : null; if (id && !before) throw notFound('Counter not found');
  try {
    if (!id) { const c = await CashCounter.create({ ...d, code: d.code.toUpperCase(), history: [hist(req, 'created')] }); await audit(req, { action: 'create', module: 'Finance', entity: 'CashCounter', entityId: c._id, entityLabel: c.name, newValue: c }); return c; }
    const old = before.toObject(); if (d.code) d.code = d.code.toUpperCase();
    before.set(d); before.history.push(hist(req, 'updated')); await before.save(); await audit(req, { action: 'update', module: 'Finance', entity: 'CashCounter', entityId: id, entityLabel: before.name, oldValue: old, newValue: before }); return before;
  } catch (e) { if (isDup(e)) throw conflict('A counter with this code already exists'); throw e; }
}

/* ------------------------------------------------------------------ the expected-cash calculation (single implementation, used by preview, closing and reports) */
async function attributable(shift, until) {
  const rows = await FinanceTxn.find({ methodClass: 'cash', actor: shift.cashier, occurredAt: { $gte: shift.openedAt, $lte: until } }).sort({ occurredAt: 1 }).lean();
  const cashIn = rows.filter((r) => r.direction === 'in'); const cashOut = rows.filter((r) => r.direction === 'out');
  return { cashIn, cashOut, cashInMinor: sum(cashIn, 'amountMinor'), cashOutMinor: sum(cashOut, 'amountMinor') };
}
async function adjustmentsOf(shiftId, phase) {
  const rows = await CashAdjustment.find({ shift: shiftId, status: 'Approved', phase }).lean();
  return { rows, netMinor: rows.reduce((s, a) => s + (a.direction === 'in' ? a.amountMinor : -a.amountMinor), 0) };
}
async function compute(shift, until = new Date()) {
  const a = await attributable(shift, until); const adj = await adjustmentsOf(shift._id, 'during-shift');
  const expectedMinor = shift.openingMinor + a.cashInMinor - a.cashOutMinor + adj.netMinor;
  return { openingMinor: shift.openingMinor, cashInMinor: a.cashInMinor, cashOutMinor: a.cashOutMinor, adjustmentsMinor: adj.netMinor, expectedMinor,
    lines: [...a.cashIn, ...a.cashOut].map((r) => ({ sourceRef: r.sourceRef, kind: r.kind, direction: r.direction, amountMinor: r.amountMinor, label: r.label, method: r.method, at: r.occurredAt })),
    adjustments: adj.rows.map((x) => ({ number: x.adjustmentNumber, direction: x.direction, amountMinor: x.amountMinor, reason: x.reason })), counts: { in: a.cashIn.length, out: a.cashOut.length } };
}

/* ------------------------------------------------------------------ shifts */
async function openShift(req, input, key) {
  const k = keyOf(req, key); const ex = await CashierShift.findOne({ openKey: k }); if (ex) return { shift: ex, replayed: true };
  const d = parse(z.object({ counter: z.string().regex(/^[a-f0-9]{24}$/i, 'Choose a counter'), openingAmount: z.union([z.string(), z.number()]), label: z.string().trim().max(40).optional().or(z.literal('')), note: z.string().trim().max(300).optional().or(z.literal('')) }), input);
  const c = await CashCounter.findById(d.counter); if (!c || !c.active) throw bad('Choose an active cash counter'); const st = await financeSettings();
  if (st.cash.requireAssignedCounter && c.assignedUsers?.length && !c.assignedUsers.some((u) => String(u) === String(req.user._id))) throw forbidden('You are not assigned to this counter');
  const openingMinor = toMinor(d.openingAmount, 'Opening cash', { allowZero: true }); const now = new Date();
  try {
    const s = await CashierShift.create({ shiftNumber: await Counter.next('CSH', 4), counter: c._id, counterName: c.name, counterCode: c.code, cashier: req.user._id, cashierName: req.user.name, label: d.label || undefined, openedAt: now, businessDate: istDate(now), openingMinor, openNote: d.note || undefined, openKey: k, history: [hist(req, 'opened', `opening ${inr(openingMinor)}`)] });
    await audit(req, { action: 'create', module: 'Finance', entity: 'CashierShift', entityId: s._id, entityLabel: `${s.shiftNumber} ${c.name} opening ${inr(openingMinor)}`, newValue: s }); return { shift: s, replayed: false };
  } catch (e) { if (isDup(e)) { const again = await CashierShift.findOne({ openKey: k }); if (again) return { shift: again, replayed: true }; throw conflict('You already have an open cashier shift. Close it before opening another.'); } throw e; }
}
async function loadShift(req, id) {
  const s = await CashierShift.findById(id); if (!s) throw notFound('Shift not found');
  if (String(s.cashier) !== String(req.user._id) && !has(req, 'finance.cash.shift.manage') && !has(req, 'finance.cash.report.view')) throw notFound('Shift not found');   // a cashier only ever sees their own shifts
  return s;
}
async function detail(req, id) {
  const s = await loadShift(req, id); await proj.sync({ force: true }); const o = s.toObject(); const out = { ...o };
  if (s.status === 'Open') out.live = await compute(s);
  else {
    const late = await attributable(s, s.closing.closedAt).then((a) => [...a.cashIn, ...a.cashOut].filter((r) => !(s.closing.snapshot?.lines || []).some((l) => l.sourceRef === r.sourceRef)));
    const post = await adjustmentsOf(s._id, 'post-close'); out.lateEntries = late.map((r) => ({ sourceRef: r.sourceRef, direction: r.direction, amountMinor: r.amountMinor, label: r.label, at: r.occurredAt }));
    out.postCloseAdjustmentsMinor = post.netMinor; out.reconciledDifferenceMinor = s.closing.countedMinor - (s.closing.expectedMinor + post.netMinor);
  }
  out.adjustments = await CashAdjustment.find({ shift: s._id }).sort({ createdAt: 1 }).lean();
  return PC.expand(out);
}
/** Blind-safe: the cashier may preview their own expected figures (the PDF does not ask for a blind count). */
async function close(req, id, input, key) {
  const k = keyOf(req, key); const s = await CashierShift.findById(id); if (!s) throw notFound('Shift not found');
  const own = String(s.cashier) === String(req.user._id);
  if (own && !has(req, 'finance.cash.shift.close') && !has(req, 'finance.cash.shift.manage')) throw forbidden('You cannot close cashier shifts');
  if (!own && !has(req, 'finance.cash.shift.manage')) throw forbidden("Only a manager can close another cashier's shift");
  if (s.status === 'Closed') { if (s.closing?.closeKey === k) return { shift: s, replayed: true }; throw conflict('This shift is already closed'); }
  const d = parse(z.object({ countedAmount: z.union([z.string(), z.number()]), note: z.string().trim().max(400).optional().or(z.literal('')), denominations: z.record(z.string(), z.number().int().min(0)).optional() }), input);
  const countedMinor = toMinor(d.countedAmount, 'Counted cash', { allowZero: true });
  await proj.sync({ force: true }); const closedAt = new Date(); const calc = await compute(s, closedAt); const diff = countedMinor - calc.expectedMinor;
  const pendingAdj = await CashAdjustment.countDocuments({ shift: s._id, status: 'Pending' });
  const closing = { closedAt, closedBy: req.user._id, closedByName: req.user.name, countedMinor, expectedMinor: calc.expectedMinor, differenceMinor: diff, result: diff < 0 ? 'Shortage' : diff > 0 ? 'Excess' : 'Balanced',
    snapshot: { ...calc, pendingAdjustments: pendingAdj, counter: s.counterName, cashier: s.cashierName, openedAt: s.openedAt }, denominations: d.denominations, note: d.note || undefined, closeKey: k, syncedAt: new Date() };
  const won = await CashierShift.findOneAndUpdate({ _id: id, status: 'Open' }, { $set: { status: 'Closed', closing, closedByManager: !own }, $push: { history: hist(req, 'closed', `${closing.result} ${inr(Math.abs(diff))}`) } }, { new: true });
  if (!won) { const again = await CashierShift.findById(id); if (again?.closing?.closeKey === k) return { shift: again, replayed: true }; throw conflict('This shift was just closed by someone else'); }
  await audit(req, { action: 'update', module: 'Finance', entity: 'CashierShift', entityId: won._id, entityLabel: `${won.shiftNumber} closed: expected ${inr(calc.expectedMinor)}, counted ${inr(countedMinor)}, ${closing.result} ${inr(Math.abs(diff))}`, newValue: { closing: { ...closing, snapshot: undefined } } });
  await bus.publishAsync('finance.cashier.closed', { shift: String(won._id), shiftNumber: won.shiftNumber, businessDate: istDate(closedAt), result: closing.result, differenceMinor: diff, expectedMinor: calc.expectedMinor, countedMinor });
  if (diff !== 0) notify({ type: 'cash_mismatch', title: `Cash ${closing.result.toLowerCase()} at ${won.counterName}`, message: `${won.shiftNumber} ${won.cashierName}: ${inr(Math.abs(diff))} ${closing.result.toLowerCase()}`, link: '/finance/cash', severity: 'warning', permission: 'finance.cash.report.view' }).catch(() => {});
  return { shift: won, replayed: false };
}

/* ------------------------------------------------------------------ adjustments */
async function requestAdjustment(req, shiftId, input, key) {
  const k = keyOf(req, key); const ex = await CashAdjustment.findOne({ idempotencyKey: k }); if (ex) return { adjustment: ex, replayed: true };
  const s = await CashierShift.findById(shiftId); if (!s) throw notFound('Shift not found'); const own = String(s.cashier) === String(req.user._id);
  if (s.status === 'Open' && !(own && has(req, 'finance.cash.adjust.request')) && !has(req, 'finance.cash.shift.manage')) throw forbidden('You cannot adjust this shift');
  if (s.status === 'Closed' && !has(req, 'finance.cash.shift.manage')) throw forbidden('Only a manager can reconcile a closed shift');
  const d = parse(z.object({ direction: z.enum(['in', 'out']), amount: z.union([z.string(), z.number()]), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(400) }), input);
  const a = new CashAdjustment({ shift: s._id, direction: d.direction, amountMinor: toMinor(d.amount, 'Amount', { allowZero: false }), reason: d.reason, phase: s.status === 'Closed' ? 'post-close' : 'during-shift', requestedBy: req.user._id, requestedByName: req.user.name, idempotencyKey: k, history: [hist(req, 'requested', d.reason)] });
  try { a.adjustmentNumber = await Counter.next('CAJ', 4); await a.save(); } catch (e) { if (isDup(e)) { const again = await CashAdjustment.findOne({ idempotencyKey: k }); if (again) return { adjustment: again, replayed: true }; } throw e; }
  await audit(req, { action: 'create', module: 'Finance', entity: 'CashAdjustment', entityId: a._id, entityLabel: `${a.adjustmentNumber} ${d.direction} ${inr(a.amountMinor)} on ${s.shiftNumber}`, newValue: a, note: d.reason });
  notify({ type: 'cash_adjustment', title: 'Cash adjustment awaiting approval', message: `${s.shiftNumber}: ${d.direction === 'in' ? '+' : '-'}${inr(a.amountMinor)} - ${d.reason}`, link: '/finance/cash', severity: 'warning', permission: 'finance.cash.adjust.approve' }).catch(() => {});
  return { adjustment: a, replayed: false };
}
async function decideAdjustment(req, id, approve, note) {
  if (!approve && (!note || String(note).trim().length < 3)) throw bad('A rejection reason is required');
  const cur = await CashAdjustment.findById(id); if (!cur) throw notFound('Adjustment not found'); const s = await CashierShift.findById(cur.shift).select('status');
  const a = await CashAdjustment.findOneAndUpdate({ _id: id, status: 'Pending' }, { $set: { status: approve ? 'Approved' : 'Rejected', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: note || undefined, ...(approve && s?.status === 'Closed' ? { phase: 'post-close' } : {}) }, $push: { history: hist(req, approve ? 'approved' : 'rejected', note) } }, { new: true });
  if (!a) throw conflict('This adjustment has already been decided');
  await audit(req, { action: approve ? 'approve' : 'reject', module: 'Finance', entity: 'CashAdjustment', entityId: a._id, entityLabel: `${a.adjustmentNumber} ${a.status}`, note }); return a;
}

/* ------------------------------------------------------------------ reports */
function shiftRow(s) { const c = s.closing; return { _id: s._id, shiftNumber: s.shiftNumber, counter: s.counterName, counterCode: s.counterCode, cashier: s.cashierName, cashierId: s.cashier, label: s.label, status: s.status, openedAt: s.openedAt, businessDate: s.businessDate, openingMinor: s.openingMinor,
  closedAt: c?.closedAt, closedBy: c?.closedByName, expectedMinor: c?.expectedMinor, countedMinor: c?.countedMinor, differenceMinor: c?.differenceMinor, result: c?.result, closedByManager: s.closedByManager }; }
async function listShifts(req, q = {}) {
  const f = {}; const all = has(req, 'finance.cash.shift.manage') || has(req, 'finance.cash.report.view'); if (!all) f.cashier = req.user._id; else if (q.cashier) f.cashier = q.cashier;
  if (q.counter) f.counter = q.counter; if (q.status) f.status = q.status;
  if (q.from || q.to) { const p = period(q); f.businessDate = { $gte: p.from, $lte: p.to }; }
  const rows = (await CashierShift.find(f).sort({ openedAt: -1 }).limit(500).lean()).map(shiftRow);
  return PC.expand({ rows, mine: await CashierShift.findOne({ cashier: req.user._id, status: 'Open' }).select('_id').lean().then((x) => x?._id || null) });
}
/** Closing report: cashier-wise, counter-wise, date-wise, shortage / excess, unclosed, history. */
async function closingReport(req, q = {}) {
  const all = has(req, 'finance.cash.shift.manage') || has(req, 'finance.cash.report.view'); if (!all) throw forbidden('You cannot view the closing reports');
  const p = period(q); const f = { businessDate: { $gte: p.from, $lte: p.to } }; if (q.counter) f.counter = q.counter; if (q.cashier) f.cashier = q.cashier;
  const shifts = await CashierShift.find(f).sort({ openedAt: -1 }).lean(); const closed = shifts.filter((s) => s.status === 'Closed'); const open = shifts.filter((s) => s.status === 'Open');
  const post = await CashAdjustment.aggregate([{ $match: { shift: { $in: closed.map((s) => s._id) }, status: 'Approved', phase: 'post-close' } }, { $group: { _id: '$shift', v: { $sum: { $cond: [{ $eq: ['$direction', 'in'] }, '$amountMinor', { $multiply: ['$amountMinor', -1] }] } } } }]); const pm = Object.fromEntries(post.map((x) => [String(x._id), x.v]));
  const mk = (arr, keyFn) => { const o = {}; for (const s of arr) { const k = keyFn(s); const g = (o[k] ||= { key: k, shifts: 0, expectedMinor: 0, countedMinor: 0, shortageMinor: 0, excessMinor: 0, netDifferenceMinor: 0 }); const d = s.closing.differenceMinor; g.shifts += 1; g.expectedMinor += s.closing.expectedMinor; g.countedMinor += s.closing.countedMinor; g.netDifferenceMinor += d; if (d < 0) g.shortageMinor += -d; if (d > 0) g.excessMinor += d; } return Object.values(o); };
  const rows = closed.map((s) => ({ ...shiftRow(s), reconciledDifferenceMinor: s.closing.countedMinor - (s.closing.expectedMinor + (pm[String(s._id)] || 0)), postCloseAdjustmentsMinor: pm[String(s._id)] || 0 }));
  const unattributed = await unattributedCash(p);
  return PC.expand({ period: { from: p.from, to: p.to }, rows, byCashier: mk(closed, (s) => s.cashierName), byCounter: mk(closed, (s) => s.counterName), byDate: mk(closed, (s) => s.businessDate).sort((a, b) => a.key.localeCompare(b.key)),
    mismatches: rows.filter((r) => r.differenceMinor !== 0), unclosed: open.map(shiftRow), unattributedCash: unattributed,
    totals: { shifts: closed.length, shortageMinor: sum(rows.filter((r) => r.differenceMinor < 0).map((r) => ({ v: -r.differenceMinor })), 'v'), excessMinor: sum(rows.filter((r) => r.differenceMinor > 0).map((r) => ({ v: r.differenceMinor })), 'v'), netDifferenceMinor: sum(rows, 'differenceMinor') },
    limitation: 'Cash is attributed to a shift by recorder + time (the source records hold no counter or shift). Cash recorded by someone without an open shift is listed as unattributed, never guessed.' });
}
async function unattributedCash(p) {
  await proj.ensureFresh();
  const cash = await FinanceTxn.find({ methodClass: 'cash', occurredAt: { $gte: p.start, $lte: p.end } }).select('sourceRef kind direction amountMinor label actor actorName occurredAt').lean();
  const shifts = await CashierShift.find({ openedAt: { $lte: p.end }, $or: [{ status: 'Open' }, { 'closing.closedAt': { $gte: p.start } }] }).select('cashier openedAt closing.closedAt status').lean();
  const rows = cash.filter((t) => !shifts.some((s) => String(s.cashier) === String(t.actor) && t.occurredAt >= s.openedAt && t.occurredAt <= (s.closing?.closedAt || new Date(8.64e15))));
  return { count: rows.length, inMinor: sum(rows.filter((r) => r.direction === 'in'), 'amountMinor'), outMinor: sum(rows.filter((r) => r.direction === 'out'), 'amountMinor'), rows: rows.slice(0, 200) };
}
/** Stable read-only summary for Phase 13 / the Owner Dashboard. */
async function closingStatus(date) {
  ymd(date, 'Date'); const f = { businessDate: date }; const shifts = await CashierShift.find(f).lean();
  const stillOpen = await CashierShift.find({ status: 'Open', openedAt: { $lte: endOf(date) } }).lean(); const closedOn = (await CashierShift.find({ 'closing.closedAt': { $gte: startOf(date), $lte: endOf(date) } }).lean());
  const closed = closedOn; const mism = closed.filter((s) => s.closing.differenceMinor !== 0);
  return PC.expand({ date, shiftsOpenedOnDate: shifts.length, shiftsClosedOnDate: closed.length, openShifts: stillOpen.map(shiftRow), allClosed: stillOpen.length === 0, countersWithOpenShift: [...new Set(stillOpen.map((s) => s.counterName))],
    mismatch: { shifts: mism.length, shortageMinor: sum(mism.filter((s) => s.closing.differenceMinor < 0).map((s) => ({ v: -s.closing.differenceMinor })), 'v'), excessMinor: sum(mism.filter((s) => s.closing.differenceMinor > 0).map((s) => ({ v: s.closing.differenceMinor })), 'v'), netMinor: sum(mism.map((s) => ({ v: s.closing.differenceMinor })), 'v') },
    closings: closed.map((s) => ({ ...shiftRow(s), reference: s.shiftNumber })) });
}
module.exports = { listCounters, saveCounter, openShift, close, detail, listShifts, requestAdjustment, decideAdjustment, closingReport, closingStatus, compute, unattributedCash, startOf, endOf, User };
