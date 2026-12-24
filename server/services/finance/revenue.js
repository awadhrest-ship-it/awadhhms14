/**
 * Module 12.1 - revenue, payments & pending payments (READ ONLY over the operational records + the FinanceTxn projection).
 * Four different things are reported separately and never mixed:
 *   collected  = money actually received (guest folio payments + restaurant bill payments)        <- "revenue" on the cash basis documented in the README
 *   refunded   = refunds that were EXECUTED (approved-but-not-paid-out refunds are not money movement)
 *   charges    = what was raised (folio room / extra-bed / room-service / tax charges; direct restaurant bills) - NOT cash
 *   outstanding= what is still owed (folio balances, restaurant bill balances, corporate / agent receivables)
 * Room-service charges are folio CHARGES; they become money only when the guest pays the folio (one guest-receipt). The restaurant bill that was posted to a
 * room is excluded from the direct-restaurant charges so the same sale is never counted twice.
 */
const { FinanceTxn, Folio, RestaurantBill, BarOrder, RefundLedger, ReceivableLink, ReceivableSettlement, Refund } = require('../../models');
const { period, sum, addTo, istDate, financeSettings, PC } = require('./core');
const M = require('../restaurant/money');
const proj = require('./projection');
const { escapeRegex } = require('../../utils/wrap');

const RECEIPT_KINDS = ['guest-receipt', 'restaurant-receipt', 'banquet-receipt'];
const weekStart = (d) => { const t = new Date(`${d}T00:00:00Z`); const wd = (t.getUTCDay() + 6) % 7; return new Date(t.getTime() - wd * 864e5).toISOString().slice(0, 10); };

async function collected(p, department) {
  const match = { businessDate: { $gte: p.from, $lte: p.to }, kind: { $in: [...RECEIPT_KINDS, 'refund'] } }; if (department) match.department = department;
  return FinanceTxn.find(match).select('kind amountMinor department method methodClass businessDate advance').lean();
}
function rollup(rows) {
  const out = { collectedMinor: 0, refundedMinor: 0, netMinor: 0, byDepartment: {}, byMethod: {}, daily: {}, advancesMinor: 0 };
  for (const r of rows) {
    const isRef = r.kind === 'refund'; const v = r.amountMinor; const dep = r.department || 'Unassigned'; const m = r.method || 'Unspecified';
    const d = (out.daily[r.businessDate] ||= { date: r.businessDate, collectedMinor: 0, refundedMinor: 0, netMinor: 0 });
    const bd = (out.byDepartment[dep] ||= { department: dep, collectedMinor: 0, refundedMinor: 0, netMinor: 0 });
    const bm = (out.byMethod[m] ||= { method: m, methodClass: r.methodClass, collectedMinor: 0, refundedMinor: 0, netMinor: 0 });
    if (isRef) { out.refundedMinor += v; d.refundedMinor += v; bd.refundedMinor += v; bm.refundedMinor += v; d.netMinor -= v; bd.netMinor -= v; bm.netMinor -= v; }
    else { out.collectedMinor += v; d.collectedMinor += v; bd.collectedMinor += v; bm.collectedMinor += v; d.netMinor += v; bd.netMinor += v; bm.netMinor += v; if (r.advance) out.advancesMinor += v; }
  }
  out.netMinor = out.collectedMinor - out.refundedMinor;
  return out;
}
const group = (daily, keyFn) => { const o = {}; for (const d of daily) { const k = keyFn(d.date); const g = (o[k] ||= { period: k, collectedMinor: 0, refundedMinor: 0, netMinor: 0 }); g.collectedMinor += d.collectedMinor; g.refundedMinor += d.refundedMinor; g.netMinor += d.netMinor; } return Object.values(o).sort((a, b) => a.period.localeCompare(b.period)); };

/** Charges raised in the period (NOT cash). */
async function chargesRaised(p, department) {
  const out = { folio: { byType: {}, totalMinor: 0 }, restaurantDirect: { totalMinor: 0, bills: 0, postedToRoomExcluded: 0 }, bar: { servedOrders: 0, totalMinor: 0, billed: false, note: 'Bar billing destination is not decided (PDF Q28): bar sales are recorded but not billed, so they are not counted as charges or revenue.' } };
  if (!department || department === 'Front Office') {
    const folios = await Folio.find({ 'charges.date': { $gte: p.start, $lte: p.end } }).select('charges').lean();
    for (const f of folios) for (const c of f.charges) { if (c.date >= p.start && c.date <= p.end) { const m = M.toMinor(c.amount); addTo(out.folio.byType, c.type || 'Other', m); out.folio.totalMinor += m; } }
  }
  if (!department || department === 'Restaurant') {
    const bills = await RestaurantBill.find({ status: 'Final', finalisedAt: { $gte: p.start, $lte: p.end } }).select('totalMinor settlement posting.state').lean();
    for (const b of bills) { if (b.settlement === 'Posted to Room' || ['Posted', 'Posting'].includes(b.posting?.state)) { out.restaurantDirect.postedToRoomExcluded += b.totalMinor; continue; } if (b.settlement === 'No charge') continue; out.restaurantDirect.totalMinor += b.totalMinor; out.restaurantDirect.bills += 1; }
  }
  if (!department || department === 'Bar') {
    const o = await BarOrder.find({ status: 'Served', servedAt: { $gte: p.start, $lte: p.end } }).select('total').lean();
    out.bar.servedOrders = o.length; out.bar.totalMinor = o.reduce((s, x) => s + M.toMinor(x.total || 0), 0);
  }
  return out;
}

