/**
 * Phase 13 verifications. All four are READ-ONLY with respect to their source modules: they never change a room status, reservation, payment, cashier declaration,
 * refund or department closing. Findings are returned as `discrepancies` (see workflow.js, which persists them for traceability).
 */
const { Room, Reservation, Folio, Payment, FinanceTxn, Refund, RefundLedger, CashierShift, CashAdjustment, BarShift } = require('../../models');
const F = require('../finance');
const restaurantClosing = require('../restaurant/closing');
const M = require('../restaurant/money');
const { SELLABLE_STATUSES } = require('../../config/permissions');
const { fmt } = require('../../utils/dates');
const { windowOf, dateIn } = require('./core');

const d = (kind, code, severity, message, extra = {}) => ({ kind, code, severity, message, entity: extra.entity || '', links: extra.links || {}, detail: extra.detail });
const mn = (v) => M.toMinor(v || 0);
const personName = (g) => (g ? `${g.firstName || ''} ${g.lastName || ''}`.trim() : '');

/* ------------------------------------------------------------------ occupancy (Phase 2 room status x Phase 3 reservations) */
async function occupancy(date, tz) {
  const rooms = await Room.find({ active: true }).lean();
  const inHouse = await Reservation.find({ status: 'Checked In' }).populate('guest', 'firstName lastName').lean();
  const lastOut = await Reservation.find({ status: 'Checked Out', room: { $in: rooms.filter((r) => r.status === 'Occupied').map((r) => r._id) } }).sort({ checkedOutAt: -1 }).populate('guest', 'firstName lastName').lean();
  const folios = await Folio.find({ reservation: { $in: inHouse.map((r) => r._id) } }).select('reservation room').lean();
  const folioOf = new Map(folios.map((f) => [String(f.reservation), f]));
  const byRoom = new Map(); inHouse.forEach((r) => { if (r.room) { const k = String(r.room); byRoom.set(k, [...(byRoom.get(k) || []), r]); } });
  const lastOutOf = new Map(); lastOut.forEach((r) => { const k = String(r.room); if (!lastOutOf.has(k)) lastOutOf.set(k, r); });
  const D = []; const roomNo = new Map(rooms.map((r) => [String(r._id), r.roomNumber]));

  for (const room of rooms) {
    const active = byRoom.get(String(room._id)) || [];
    const links = { room: room._id };
    if (active.length > 1) D.push(d('occupancy', 'MULTIPLE_ACTIVE_RESERVATIONS', 'critical', `Room ${room.roomNumber} has ${active.length} checked-in reservations (${active.map((r) => r.reservationNumber).join(', ')})`, { entity: String(room._id), links: { ...links, reservation: active[0]._id }, detail: { reservations: active.map((r) => r.reservationNumber) } }));
    if (room.status === 'Occupied' && !active.length) {
      const prev = lastOutOf.get(String(room._id));
      if (prev) D.push(d('occupancy', 'CHECKED_OUT_ROOM_STILL_OCCUPIED', 'critical', `Room ${room.roomNumber} is marked Occupied but its latest reservation ${prev.reservationNumber} is already checked out`, { entity: String(room._id), links: { ...links, reservation: prev._id } }));
      else D.push(d('occupancy', 'OCCUPIED_WITHOUT_RESERVATION', 'critical', `Room ${room.roomNumber} is marked Occupied but has no checked-in reservation`, { entity: String(room._id), links }));
    }
    if (active.length && room.status !== 'Occupied') D.push(d('occupancy', 'CHECKED_IN_ROOM_NOT_OCCUPIED', 'critical', `Room ${room.roomNumber} holds checked-in reservation ${active[0].reservationNumber} but its status is "${room.status}"`, { entity: String(room._id), links: { ...links, reservation: active[0]._id }, detail: { status: room.status } }));
    if ((room.blocked || room.outOfOrder) && SELLABLE_STATUSES.includes(room.status)) D.push(d('occupancy', 'AVAILABLE_DESPITE_HOLD', 'warning', `Room ${room.roomNumber} shows "${room.status}" although it is ${room.outOfOrder ? 'out of order' : 'blocked'}`, { entity: String(room._id), links, detail: { blocked: room.blocked, outOfOrder: room.outOfOrder } }));
  }
  for (const r of inHouse) {
    const links = { reservation: r._id, room: r.room };
    if (!r.room) D.push(d('occupancy', 'CHECKED_IN_NO_ROOM', 'critical', `Checked-in reservation ${r.reservationNumber} has no room assigned`, { entity: String(r._id), links }));
    else if (!roomNo.has(String(r.room))) D.push(d('occupancy', 'CHECKED_IN_ROOM_INACTIVE', 'warning', `Checked-in reservation ${r.reservationNumber} is assigned to a room that is not active`, { entity: String(r._id), links }));
    const f = folioOf.get(String(r._id));
    if (f && r.room && f.room && String(f.room) !== String(r.room)) D.push(d('occupancy', 'FOLIO_ROOM_MISMATCH', 'warning', `Reservation ${r.reservationNumber} is in a different room than its folio records`, { entity: String(r._id), links: { ...links, folio: f._id } }));
    if (fmt(r.checkOut) <= date) D.push(d('occupancy', 'STAY_PAST_CHECKOUT_DATE', 'warning', `Reservation ${r.reservationNumber} is still checked in on ${date}; the booked check-out date was ${fmt(r.checkOut)}`, { entity: String(r._id), links }));
  }
  const counts = {}; rooms.forEach((r) => { counts[r.status] = (counts[r.status] || 0) + 1; });
  const expected = inHouse.filter((r) => !r.checkedInAt || dateIn(r.checkedInAt, tz) <= date);
  const reserved = await Reservation.countDocuments({ status: 'Confirmed', checkIn: { $lte: new Date(`${date}T00:00:00Z`) }, checkOut: { $gt: new Date(`${date}T00:00:00Z`) } });
  return { summary: { totalRooms: rooms.length, byStatus: counts, occupiedRooms: counts.Occupied || 0, vacantClean: (counts['Vacant & Clean'] || 0) + (counts.Available || 0), vacantDirty: counts['Vacant & Dirty'] || 0, reservedRooms: counts.Reserved || 0,
      blockedRooms: rooms.filter((r) => r.blocked).length, outOfOrderRooms: rooms.filter((r) => r.outOfOrder).length, checkedInGuests: inHouse.length, expectedInHouse: expected.length, confirmedArrivalsStillExpected: reserved },
    rows: inHouse.map((r) => ({ reservation: r._id, reservationNumber: r.reservationNumber, room: r.room, roomNumber: roomNo.get(String(r.room)), guestName: personName(r.guest), checkIn: fmt(r.checkIn), checkOut: fmt(r.checkOut), roomStatus: rooms.find((x) => String(x._id) === String(r.room))?.status })),
    discrepancies: D };
}