/** Money still owed. Receivable-linked folio balances are shown as receivables, not as guest balances (no double counting). */
async function outstanding(department) {
  const out = { guestFolioMinor: 0, guestFolios: 0, restaurantBillsMinor: 0, restaurantBills: 0, receivablesMinor: 0, receivableLinks: 0 };
  const sets = await ReceivableSettlement.aggregate([{ $group: { _id: '$link', v: { $sum: '$amountMinor' } } }]); const got = Object.fromEntries(sets.map((s) => [String(s._id), s.v]));
  const linkMap = {}; const linksFull = await ReceivableLink.find({ status: 'Open' }).select('folio billedMinor').lean();
  for (const l of linksFull) { const o = Math.max(0, l.billedMinor - (got[String(l._id)] || 0)); linkMap[String(l.folio)] = o; out.receivablesMinor += o; if (o > 0) out.receivableLinks += 1; }
  if (!department || department === 'Front Office') {
    const folios = await Folio.find({ outstanding: { $gt: 0.009 } }).select('outstanding').lean();
    for (const f of folios) { const m = Math.max(0, M.toMinor(f.outstanding) - (linkMap[String(f._id)] || 0)); if (m > 0) { out.guestFolioMinor += m; out.guestFolios += 1; } }
  }
  if (!department || department === 'Restaurant') {
    const bills = await RestaurantBill.find({ status: 'Final', settlement: { $in: ['Unsettled', 'Part-paid'] }, balanceMinor: { $gt: 0 } }).select('balanceMinor').lean();
    out.restaurantBillsMinor = bills.reduce((s, b) => s + b.balanceMinor, 0); out.restaurantBills = bills.length;
  }
  return out;
}

async function refundsPending(p) {
  const rows = await Refund.find({ status: { $in: ['Pending Approval', 'Approved'] } }).select('status amountMinor').lean();
  return { pendingApprovalMinor: sum(rows.filter((r) => r.status === 'Pending Approval'), 'amountMinor'), pendingApprovalCount: rows.filter((r) => r.status === 'Pending Approval').length, approvedNotPaidMinor: sum(rows.filter((r) => r.status === 'Approved'), 'amountMinor'), approvedNotPaidCount: rows.filter((r) => r.status === 'Approved').length };
}

async function overview(req, q = {}) {
  await proj.ensureFresh(); const p = period(q); const department = q.department || undefined; const s = await financeSettings();
  const rows = await collected(p, department); const r = rollup(rows); const daily = Object.values(r.daily).sort((a, b) => a.date.localeCompare(b.date));
  const [charges, owed, rp] = await Promise.all([chargesRaised(p, department), outstanding(department), refundsPending(p)]);
  const classes = {}; Object.values(r.byMethod).forEach((m) => { classes[m.methodClass] = (classes[m.methodClass] || 0) + m.netMinor; });
  return PC.expand({
    period: { from: p.from, to: p.to }, department: department || null, basis: 'cash',
    basisNote: 'Revenue is shown on a CASH basis (money actually received, less refunds actually paid out) until the hotel confirms its accounting rules. Charges raised and amounts outstanding are shown separately and are never labelled as collected revenue.',
    totals: { collectedMinor: r.collectedMinor, refundedMinor: r.refundedMinor, netCollectionsMinor: r.netMinor, advancesIncludedMinor: r.advancesMinor },
    byDepartment: Object.values(r.byDepartment).sort((a, b) => b.netMinor - a.netMinor), byMethod: Object.values(r.byMethod).sort((a, b) => b.netMinor - a.netMinor), byMethodClass: classes,
    methodClassesConfigured: !!s.methodClassesConfigured,
    daily, weekly: group(daily, weekStart), monthly: group(daily, (d) => d.slice(0, 7)),
    chargesRaised: charges, outstanding: owed, refunds: rp,
    notes: ['Guest folio receipts include room-service charges settled by the guest; the restaurant bill that was posted to the room is not counted again.', 'Bar sales are not revenue yet: the hotel has not decided where bar sales are billed.'],
  });
}