/* ------------------------------------------------------------------ cashier closing (Phase 12 owns it: we consume ITS server-side result and never recompute expected cash) */
async function cashier(date, tz) {
  const status = await F.cash.closingStatus(date);                         // Phase 12's own calculation
  const w = windowOf(date, tz);
  const shifts = await CashierShift.find({ $or: [{ businessDate: date }, { 'closing.closedAt': { $gte: w.start, $lte: w.end } }, { status: 'Open' }] }).lean();
  const pend = await CashAdjustment.find({ shift: { $in: shifts.map((s) => s._id) }, status: 'Pending' }).lean();
  const pendBy = new Map(); pend.forEach((a) => pendBy.set(String(a.shift), [...(pendBy.get(String(a.shift)) || []), a]));
  const post = await CashAdjustment.find({ shift: { $in: shifts.map((s) => s._id) }, phase: 'post-close', status: 'Approved' }).lean();
  const D = []; const rows = [];
  for (const s of shifts) {
    const c = s.closing || {}; const links = { shift: s._id };
    const row = { id: s._id, shiftNumber: s.shiftNumber, cashier: s.cashierName, counter: s.counterName, label: s.label, businessDate: s.businessDate, openedAt: s.openedAt, status: s.status,
      openingMinor: s.openingMinor, expectedMinor: c.expectedMinor, countedMinor: c.countedMinor, differenceMinor: c.differenceMinor, result: c.result, closedAt: c.closedAt, closedBy: c.closedByName, closedByManager: s.closedByManager,
      pendingAdjustments: (pendBy.get(String(s._id)) || []).length, postCloseAdjustments: post.filter((a) => String(a.shift) === String(s._id)).length };
    rows.push(row);
    if (s.status === 'Open') D.push(d('cashier', 'CASHIER_SHIFT_OPEN', 'warning', `Cashier shift ${s.shiftNumber} (${s.cashierName}, ${s.counterName}) is still open`, { entity: String(s._id), links }));
    else if (c.differenceMinor) D.push(d('cashier', c.differenceMinor < 0 ? 'CASH_SHORTAGE' : 'CASH_EXCESS', 'warning', `Shift ${s.shiftNumber} (${s.cashierName}) closed with a cash ${c.differenceMinor < 0 ? 'shortage' : 'excess'} of ${M.fromMinor(Math.abs(c.differenceMinor)).toFixed(2)}`, { entity: String(s._id), links, detail: { differenceMinor: c.differenceMinor, expectedMinor: c.expectedMinor, countedMinor: c.countedMinor } }));
    if (row.pendingAdjustments) D.push(d('cashier', 'CASH_ADJUSTMENT_PENDING', 'warning', `Shift ${s.shiftNumber} has ${row.pendingAdjustments} cash adjustment(s) awaiting approval`, { entity: `${s._id}:adj`, links }));
  }
  let unattributed = { count: 0, inMinor: 0, outMinor: 0 };
  try { const u = await F.cash.unattributedCash({ start: w.start, end: w.end }); unattributed = { count: u.count, inMinor: u.inMinor, outMinor: u.outMinor }; if (u.count) D.push(d('cashier', 'CASH_OUTSIDE_SHIFT', 'info', `${u.count} cash transaction(s) on ${date} happened outside any cashier shift`, { entity: `unattributed:${date}`, detail: unattributed })); } catch { /* informational */ }
  if (!rows.length) D.push(d('cashier', 'NO_CASHIER_SHIFT_RECORDS', 'info', `No cashier shift record exists for ${date}. This is shown as-is; whether it must exist is not confirmed.`, { entity: `none:${date}` }));
  return { summary: { date, shiftsOnDate: rows.filter((r) => r.businessDate === date || (r.closedAt && r.closedAt >= w.start && r.closedAt <= w.end)).length, closed: rows.filter((r) => r.status === 'Closed').length, open: rows.filter((r) => r.status === 'Open').length,
      withMismatch: rows.filter((r) => r.status === 'Closed' && r.differenceMinor).length, shortageMinor: rows.filter((r) => r.differenceMinor < 0).reduce((a, r) => a - r.differenceMinor, 0), excessMinor: rows.filter((r) => r.differenceMinor > 0).reduce((a, r) => a + r.differenceMinor, 0),
      pendingAdjustments: pend.length, unattributed, allClosed: status.allClosed, phase12Status: { mismatch: status.mismatch, allClosed: status.allClosed } }, rows, discrepancies: D };
}

/* ------------------------------------------------------------------ payments (Phase 3 payments x Phase 12 finance projection) */
async function payments(date, tz) {
  await F.projection.ensureFresh();                                        // the Phase 12 read model syncs from the source records (same as every Phase 12 report)
  const w = windowOf(date, tz);
  const pays = await Payment.find({ receivedAt: { $gte: w.start, $lte: w.end } }).populate('guest', 'firstName lastName').populate('folio', 'folioNumber reservation status').lean();
  const txns = await FinanceTxn.find({ sourceRef: { $in: pays.map((p) => `gp:${p._id}`) } }).lean(); const tm = new Map(txns.map((t) => [t.sourceRef, t]));
  const D = []; const byMethod = {}; let totalMinor = 0;
  for (const p of pays) {
    const links = { payment: p._id, folio: p.folio?._id || p.folio, reservation: p.reservation };
    totalMinor += mn(p.amount); byMethod[p.method] = (byMethod[p.method] || 0) + mn(p.amount);
    if (!p.folio?._id) { D.push(d('payments', 'PAYMENT_FOLIO_MISSING', 'critical', `Payment ${p.reference || p._id} (${M.fromMinor(mn(p.amount)).toFixed(2)}) is not linked to an existing guest folio`, { entity: String(p._id), links })); continue; }
    if (p.reservation && p.folio.reservation && String(p.reservation) !== String(p.folio.reservation)) D.push(d('payments', 'PAYMENT_ALLOCATION_MISMATCH', 'critical', `Payment ${p.reference || p._id} belongs to a different reservation than folio ${p.folio.folioNumber}`, { entity: String(p._id), links }));
    const t = tm.get(`gp:${p._id}`);
    if (!t) D.push(d('payments', 'PAYMENT_NOT_IN_FINANCE', 'warning', `Payment ${p.reference || p._id} (${p.method}) has no matching Phase 12 finance transaction`, { entity: String(p._id), links }));
    else if (t.amountMinor !== mn(p.amount)) D.push(d('payments', 'PAYMENT_AMOUNT_MISMATCH', 'critical', `Payment ${p.reference || p._id} is ${M.fromMinor(mn(p.amount)).toFixed(2)} but Phase 12 holds ${M.fromMinor(t.amountMinor).toFixed(2)}`, { entity: String(p._id), links, detail: { paymentMinor: mn(p.amount), financeMinor: t.amountMinor } }));
  }
  // finance guest receipts of the day that cannot be traced to a source payment
  const fin = await FinanceTxn.find({ kind: 'guest-receipt', occurredAt: { $gte: w.start, $lte: w.end } }).select('sourceRef sourceId amountMinor').lean();
  const known = new Set((await Payment.find({ _id: { $in: fin.map((t) => t.sourceId).filter(Boolean) } }).select('_id').lean()).map((x) => String(x._id)));
  for (const t of fin) if (!t.sourceId || !known.has(String(t.sourceId))) D.push(d('payments', 'TXN_SOURCE_MISSING', 'critical', `Finance transaction ${t.sourceRef} cannot be traced to a guest payment record`, { entity: t.sourceRef, detail: { amountMinor: t.amountMinor } }));

  // refunds executed that day (Phase 12 owns them; status consistency only)
  const refunds = await Refund.find({ $or: [{ 'execution.at': { $gte: w.start, $lte: w.end } }, { status: 'Executed', 'execution.at': { $exists: false } }] }).lean();
  const rtx = new Set((await FinanceTxn.find({ sourceRef: { $in: refunds.map((r) => `rf:${r._id}`) } }).select('sourceRef').lean()).map((x) => x.sourceRef));
  const ledgers = new Map((await RefundLedger.find({ sourceRef: { $in: refunds.map((r) => r.sourceRef) } }).lean()).map((l) => [l.sourceRef, l]));
  let refundMinor = 0;
  for (const r of refunds) {
    if (r.status === 'Executed') refundMinor += r.amountMinor;
    const links = { refund: r._id };
    if (r.status === 'Executed' && !r.execution?.at) D.push(d('payments', 'REFUND_STATUS_INCONSISTENT', 'critical', `Refund ${r.refundNumber} is Executed but records no payout`, { entity: String(r._id), links }));
    if (r.status === 'Executed' && !rtx.has(`rf:${r._id}`)) D.push(d('payments', 'REFUND_NOT_IN_FINANCE', 'warning', `Executed refund ${r.refundNumber} has no finance transaction`, { entity: String(r._id), links }));
    const l = ledgers.get(r.sourceRef);
    if (r.status === 'Executed' && l) { const sum = (await Refund.find({ sourceRef: r.sourceRef, status: 'Executed' }).select('amountMinor').lean()).reduce((a, x) => a + x.amountMinor, 0); if (sum !== l.executedMinor) D.push(d('payments', 'REFUND_LEDGER_MISMATCH', 'critical', `Refund ledger for ${r.sourceRef} (${l.executedMinor}) differs from executed refunds (${sum})`, { entity: `ledger:${r.sourceRef}`, links })); }
  }
  // folio arithmetic for every folio touched today and every open in-house folio (read-only; totals are NOT repaired here)
  const inHouse = await Reservation.find({ status: 'Checked In' }).select('folio reservationNumber').lean();
  const ids = [...new Set([...pays.map((p) => String(p.folio?._id || p.folio)), ...inHouse.map((r) => String(r.folio))].filter((x) => x && x !== 'undefined'))];
  const folios = await Folio.find({ _id: { $in: ids } }).populate({ path: 'guest', select: 'firstName lastName' }).lean();
  const sums = await Payment.aggregate([{ $match: { folio: { $in: folios.map((f) => f._id) } } }, { $group: { _id: '$folio', t: { $sum: '$amount' } } }]); const paid = new Map(sums.map((x) => [String(x._id), mn(x.t)]));
  let outstandingMinor = 0; const balances = [];
  for (const f of folios) {
    const ch = (f.charges || []).reduce((a, c) => a + mn(c.amount), 0), pd = paid.get(String(f._id)) || 0, out = ch - pd; const links = { folio: f._id, reservation: f.reservation };
    if (ch !== mn(f.totalCharges) || pd !== mn(f.totalPaid) || out !== mn(f.outstanding)) D.push(d('payments', 'FOLIO_TOTAL_MISMATCH', 'critical', `Folio ${f.folioNumber} stored totals differ from its charges and payments (charges ${M.fromMinor(ch).toFixed(2)} / paid ${M.fromMinor(pd).toFixed(2)} vs stored ${f.totalCharges} / ${f.totalPaid})`, { entity: String(f._id), links, detail: { chargesMinor: ch, paidMinor: pd, storedChargesMinor: mn(f.totalCharges), storedPaidMinor: mn(f.totalPaid) } }));
    if (f.status === 'Open' && out > 0) { outstandingMinor += out; balances.push({ folio: f._id, folioNumber: f.folioNumber, reservation: f.reservation, guestName: personName(f.guest), outstandingMinor: out }); }
  }
  balances.sort((a, b) => b.outstandingMinor - a.outstandingMinor);
  return { summary: { date, paymentCount: pays.length, totalMinor, byMethodMinor: byMethod, refundsExecutedMinor: refundMinor, refundCount: refunds.filter((r) => r.status === 'Executed').length, openFoliosChecked: folios.length, outstandingMinor, outstandingFolios: balances.length },
    rows: pays.map((p) => ({ id: p._id, amountMinor: mn(p.amount), method: p.method, kind: p.kind, reference: p.reference, receivedAt: p.receivedAt, folio: p.folio?._id, folioNumber: p.folio?.folioNumber, reservation: p.reservation, guestName: personName(p.guest), inFinance: tm.has(`gp:${p._id}`) })),
    balances: balances.slice(0, 100), discrepancies: D };
}