/** Payments & receipts list (guest folio payments + restaurant payments) with refund state. */
async function payments(req, q = {}) {
  await proj.ensureFresh(); const p = period(q); const f = { businessDate: { $gte: p.from, $lte: p.to }, kind: { $in: RECEIPT_KINDS } };
  if (q.department) f.department = q.department; if (q.method) f.method = q.method; if (q.kind) f.kind = q.kind;
  if (q.search) { const re = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ reference: re }, { label: re }, { actorName: re }, { method: re }]; }
  const page = Math.max(1, parseInt(q.page, 10) || 1); const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || 50));
  const [rows, total, agg] = await Promise.all([FinanceTxn.find(f).sort({ occurredAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), FinanceTxn.countDocuments(f), FinanceTxn.aggregate([{ $match: f }, { $group: { _id: null, v: { $sum: '$amountMinor' } } }])]);
  const led = await RefundLedger.find({ sourceRef: { $in: rows.map((r) => r.sourceRef) } }).lean(); const lm = Object.fromEntries(led.map((l) => [l.sourceRef, l]));
  return PC.expand({ rows: rows.map((r) => ({ ...r, refundReservedMinor: lm[r.sourceRef]?.reservedMinor || 0, refundExecutedMinor: lm[r.sourceRef]?.executedMinor || 0, refundableMinor: r.amountMinor - (lm[r.sourceRef]?.reservedMinor || 0) })), total, page, limit, totalMinor: agg[0]?.v || 0, period: { from: p.from, to: p.to } });
}

/** Everything still to be collected, one list. */
async function pending(req, q = {}) {
  const out = []; const linksFull = await ReceivableLink.find({ status: 'Open' }).lean(); const sets = await ReceivableSettlement.aggregate([{ $group: { _id: '$link', v: { $sum: '$amountMinor' } } }]); const got = Object.fromEntries(sets.map((s) => [String(s._id), s.v])); const linkMap = {};
  for (const l of linksFull) { const o = Math.max(0, l.billedMinor - (got[String(l._id)] || 0)); linkMap[String(l.folio)] = o; if (o > 0) out.push({ type: l.partyType === 'corporate' ? 'Corporate receivable' : 'Travel-agent receivable', ref: l.linkNumber, party: l.partyName, subject: `${l.folioNumber || ''} ${l.guestName || ''}`.trim(), outstandingMinor: o, since: l.billedDate, id: String(l._id), route: '/finance/receivables' }); }
  if (!q.type || q.type === 'guest') {
    const folios = await Folio.find({ outstanding: { $gt: 0.009 } }).populate('guest', 'firstName lastName').populate('room', 'number').lean();
    for (const f of folios) { const m = Math.max(0, M.toMinor(f.outstanding) - (linkMap[String(f._id)] || 0)); if (m > 0) out.push({ type: 'Guest folio', ref: f.folioNumber, party: f.guest ? `${f.guest.firstName} ${f.guest.lastName || ''}`.trim() : '', subject: f.room?.number ? `Room ${f.room.number}` : '', status: f.status, outstandingMinor: m, since: f.createdAt, id: String(f._id), route: `/bills/${f._id}` }); }
  }
  if (!q.type || q.type === 'restaurant') {
    const bills = await RestaurantBill.find({ status: 'Final', settlement: { $in: ['Unsettled', 'Part-paid'] }, balanceMinor: { $gt: 0 } }).select('billNumber guest orderType balanceMinor finalisedAt').lean();
    for (const b of bills) out.push({ type: 'Restaurant bill', ref: b.billNumber, party: b.guest?.name || '', subject: b.orderType, outstandingMinor: b.balanceMinor, since: b.finalisedAt, id: String(b._id), route: `/restaurant/bills/${b._id}` });
  }
  const rows = out.sort((a, b) => new Date(a.since) - new Date(b.since));
  const byType = {}; rows.forEach((r) => addTo(byType, r.type, r.outstandingMinor));
  return PC.expand({ rows, totalMinor: sum(rows, 'outstandingMinor'), byType: Object.entries(byType).map(([type, outstandingMinor]) => ({ type, outstandingMinor })) });
}

/** Revenue / payment summary for ONE hotel business date - the stable shape Phase 13 (Night Audit) and the future Owner Dashboard read. */
async function daySummary(date) {
  await proj.sync({ force: true }); const p = period({ from: date, to: date }); const rows = await collected(p); const r = rollup(rows);
  const out = await FinanceTxn.find({ businessDate: date, direction: 'out', kind: { $in: ['vendor-payment', 'expense'] } }).select('kind amountMinor department methodClass').lean();
  return PC.expand({ date, currency: 'INR', basis: 'cash', receivedMinor: r.collectedMinor, refundedMinor: r.refundedMinor, netCollectionsMinor: r.netMinor, byDepartment: Object.values(r.byDepartment), byMethod: Object.values(r.byMethod),
    paidOut: { vendorPaymentsMinor: sum(out.filter((x) => x.kind === 'vendor-payment'), 'amountMinor'), expensesMinor: sum(out.filter((x) => x.kind === 'expense'), 'amountMinor') } });
}

module.exports = { overview, payments, pending, daySummary, collected, rollup, outstanding, chargesRaised, RECEIPT_KINDS, weekStart, istDate };