/* ------------------------------------------------------------------ department closings (restaurant 6.5, bar 8.5, cashier 12.3 - each stays owned by its module) */
async function closings(date, tz, cashierData) {
  const w = windowOf(date, tz); const items = []; const D = [];
  const rc = await restaurantClosing.statusFor(date);                      // Phase 6's own read-only boundary
  items.push({ source: 'Restaurant', owner: 'Phase 6 - Restaurant Daily Closing (6.5)', key: `restaurant:${date}`, status: rc.closed ? 'Completed' : 'Not recorded', ref: date, by: rc.closedBy, at: rc.closedAt, totals: rc.totals || null, note: rc.closed ? undefined : 'No restaurant daily closing record exists for this date' });
  if (!rc.closed) D.push(d('closings', 'RESTAURANT_CLOSING_MISSING', 'info', `No restaurant daily closing record for ${date}`, { entity: `restaurant:${date}` }));
  const shifts = await BarShift.find({ $or: [{ startedAt: { $gte: w.start, $lte: w.end } }, { endedAt: { $gte: w.start, $lte: w.end } }, { status: { $in: ['Open', 'Closing'] } }] }).sort({ startedAt: 1 }).lean();
  for (const s of shifts) {
    const done = s.status === 'Closed'; const v = s.closing?.linesWithVariance || 0;
    items.push({ source: 'Bar', owner: 'Phase 8 - Bartender Shift Closing (8.5)', key: `bar:${s._id}`, id: s._id, status: done ? (v ? 'Completed with variance' : 'Completed') : 'Pending', ref: s.shiftNumber, who: s.bartenderName, definition: s.definition, startedAt: s.startedAt, at: s.endedAt, by: s.closedByName,
      openingLines: s.opening?.length || 0, closingLines: s.closing?.lines?.length || 0, linesWithVariance: v, sales: s.closing?.sales, wastageRecords: s.closing?.wastage?.records || 0, breakageRecords: s.closing?.breakage?.records || 0, corrections: s.corrections?.length || 0, shiftStatus: s.status });
    if (!done) D.push(d('closings', 'BAR_SHIFT_NOT_CLOSED', 'warning', `Bar shift ${s.shiftNumber} (${s.bartenderName}) is ${s.status.toLowerCase()}`, { entity: `bar:${s._id}`, links: { shift: s._id } }));
    else if (v) D.push(d('closings', 'BAR_VARIANCE', 'warning', `Bar shift ${s.shiftNumber} closed with variance on ${v} stock line(s)`, { entity: `bar:${s._id}`, links: { shift: s._id }, detail: { linesWithVariance: v } }));
  }
  if (!shifts.length) { items.push({ source: 'Bar', owner: 'Phase 8 - Bartender Shift Closing (8.5)', key: `bar:none:${date}`, status: 'Not recorded', note: 'No bartender shift record exists for this date' }); D.push(d('closings', 'BAR_CLOSING_MISSING', 'info', `No bartender shift record for ${date}`, { entity: `bar:none:${date}` })); }
  const c = cashierData || await cashier(date, tz);
  for (const s of c.rows) items.push({ source: 'Cashier', owner: 'Phase 12 - Cashier Shift Closing (12.3)', key: `cashier:${s.id}`, id: s.id, status: s.status === 'Closed' ? (s.differenceMinor ? `Completed with ${s.result?.toLowerCase()}` : 'Completed') : 'Pending', ref: s.shiftNumber, who: s.cashier, counter: s.counter, at: s.closedAt, by: s.closedBy, differenceMinor: s.differenceMinor, pendingAdjustments: s.pendingAdjustments });
  if (!c.rows.length) items.push({ source: 'Cashier', owner: 'Phase 12 - Cashier Shift Closing (12.3)', key: `cashier:none:${date}`, status: 'Not recorded', note: 'No cashier shift record exists for this date' });
  const total = items.length, completed = items.filter((i) => /^Completed/.test(i.status)).length, pending = items.filter((i) => i.status === 'Pending').length, missing = items.filter((i) => i.status === 'Not recorded').length;
  return { summary: { date, total, completed, pending, notRecorded: missing, withDiscrepancy: items.filter((i) => /with/.test(i.status)).length, restaurantClosed: rc.closed, barShifts: shifts.length, barShiftsClosed: shifts.filter((s) => s.status === 'Closed').length, cashierShifts: c.rows.length, cashierShiftsClosed: c.rows.filter((r) => r.status === 'Closed').length }, items, discrepancies: D };
}

module.exports = { occupancy, cashier, payments, closings };
