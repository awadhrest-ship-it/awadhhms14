// Phase 13 - Night Audit & Daily Closing. Real MongoDB, real HTTP (same harness as phases 6-12). Run: MONGO_URI=mongodb://127.0.0.1:27017/awadh_test node --test tests/phase13.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot, ymd } = require('./helpers');
const M = require('../models');
const charges = require('../services/nightAudit/charges');
const V = require('../services/nightAudit/verify');
const { runMigrations } = require('../migrations');

let c; const key = () => ({ 'Idempotency-Key': `t-${crypto.randomUUID()}` });
const TODAY = () => ymd(0); const day = (iso) => new Date(`${iso}T00:00:00.000Z`);
const nl = (folio) => folio.charges.filter((x) => x.source === 'night-audit');
const folioOf = (resId) => M.Folio.findOne({ reservation: resId });
let guestId; const st = {};

async function book(room, nights, who = 'rec') {
  const body = { guest: guestId, room: room._id, checkIn: ymd(0), checkOut: ymd(nights), adults: 2, children: 0, source: 'Walk-in', advanceAmount: 0 };
  const r = await c.call(who, 'POST', '/reservations', body); assert.equal(r.status, 201, JSON.stringify(r)); return r.data;
}
const checkIn = async (r) => { const x = await c.call('rec', 'POST', `/reservations/${r._id}/check-in`, { idVerified: true, document: { type: 'Aadhaar', number: 'X1234' } }); assert.equal(x.status, 200, JSON.stringify(x)); return x.data; };
const used = new Set();
const roomByNo = async () => {            // a genuinely free room (the seeded demo data already holds some bookings and blocks)
  const rooms = await M.Room.find({ status: 'Available', blocked: false, outOfOrder: false, active: true }).sort({ roomNumber: 1 }).lean();
  for (const r of rooms) { if (used.has(String(r._id))) continue; const clash = await M.Reservation.countDocuments({ room: r._id, status: { $in: ['Pending', 'Confirmed', 'Checked In'] }, checkIn: { $lt: day(ymd(6)) }, checkOut: { $gt: day(ymd(-1)) } }); if (!clash) { used.add(String(r._id)); return r; } }
  throw new Error('no free room in the seeded data');
};
const setDefer = (v) => c.call('gm', 'PUT', '/night-audit/settings', { deferRoomChargesToAudit: v });
const startAudit = (who = 'rec', date = TODAY()) => c.call(who, 'POST', '/night-audit/audits', { businessDate: date });
const apply = (who = 'rec', date = TODAY(), body = {}) => c.call(who, 'POST', `/night-audit/audits/${date}/room-charges`, body);

test.before(async () => {
  c = await boot({ owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', fom: 'fom@awadhpalace.test', rec: 'reception@awadhpalace.test', acc: 'accounts@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', cashier: 'cashier@awadhpalace.test', sales: 'sales@awadhpalace.test' });
  { const tpl = await M.Room.findOne({ roomNumber: '302' }).lean(); const { _id, ...rest } = tpl; for (let i = 1; i <= 14; i++) await M.Room.create({ ...rest, roomNumber: `9${String(i).padStart(2, '0')}`, status: 'Available', blocked: false, outOfOrder: false, history: [] }); }   // dedicated, free test rooms
  const g = await c.call('rec', 'POST', '/guests', { firstName: 'Night', lastName: 'Auditee', phone: '9000013001' }); assert.equal(g.status, 201); guestId = g.data._id;
});
test.after(async () => { await c.close(); });

/* ------------------------------------------------------------------ permissions & configuration */
test('permissions: enforced on the backend, granular, and the three PDF roles hold sensible (editable) defaults', async () => {
  assert.equal((await c.call('hk', 'GET', '/night-audit/overview')).status, 403);
  assert.equal((await c.call('sales', 'GET', '/night-audit/overview')).status, 403);
  assert.equal((await c.call('rec', 'GET', '/night-audit/overview')).status, 200);
  assert.equal((await c.call('rec', 'PUT', '/night-audit/settings', { auditTime: '02:00' })).status, 403);
  assert.equal((await c.call('acc', 'POST', '/night-audit/audits', { businessDate: TODAY() })).status, 403, 'Accounts Manager (TBC) may view / verify but is not given execute by default');
  assert.equal((await c.call('acc', 'GET', '/night-audit/payments')).status, 200);
  assert.equal((await c.call('fom', 'GET', '/night-audit/cashier')).status, 200);
  assert.equal((await c.call('rec', 'GET', '/night-audit/audits')).status, 403, 'history needs its own permission');
  assert.equal((await c.call('acc', 'GET', '/night-audit/audits')).status, 200);
  assert.equal((await c.call('rec', 'POST', '/night-audit/business-date/advance', { businessDate: TODAY() })).status, 403);
  assert.equal((await c.call(null, 'GET', '/night-audit/overview')).status, 401);
  // data-level redaction: a user without payment permission never receives payment figures in the overview
  const r = await M.Role.findOne({ key: 'receptionist' }); await M.Role.updateOne({ _id: r._id }, { $pull: { permissions: 'nightaudit.payments.view' } });
  const o = await c.call('rec', 'GET', '/night-audit/overview'); assert.equal(o.status, 200); assert.equal(o.data.payments, undefined); assert.ok(o.data.cashier);
  assert.equal((await c.call('rec', 'GET', '/night-audit/payments')).status, 403);
  await M.Role.updateOne({ _id: r._id }, { $addToSet: { permissions: 'nightaudit.payments.view' } });
});
test('settings: nothing is hardcoded - timezone is configurable and validated, unconfirmed rules default OFF and are listed as pending', async () => {
  const s = await c.call('rec', 'GET', '/night-audit/settings'); assert.equal(s.status, 200);
  assert.equal(s.data.settings.requireRestaurantClosing, false); assert.equal(s.data.settings.requireBarClosing, false); assert.equal(s.data.settings.auditTime, null); assert.equal(s.data.settings.timezoneConfigured, false);
  assert.ok(s.data.pendingConfirmations.length >= 8);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { timezone: 'Mars/Olympus' })).status, 400);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { bogus: true })).status, 400);
  const ok = await c.call('gm', 'PUT', '/night-audit/settings', { timezone: 'Asia/Kolkata' }); assert.equal(ok.status, 200); assert.equal(ok.data.settings.timezoneConfigured, true);
  assert.equal((await M.Property.findOne()).settings.nightAudit.timezone, 'Asia/Kolkata');
  assert.equal((await c.call('gm', 'GET', `/night-audit/overview?date=${ymd(5)}`)).data.future, true);
  assert.equal((await startAudit('rec', ymd(5))).status, 400, 'a future night cannot be audited');
  assert.equal((await c.call('rec', 'GET', '/night-audit/overview?date=2026-13-45')).status, 400);
});
test('business date: never advanced by viewing; explicit, permission-gated, needs a completed audit (checked at the end)', async () => {
  const before = (await M.Property.findOne()).settings.nightAudit?.businessDate; assert.equal(before, undefined);
  await c.call('rec', 'GET', '/night-audit/overview'); await c.call('rec', 'GET', `/night-audit/overview?date=${TODAY()}`);
  assert.equal((await M.Property.findOne()).settings.nightAudit?.businessDate, undefined);
  assert.equal((await c.call('gm', 'POST', '/night-audit/business-date/advance', { businessDate: TODAY() })).status, 409, 'no completed audit yet');
});

/* ------------------------------------------------------------------ pure eligibility rules (boundaries) */
test('eligibility: cancelled / not checked in / already checked out / checkout boundary / before arrival / unknown price', () => {
  const D = (n) => day(ymd(n)); const folio = { _id: 'f1', folioNumber: 'F1', status: 'Open', charges: [] };
  const mk = (o = {}) => ({ _id: 'r1', status: 'Checked In', checkIn: D(0), checkOut: D(3), numberOfNights: 3, nightlyRate: 1000, rateBreakdown: [0, 1, 2].map((i) => ({ date: D(i), rate: 1000 + i * 100 })), extraBedAmount: 0, taxAmount: 0, checkedInAt: new Date(), ...o });
  const p = (r, n, f = folio) => charges.plan(r, f, ymd(n), 'Asia/Kolkata');
  assert.equal(p(mk({ status: 'Cancelled' }), 0).kind, 'ineligible');
  assert.equal(p(mk({ status: 'Confirmed' }), 0).kind, 'ineligible');
  assert.equal(p(mk({ status: 'Pending' }), 0).kind, 'ineligible');
  assert.equal(p(mk(), -1).kind, 'ineligible', 'night before arrival');
  const first = p(mk(), 0); assert.equal(first.kind, 'post'); assert.equal(first.roomMinor, 100000);
  assert.equal(p(mk(), 1).roomMinor, 110000, 'the reservation-specific nightly rate of THAT night is used');
  assert.equal(p(mk(), 2).roomMinor, 120000); assert.equal(p(mk(), 2).nights, 3);
  assert.equal(p(mk(), 3).kind, 'unresolvable', 'the check-out date night is not charged; an overstay is exposed, not priced');
  assert.equal(p(mk({ status: 'Checked Out', checkedOutAt: new Date() }), 0).kind, 'ineligible', 'checked out today -> the night of today was not stayed');
  assert.equal(p(mk({ status: 'Checked Out', checkedOutAt: new Date(Date.now() + 864e5) }), 0).kind, 'post', 'in house that night, left the next day');
  assert.equal(p(mk({ rateBreakdown: [{ date: D(0), rate: 900 }] }), 1).kind, 'unresolvable', 'breakdown without a rate for the night');
  assert.equal(p(mk({ rateBreakdown: [] }), 1).roomMinor, 100000, 'no breakdown -> nightlyRate, exactly like check-in');
  assert.equal(p(mk(), 0, null).kind, 'unresolvable'); assert.equal(p(mk(), 0, { ...folio, status: 'Closed' }).kind, 'unresolvable', 'never posted into a settled folio');
  // tax / extra bed are spread over the nights and add back to the reservation totals EXACTLY (whole paise)
  const r = mk({ extraBedAmount: 500, taxAmount: 543.21 }); const parts = [0, 1, 2].map((n) => p(r, n));
  assert.equal(parts.reduce((a, x) => a + x.taxMinor, 0), 54321); assert.equal(parts.reduce((a, x) => a + x.extraBedMinor, 0), 50000); assert.equal(parts.reduce((a, x) => a + x.roomMinor, 0), 100000 + 110000 + 120000);
  assert.ok(parts.every((x) => x.totalMinor === x.roomMinor + x.extraBedMinor + x.taxMinor));
});

/* ------------------------------------------------------------------ the existing check-in prepayment must never be doubled */
test('room charges: nights already on the folio (Phase 3 posts the whole stay at check-in) are recorded, NOT charged again', async () => {
  const room = await roomByNo('301'); const res = await book(room, 3); await checkIn(res); st.prepaid = res;
  const f0 = await folioOf(res._id); const n0 = f0.charges.length; const total0 = f0.totalCharges; assert.ok(f0.charges.some((x) => x.source === 'check-in' && x.type === 'Room'));
  const s = await startAudit(); assert.equal(s.status, 201); assert.equal(s.data.status, 'In Progress'); assert.equal(s.data.businessDate, TODAY());
  assert.equal((await startAudit()).status, 200); assert.equal((await startAudit('fom')).status, 403);
  const a = await apply(); assert.equal(a.status, 200, JSON.stringify(a));
  const rec = await M.NightAuditRoomCharge.findOne({ reservation: res._id, businessDate: TODAY() }); assert.equal(rec.status, 'AlreadyOnFolio'); assert.equal(rec.existing.source, 'check-in');
  const f1 = await folioOf(res._id); assert.equal(f1.charges.length, n0); assert.equal(f1.totalCharges, total0); assert.equal(nl(f1).length, 0);
  assert.equal((await apply()).status, 200); assert.equal((await folioOf(res._id)).charges.length, n0);
});

/* ------------------------------------------------------------------ nightly posting (deferred mode: the audit is the one that posts) */
test('room charges: eligible night is posted once with the reservation price + its share of tax; ineligible reservations are not charged', async () => {
  assert.equal((await setDefer(true)).status, 200);
  const room = await roomByNo('302'); const res = await book(room, 3); await checkIn(res); st.def = res;
  const f0 = await folioOf(res._id); assert.equal(f0.charges.filter((x) => x.type === 'Room').length, 0, 'deferred: check-in no longer pre-posts the stay');
  // ineligible neighbours: a confirmed (not checked in) and a cancelled reservation
  const conf = await book(await roomByNo('303'), 2); const canc = await book(await roomByNo('304'), 2); assert.equal((await c.call('rec', 'POST', `/reservations/${canc._id}/cancel`, { reason: 'changed plans' })).status, 202); await M.Reservation.updateOne({ _id: canc._id }, { $set: { status: 'Cancelled' } });
  const rs = await M.Reservation.findById(res._id).lean();
  const a = await apply(); assert.equal(a.status, 200, JSON.stringify(a)); assert.equal(a.data.tally.posted, 1); assert.equal(a.data.tally.failed, 0);
  const f1 = await folioOf(res._id); const lines = nl(f1); const roomLine = lines.find((x) => x.type === 'Room'); assert.equal(roomLine.amount, rs.rateBreakdown[0].rate); assert.equal(roomLine.sourceRef, `na:${res._id}:${TODAY()}:room`); assert.equal(roomLine.date.toISOString().slice(0, 10), TODAY());
  const taxLine = lines.find((x) => x.type === 'Tax'); if (rs.taxAmount) assert.ok(taxLine && taxLine.amount > 0 && taxLine.amount <= rs.taxAmount); else assert.equal(taxLine, undefined);
  assert.equal(f1.totalCharges, lines.reduce((s, x) => s + x.amount, 0), 'folio totals were recomputed by the existing Folio.recalc rule');
  assert.equal(await M.NightAuditRoomCharge.countDocuments({ reservation: { $in: [conf._id, canc._id] } }), 0, 'ineligible reservations never get a posting record');
  assert.equal(nl(await folioOf(conf._id)).length, 0); assert.equal(nl(await folioOf(canc._id)).length, 0);
  const prev = (await c.call('rec', 'GET', `/night-audit/room-charges?date=${TODAY()}&includeIneligible=true`)).data; assert.ok(!prev.rows.some((r) => [conf._id, canc._id].includes(r.reservation)), 'neither a confirmed nor a cancelled reservation is ever a posting candidate');
  // Phase 12 consumes the folio charge through its existing mechanism: the revenue figure moves by exactly this night, with no second ledger entry
  assert.equal(await M.FinanceTxn.countDocuments({ sourceRef: /^na:/ }), 0);
});
test('room charges: repeated, double-clicked and concurrent requests never double-post (unique guard + atomic conditional push)', async (t) => {
  const res = st.def; const before = nl(await folioOf(res._id)).length;
  for (let i = 0; i < 3; i++) { const r = await apply(); assert.equal(r.status, 200); assert.equal(r.data.tally.posted, 0); }
  assert.equal(nl(await folioOf(res._id)).length, before);
  // the service layer is idempotent even without the audit lease (e.g. a second server instance / retried job)
  const au = await M.NightAudit.findOne({ businessDate: TODAY() }); const user = await M.User.findOne({ email: 'reception@awadhpalace.test' });
  await Promise.all([1, 2, 3, 4, 5, 6].map(() => charges.apply({ user }, au, TODAY(), 'Asia/Kolkata').catch(() => {})));
  assert.equal(nl(await folioOf(res._id)).length, before); assert.equal(await M.NightAuditRoomCharge.countDocuments({ reservation: res._id, businessDate: TODAY() }), 1);
  if (c.concurrency(t)) {
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => apply())); assert.ok(rs.every((x) => [200, 409].includes(x.status)), 'a concurrent request either succeeds or is told another operation is running');
    assert.equal(nl(await folioOf(res._id)).length, before);
  }
  await M.NightAuditRoomCharge.collection.createIndex({ reservation: 1, businessDate: 1 }, { unique: true });
  await assert.rejects(M.NightAuditRoomCharge.create({ audit: au._id, businessDate: TODAY(), reservation: res._id, chargeRef: 'dup' }), /E11000|duplicate/);
});
test('room charges: a failed posting is shown as Failed, never as complete, and a retry posts it exactly once', async () => {
  const room = await roomByNo('305'); const res = await book(room, 2); await checkIn(res);
  const orig = M.Folio.updateOne; let boom = true;
  M.Folio.updateOne = function (f, u, ...rest) { if (boom && u?.$push?.charges) { boom = false; return Promise.reject(new Error('simulated database failure')); } return orig.call(this, f, u, ...rest); };
  let a; try { a = await apply(); } finally { M.Folio.updateOne = orig; }
  assert.equal(a.status, 200); assert.equal(a.data.tally.failed, 1);
  const rec = await M.NightAuditRoomCharge.findOne({ reservation: res._id, businessDate: TODAY() }); assert.equal(rec.status, 'Failed'); assert.match(rec.error, /simulated/); assert.equal(nl(await folioOf(res._id)).length, 0);
  const done = await c.call('rec', 'POST', `/night-audit/audits/${TODAY()}/complete`, {}); assert.equal(done.status, 409); assert.match(done.message || done.error || '', /not applied|Failed/i, 'an audit with a failed posting cannot be completed');
  assert.equal((await M.NightAudit.findOne({ businessDate: TODAY() })).status, 'In Progress');
  const retry = await apply('rec', TODAY(), { reservationId: res._id }); assert.equal(retry.data.tally.posted, 1);
  assert.equal((await M.NightAuditRoomCharge.findOne({ _id: rec._id })).status, 'Posted'); assert.equal(nl(await folioOf(res._id)).filter((x) => x.type === 'Room').length, 1);
  st.retried = res;
});
test('room charges: an interrupted posting (charge pushed, record still "Posting") is recovered without posting again', async () => {
  const room = await roomByNo('306'); const res = await book(room, 2); await checkIn(res); const f = await folioOf(res._id); const ref = `na:${res._id}:${TODAY()}`; const rs = await M.Reservation.findById(res._id).lean();
  await M.Folio.updateOne({ _id: f._id }, { $push: { charges: { type: 'Room', description: 'crashed run', date: day(TODAY()), quantity: 1, unitPrice: rs.rateBreakdown[0].rate, amount: rs.rateBreakdown[0].rate, source: 'night-audit', sourceRef: `${ref}:room` } } });
  const au = await M.NightAudit.findOne({ businessDate: TODAY() });
  await M.NightAuditRoomCharge.create({ audit: au._id, businessDate: TODAY(), reservation: res._id, reservationNumber: rs.reservationNumber, folio: f._id, chargeRef: ref, status: 'Posting', leaseUntil: new Date(Date.now() - 1000) });
  const a = await apply('rec', TODAY(), { reservationId: res._id }); assert.equal(a.status, 200);
  const rec = await M.NightAuditRoomCharge.findOne({ reservation: res._id, businessDate: TODAY() }); assert.equal(rec.status, 'AlreadyOnFolio', 'the existing charge is recognised (traceable via its sourceRef)'); assert.equal((await folioOf(res._id)).charges.filter((x) => x.sourceRef === `${ref}:room`).length, 1);
});
test('room charges: a night the price of which cannot be determined is exposed as Unresolvable, never invented', async () => {
  const room = await roomByNo('307'); const res = await book(room, 2); await checkIn(res);
  await M.Reservation.updateOne({ _id: res._id }, { $set: { rateBreakdown: [{ date: day(ymd(1)), rate: 4000 }] } });          // breakdown without tonight
  const a = await apply('rec', TODAY(), { reservationId: res._id }); assert.equal(a.data.tally.unresolvable, 1);
  assert.equal(nl(await folioOf(res._id)).length, 0); const d = await M.NightAuditDiscrepancy.findOne({ code: 'ROOM_CHARGE_UNRESOLVABLE' }); assert.ok(d); assert.equal(d.status, 'Open');
  await M.Reservation.updateOne({ _id: res._id }, { $set: { status: 'Checked Out', checkedOutAt: new Date() } }); await M.Room.updateOne({ _id: room._id }, { $set: { status: 'Vacant & Dirty' } });          // leave it out of later checks (room state kept consistent)
});

/* ------------------------------------------------------------------ occupancy */
test('occupancy: counts come from rooms + reservations; every inconsistency is reported and NOTHING is silently modified', async () => {
  const rooms = await M.Room.find().lean(); const snap = JSON.stringify(rooms.map((r) => [r._id, r.status, r.blocked, r.outOfOrder]));
  const resSnap = JSON.stringify((await M.Reservation.find().lean()).map((r) => [r._id, r.status, r.room]));
  const base = (await c.call('rec', 'GET', '/night-audit/occupancy')).data;
  assert.equal(base.summary.checkedInGuests, await M.Reservation.countDocuments({ status: 'Checked In' })); assert.equal(base.summary.occupiedRooms, await M.Room.countDocuments({ status: 'Occupied', active: true }));
  const codes = (d) => d.discrepancies.map((x) => x.code);
  // occupied room without a reservation
  const spare = await M.Room.findOne({ status: 'Available' }); await M.Room.updateOne({ _id: spare._id }, { $set: { status: 'Occupied' } });
  // checked-in reservation whose room is not marked Occupied
  const room308 = await roomByNo('308'); const r308 = await book(room308, 2); await checkIn(r308); await M.Room.updateOne({ _id: room308._id }, { $set: { status: 'Vacant & Clean' } });
  // checked-out reservation, room still Occupied
  const room309 = await roomByNo('309'); const r309 = await book(room309, 1); await checkIn(r309);
  await M.Reservation.updateOne({ _id: r309._id }, { $set: { status: 'Checked Out', checkedOutAt: new Date() } }); await M.Room.updateOne({ _id: room309._id }, { $set: { status: 'Occupied' } });
  // two active reservations in one room
  const dup = await M.Reservation.findOne({ _id: st.prepaid._id }).lean(); const { _id, ...rest } = dup; await M.Reservation.collection.insertOne({ ...rest, reservationNumber: 'DUP-1', status: 'Checked In' });
  // available despite a block
  const blk = await M.Room.findOne({ status: 'Available', _id: { $ne: spare._id } }); await M.Room.updateOne({ _id: blk._id }, { $set: { blocked: true } });
  const o = (await c.call('rec', 'GET', '/night-audit/occupancy')).data; const cs = codes(o);
  for (const k of ['OCCUPIED_WITHOUT_RESERVATION', 'CHECKED_IN_ROOM_NOT_OCCUPIED', 'CHECKED_OUT_ROOM_STILL_OCCUPIED', 'MULTIPLE_ACTIVE_RESERVATIONS', 'AVAILABLE_DESPITE_HOLD']) assert.ok(cs.includes(k), `${k} missing from ${cs}`);
  assert.ok(o.discrepancies.find((x) => x.code === 'CHECKED_IN_ROOM_NOT_OCCUPIED').links.reservation, 'links to the affected records');
  // the verification (live GET and stored POST) changed no room / reservation status
  const stored = await c.call('rec', 'POST', `/night-audit/audits/${TODAY()}/verify/occupancy`, {}); assert.equal(stored.status, 200); assert.ok(stored.data.discrepancies.length >= 5);
  assert.equal((await M.Room.findById(spare._id)).status, 'Occupied'); assert.equal((await M.Room.findById(room308._id)).status, 'Vacant & Clean'); assert.equal((await M.Room.findById(room309._id)).status, 'Occupied');
  void snap; void resSnap;
  // repair everything: findings of an audit in progress become Cleared (kept for history), not deleted
  await M.Room.updateOne({ _id: spare._id }, { $set: { status: 'Available' } }); await M.Room.updateOne({ _id: room308._id }, { $set: { status: 'Occupied' } }); await M.Room.updateOne({ _id: room309._id }, { $set: { status: 'Vacant & Dirty' } }); await M.Room.updateOne({ _id: blk._id }, { $set: { blocked: false } }); await M.Reservation.deleteOne({ reservationNumber: 'DUP-1' });
  const again = await c.call('rec', 'POST', `/night-audit/audits/${TODAY()}/verify/occupancy`, {}); assert.equal(again.data.discrepancies.filter((x) => x.severity === 'critical').length, 0, JSON.stringify(again.data.discrepancies.filter((x) => x.severity === 'critical').map((x) => x.message)));
  assert.ok(await M.NightAuditDiscrepancy.countDocuments({ kind: 'occupancy', status: 'Cleared' }) >= 5); assert.ok(await M.NightAuditVerification.countDocuments({ kind: 'occupancy' }) >= 2, 'every run is stored');
});

/* ------------------------------------------------------------------ cashier (Phase 12 owns the closing) */
test('cashier: Phase 12 shift closings are shown as recorded (shortage, excess, open, pending adjustment); Phase 13 never changes them', async () => {
  const rec = await M.CashCounter.findOne({ code: 'REC' });
  const s = await c.call('cashier', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 1000, label: 'Morning' }, key()); assert.equal(s.status, 201, JSON.stringify(s));
  const none = (await c.call('acc', 'GET', '/night-audit/cashier')).data; assert.ok(none.rows.some((r) => r.status === 'Open')); assert.ok(none.discrepancies.some((d) => d.code === 'CASHIER_SHIFT_OPEN'));
  // cash taken by this cashier through the normal guest-payment API (Phase 3 -> Phase 12 projection)
  const f = await folioOf(st.prepaid._id); const pay = await c.call('cashier', 'POST', `/bills/${f._id}/payment`, { amount: 500, method: 'Cash', reference: 'NA-CASH-1' }); assert.equal(pay.status, 201, JSON.stringify(pay));
  const adj = await c.call('cashier', 'POST', `/finance/cash/shifts/${s.data._id}/adjustments`, { direction: 'out', amount: 40, reason: 'Petty cash for taxi' }, key()); assert.equal(adj.status, 201);
  const cl = await c.call('cashier', 'POST', `/finance/cash/shifts/${s.data._id}/close`, { countedAmount: 1400 }, key()); assert.equal(cl.status, 200, JSON.stringify(cl));
  const closedBefore = JSON.stringify((await M.CashierShift.findById(s.data._id).lean()).closing);
  const v = (await c.call('acc', 'GET', '/night-audit/cashier')).data; const row = v.rows.find((r) => r.id === s.data._id);
  assert.equal(row.status, 'Closed'); assert.equal(row.differenceMinor, cl.data.closing.differenceMinor, "Phase 12's own server-side figure"); assert.equal(row.expectedMinor, cl.data.closing.expectedMinor); assert.equal(row.countedMinor, 140000);
  assert.equal(row.result, cl.data.closing.result); assert.equal(row.pendingAdjustments, 1); assert.ok(v.discrepancies.some((d) => d.code === 'CASH_ADJUSTMENT_PENDING'));
  if (cl.data.closing.differenceMinor) assert.ok(v.discrepancies.some((d) => /CASH_(SHORTAGE|EXCESS)/.test(d.code)));
  assert.equal(v.summary.phase12Status.allClosed, true);
  await c.call('rec', 'POST', `/night-audit/audits/${TODAY()}/verify/cashier`, {});          // storing a verification must not touch the declaration
  assert.equal(JSON.stringify((await M.CashierShift.findById(s.data._id).lean()).closing), closedBefore); assert.equal((await M.CashAdjustment.findOne({ shift: s.data._id })).status, 'Pending');
  assert.equal((await c.call('hk', 'GET', '/night-audit/cashier')).status, 403);
  st.shift = s.data;
});

/* ------------------------------------------------------------------ payments */
test('payments: guest payments are traced to folio + Phase 12; mismatches are found; nothing is created or repaired', async () => {
  const f = await folioOf(st.prepaid._id); const pays0 = await M.Payment.countDocuments(); const tx0 = await M.FinanceTxn.countDocuments();
  const p = (await c.call('acc', 'GET', '/night-audit/payments')).data; const row = p.rows.find((r) => r.reference === 'NA-CASH-1');
  assert.ok(row); assert.equal(row.amountMinor, 50000); assert.equal(row.inFinance, true); assert.equal(row.folioNumber, f.folioNumber); assert.ok(p.summary.byMethodMinor.Cash >= 50000);
  assert.equal(p.discrepancies.filter((d) => /PAYMENT_/.test(d.code)).length, 0); assert.ok(p.summary.outstandingMinor >= 0);
  const live = await folioOf(st.prepaid._id); assert.ok(p.balances.length === 0 || p.balances.every((b) => b.outstandingMinor > 0));
  // outstanding balance agrees with the folio the front desk sees
  const mine = p.balances.find((b) => b.folioNumber === live.folioNumber); if (live.outstanding > 0) assert.equal(mine.outstandingMinor, Math.round(live.outstanding * 100)); else assert.equal(mine, undefined);
  // corrupt the stored totals -> reported, not repaired
  await M.Folio.updateOne({ _id: f._id }, { $set: { totalPaid: 7 } });
  const bad = (await c.call('acc', 'GET', '/night-audit/payments')).data; const d = bad.discrepancies.find((x) => x.code === 'FOLIO_TOTAL_MISMATCH'); assert.ok(d); assert.equal(String(d.links.folio), String(f._id)); assert.equal((await M.Folio.findById(f._id)).totalPaid, 7, 'not repaired by the audit');
  await M.Folio.updateOne({ _id: f._id }, { $set: { totalPaid: f.totalPaid } });
  // payment that Phase 12 does not know / an untraceable finance receipt
  const orphan = await M.Payment.create({ folio: f._id, guest: f.guest, reservation: f.reservation, amount: 10, method: 'Cash', reference: 'NA-ORPHAN', receivedAt: new Date() }); await M.Folio.updateOne({ _id: f._id }, { $set: { totalPaid: f.totalPaid + 10, outstanding: f.outstanding - 10 } });
  const proj = require('../services/finance/projection'); const orig = proj.ensureFresh; proj.ensureFresh = async () => {}; try { const q = (await c.call('acc', 'GET', '/night-audit/payments')).data; assert.ok(q.discrepancies.some((x) => x.code === 'PAYMENT_NOT_IN_FINANCE')); } finally { proj.ensureFresh = orig; }
  await M.FinanceTxn.create({ sourceRef: 'gp:ghost', kind: 'guest-receipt', direction: 'in', amountMinor: 100, occurredAt: new Date(), businessDate: TODAY(), sourceId: new M.Folio()._id });
  const g = (await c.call('acc', 'GET', '/night-audit/payments')).data; assert.ok(g.discrepancies.some((x) => x.code === 'TXN_SOURCE_MISSING'));
  await M.FinanceTxn.deleteOne({ sourceRef: 'gp:ghost' }); await M.Payment.deleteOne({ _id: orphan._id }); await M.FinanceTxn.deleteMany({ sourceRef: `gp:${orphan._id}` }); await M.Folio.updateOne({ _id: f._id }, { $set: { totalPaid: f.totalPaid, outstanding: f.outstanding } });
  assert.equal(await M.Payment.countDocuments(), pays0); assert.equal(await M.FinanceTxn.countDocuments(), tx0, 'verification creates no payment and no finance transaction');
  assert.equal((await c.call('cashier', 'GET', '/night-audit/payments')).status, 403);
});
test('payments: refunds are verified for status consistency (Phase 12 owns them)', async () => {
  const f = await folioOf(st.prepaid._id); const pay = await M.Payment.findOne({ reference: 'NA-CASH-1' });
  await M.Refund.create({ refundNumber: 'T-RF-1', sourceRef: `gp:${pay._id}`, sourceKind: 'guest-receipt', sourceId: pay._id, amountMinor: 5000, reason: 'test', status: 'Executed', requestedBy: pay.receivedBy, idempotencyKey: 'na-rf-1' });
  const q = (await c.call('acc', 'GET', '/night-audit/payments')).data; const codes = q.discrepancies.map((x) => x.code);
  assert.ok(codes.includes('REFUND_STATUS_INCONSISTENT') && codes.includes('REFUND_NOT_IN_FINANCE')); assert.equal(await M.Refund.countDocuments(), 1); void f;
  await M.Refund.deleteMany({});
});

/* ------------------------------------------------------------------ department closings */
test('closings: restaurant, bar and cashier closings are read from their own modules; missing ones are shown honestly and are not blockers by default', async () => {
  const none = (await c.call('acc', 'GET', '/night-audit/closings')).data; const rest = none.items.find((i) => i.source === 'Restaurant'); assert.equal(rest.status, 'Not recorded'); assert.equal(none.summary.restaurantClosed, false);
  assert.ok(none.items.some((i) => i.source === 'Bar' && i.status === 'Not recorded')); assert.ok(none.items.some((i) => i.source === 'Cashier' && /^Completed/.test(i.status)));
  const u = await M.User.findOne({ email: 'restaurant@awadhpalace.test' });
  await M.RestaurantClosing.create({ businessDate: TODAY(), idempotencyKey: 'na-rc-1', totals: { orders: 3, sales: { total: 1234 } }, closedBy: u._id, closedByName: u.name });
  const bt = await M.User.findOne({ email: /bartender/ }) || u;
  await M.BarShift.create({ shiftNumber: 'T-BS-1', bartender: bt._id, bartenderName: bt.name, status: 'Closed', startedAt: new Date(Date.now() - 36e5), endedAt: new Date(), closedByName: bt.name, closing: { lines: [{}], linesWithVariance: 2, sales: { orders: 4, revenue: 800 } } });
  await M.BarShift.create({ shiftNumber: 'T-BS-2', bartender: u._id, bartenderName: 'Other', status: 'Open', startedAt: new Date() });
  const after = (await c.call('acc', 'GET', '/night-audit/closings')).data;
  assert.equal(after.items.find((i) => i.source === 'Restaurant').status, 'Completed'); assert.equal(after.items.find((i) => i.source === 'Restaurant').totals.sales.total, 1234);
  assert.equal(after.items.find((i) => i.ref === 'T-BS-1').status, 'Completed with variance'); assert.equal(after.items.find((i) => i.ref === 'T-BS-2').status, 'Pending');
  assert.ok(after.discrepancies.some((d) => d.code === 'BAR_SHIFT_NOT_CLOSED') && after.discrepancies.some((d) => d.code === 'BAR_VARIANCE'));
  assert.equal(await M.RestaurantClosing.countDocuments(), 1, 'no duplicate closing system'); assert.equal(await M.BarShift.countDocuments(), 2);
  await c.call('rec', 'POST', `/night-audit/audits/${TODAY()}/verify/closings`, {}); assert.equal(await M.RestaurantClosing.countDocuments(), 1);
  // a user who may not see cashier closings does not get them through the unified overview either
  const r = await M.Role.findOne({ key: 'accounts_manager' }); await M.Role.updateOne({ _id: r._id }, { $pull: { permissions: 'nightaudit.cashier.view' } });
  const lim = (await c.call('acc', 'GET', '/night-audit/closings')).data; assert.ok(!lim.items.some((i) => i.source === 'Cashier')); await M.Role.updateOne({ _id: r._id }, { $addToSet: { permissions: 'nightaudit.cashier.view' } });
  await M.BarShift.deleteOne({ shiftNumber: 'T-BS-2' }); st.bar = true;
});

/* ------------------------------------------------------------------ workflow: dashboard, concurrency, completion, snapshots, history */
test('dashboard: every figure is computed from real records', async () => {
  const o = (await c.call('gm', 'GET', '/night-audit/overview')).data;
  assert.equal(o.audit.status, 'In Progress'); assert.equal(o.occupancy.checkedInGuests, await M.Reservation.countDocuments({ status: 'Checked In' }));
  assert.equal(o.roomCharges.posted, await M.NightAuditRoomCharge.countDocuments({ businessDate: TODAY(), status: 'Posted' })); assert.equal(o.roomCharges.postedMinor, (await M.NightAuditRoomCharge.find({ businessDate: TODAY(), status: 'Posted' })).reduce((a, x) => a + x.totalMinor, 0));
  assert.ok(o.cashier && o.payments && o.closings); assert.equal(o.timezone, 'Asia/Kolkata'); assert.equal(o.requirements.requireRestaurantClosing, false);
  assert.equal((await c.call('gm', 'GET', `/night-audit/overview?date=${ymd(-3)}`)).data.audit.status, 'Not Started');
});
test('workflow: concurrent starts create ONE audit; operations are serialised by a short lease; a stale lease expires', async () => {
  const d = ymd(-1); const rs = await Promise.all([1, 2, 3, 4].map((i) => startAudit(i % 2 ? 'rec' : 'gm', d))); assert.ok(rs.every((x) => [200, 201].includes(x.status))); assert.equal(rs.filter((x) => x.status === 201).length, 1); assert.equal(await M.NightAudit.countDocuments({ businessDate: d }), 1);
  const a = await M.NightAudit.findOne({ businessDate: d }); await M.NightAudit.updateOne({ _id: a._id }, { $set: { lock: { token: 'x', op: 'apply-room-charges', byName: 'Someone', until: new Date(Date.now() + 60000) } } });
  const blocked = await apply('rec', d); assert.equal(blocked.status, 409); assert.match(blocked.message || '', /another night-audit operation/i);
  await M.NightAudit.updateOne({ _id: a._id }, { $set: { 'lock.until': new Date(Date.now() - 1000) } }); assert.equal((await apply('rec', d)).status, 200, 'an expired lease (crashed operation) does not block forever');
});
test('completion: configurable blockers are honoured; restaurant / bar closings are NOT mandatory by default', async () => {
  const d = ymd(-1); const base = await c.call('rec', 'POST', `/night-audit/audits/${d}/complete`, {});          // charges were applied for d above; nothing is configured as a blocker
  // (restaurant & bar closings missing for d - and still allowed, because the PDF does not confirm them as prerequisites)
  assert.ok([200, 409].includes(base.status)); if (base.status === 409) assert.doesNotMatch(base.message, /restaurant|bartender/i);
  if (base.status === 200) { assert.ok(['Completed', 'Completed with Discrepancies'].includes(base.data.audit.status)); }
  const e = ymd(-2); assert.equal((await startAudit('rec', e)).status, 201); assert.equal((await apply('rec', e)).status, 200);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { requireRestaurantClosing: true })).status, 200);
  const blocked = await c.call('rec', 'POST', `/night-audit/audits/${e}/complete`, {}); assert.equal(blocked.status, 409); assert.match(blocked.message, /restaurant daily closing/i); assert.equal((await M.NightAudit.findOne({ businessDate: e })).status, 'In Progress', 'a refused completion leaves the audit open - never falsely complete');
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { requireRestaurantClosing: false })).status, 200);
  const ok = await c.call('rec', 'POST', `/night-audit/audits/${e}/complete`, {}); assert.equal(ok.status, 200, JSON.stringify(ok));
});
test('completion: room charges must be applied first; acknowledgement rule (configurable) blocks until each finding has a note; status is server-computed', async () => {
  const t = TODAY();
  const pre = await c.call('rec', 'POST', `/night-audit/audits/${t}/complete`, {}); assert.equal(pre.status, 409); assert.match(pre.message, /not applied \(Pending\)/, 'guests checked in after the last run still have an unposted night');
  assert.equal((await apply('rec', t)).status, 200);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { requireDiscrepancyAcknowledgement: true })).status, 200);
  const blocked = await c.call('rec', 'POST', `/night-audit/audits/${t}/complete`, { status: 'Completed' });          // a client-supplied status is ignored
  assert.equal(blocked.status, 409); assert.match(blocked.message, /acknowledged/i); assert.equal((await M.NightAudit.findOne({ businessDate: t })).status, 'In Progress');
  const det = (await c.call('rec', 'GET', `/night-audit/audits/${t}`)).data; const open = det.discrepancies.filter((x) => x.status === 'Open'); assert.ok(open.length > 0);
  assert.equal((await c.call('rec', 'POST', `/night-audit/discrepancies/${open[0]._id}/acknowledge`, { note: '' })).status, 400);
  assert.equal((await c.call('hk', 'POST', `/night-audit/discrepancies/${open[0]._id}/acknowledge`, { note: 'x' })).status, 403);
  const stateBefore = JSON.stringify((await M.CashierShift.find().lean()).map((x) => x.closing));
  for (const x of open) { const r = await c.call('rec', 'POST', `/night-audit/discrepancies/${x._id}/acknowledge`, { note: 'Reviewed with the manager on duty' }); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.data.ack.byName.length > 0, true); }
  assert.equal(JSON.stringify((await M.CashierShift.find().lean()).map((x) => x.closing)), stateBefore, 'acknowledging changes no source record');
  const done = await c.call('rec', 'POST', `/night-audit/audits/${t}/complete`, { status: 'Completed' }); assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal(done.data.audit.status, 'Completed with Discrepancies', 'warning-level findings existed at completion'); assert.ok(done.data.audit.completion.acknowledgedDiscrepancies > 0);
  assert.equal(await M.NightAuditVerification.countDocuments({ audit: done.data.audit._id, final: true }), 4, 'a final server-computed snapshot of every verification is stored');
  st.audit = done.data.audit; st.report = done.data.report;
});
test('completed audits are immutable; the stored report is a persisted snapshot that does not move when source data changes', async () => {
  const t = TODAY();
  assert.equal((await apply('rec', t)).status, 409); assert.equal((await c.call('rec', 'POST', `/night-audit/audits/${t}/verify/occupancy`, {})).status, 409); assert.equal((await c.call('rec', 'POST', `/night-audit/audits/${t}/complete`, {})).status, 409);
  const n = await M.NightAuditRoomCharge.countDocuments({ businessDate: t }); const f = await folioOf(st.def._id);
  const r1 = await c.call('acc', 'GET', `/night-audit/audits/${t}/report`); assert.equal(r1.status, 200); assert.equal(r1.data.final, true); assert.equal(r1.data.data.businessDate, t); assert.equal(r1.data.data.status, 'Completed with Discrepancies');
  assert.equal(r1.data.data.sections.roomCharges.summary.total, n); assert.ok(r1.data.data.sections.roomCharges.rows.some((x) => x.status === 'Posted')); assert.ok(r1.data.data.sections.payments.summary.paymentCount >= 1); assert.ok(r1.data.data.sections.cashier.rows.length >= 1);
  assert.ok(r1.data.data.sections.discrepancies.items.length > 0); assert.ok(r1.data.data.sections.history.some((h) => h.action === 'room-charges')); assert.match(r1.data.data.notice, /not an approved hotel format/);
  // source data changes afterwards: a correction on the folio, a new payment, a reopened shift...
  await M.Folio.updateOne({ _id: f._id }, { $set: { charges: [] } }); await M.NightAuditRoomCharge.updateMany({ businessDate: t }, { $set: { status: 'Failed' } }); await M.Payment.updateMany({ reference: 'NA-CASH-1' }, { $set: { amount: 1 } });
  const r2 = await c.call('acc', 'GET', `/night-audit/audits/${t}/report`); assert.deepEqual(r2.data.data, r1.data.data, 'the historical report is the frozen snapshot');
  assert.equal((await c.call('acc', 'GET', `/night-audit/audits/${t}/report/${r1.data.version}`)).data._id, r1.data._id);
  const again = await c.call('rec', 'POST', `/night-audit/audits/${t}/report`, {}); assert.equal(again.status, 200); assert.equal(again.data._id, r1.data._id); assert.equal(await M.NightAuditReport.countDocuments({ audit: st.audit._id }), 1);
  assert.equal((await c.call('rec', 'GET', `/night-audit/audits/${t}/report`)).status, 403, 'completed history needs nightaudit.history.view'); assert.equal((await c.call('rec', 'GET', `/night-audit/audits/${t}`)).status, 403);
  assert.equal((await c.call('hk', 'GET', `/night-audit/audits/${t}/report`)).status, 403);
  const hist = await c.call('acc', 'GET', '/night-audit/audits'); assert.equal(hist.status, 200); assert.ok(hist.data.items.some((x) => x.businessDate === t && x.status === 'Completed with Discrepancies')); assert.equal((await c.call('acc', 'GET', '/night-audit/audits?status=Completed')).data.items.length, 0 + hist.data.items.filter((x) => x.status === 'Completed').length);
  const d = await c.call('acc', 'GET', `/night-audit/audits/${t}`); assert.equal(d.status, 200); assert.ok(d.data.history.length >= 6); assert.ok(d.data.history.every((h) => h.at && h.action)); assert.ok(d.data.history.some((h) => h.action === 'completed'), 'the audit keeps its own completion entry (the frozen report predates it)');
  // restore for the remaining tests
  await M.Payment.updateMany({ reference: 'NA-CASH-1' }, { $set: { amount: 500 } });
});
test('report preview: generated only from persisted records, versioned while the audit is in progress, and sections follow the settings', async () => {
  const e = ymd(-4); assert.equal((await startAudit('rec', e)).status, 201); assert.equal((await c.call('rec', 'GET', `/night-audit/audits/${e}/report`)).status, 404);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { reportSections: { bar: false, history: false } })).status, 200);
  const a = await c.call('rec', 'POST', `/night-audit/audits/${e}/report`, {}); assert.equal(a.status, 201); assert.equal(a.data.version, 1); assert.equal(a.data.final, false);
  assert.equal(a.data.data.sections.payments.notVerified, true, 'not yet verified is stated honestly, never faked'); assert.equal(a.data.data.sections.bar, undefined); assert.equal(a.data.data.sections.history, undefined);
  assert.equal((await c.call('rec', 'POST', `/night-audit/audits/${e}/report`, {})).data.version, 2);
  assert.equal((await c.call('gm', 'PUT', '/night-audit/settings', { reportSections: { bar: true, history: true } })).status, 200);
});
test('business date: advanced only by an explicit permitted action after the audit is completed, and only once', async () => {
  assert.equal((await c.call('gm', 'POST', '/night-audit/business-date/advance', { businessDate: ymd(1) })).status, 409);
  const ok = await c.call('gm', 'POST', '/night-audit/business-date/advance', { businessDate: TODAY() }); assert.equal(ok.status, 200); assert.equal(ok.data.businessDate, ymd(1));
  assert.equal((await M.Property.findOne()).settings.nightAudit.businessDate, ymd(1)); assert.equal((await c.call('gm', 'GET', '/night-audit/overview')).data.date, ymd(1));
  assert.equal((await c.call('gm', 'POST', '/night-audit/business-date/advance', { businessDate: TODAY() })).status, 409, 'cannot be advanced twice');
  assert.ok(await M.AuditLog.findOne({ module: 'Night Audit', entityLabel: 'Business date advanced' }));
});
test('audit log: consequential operations are recorded through the existing audit trail', async () => {
  const kinds = await M.AuditLog.distinct('entity', { module: 'Night Audit' }); for (const k of ['NightAudit', 'NightAuditRoomCharge', 'NightAuditDiscrepancy', 'Property']) assert.ok(kinds.includes(k), k);
});

/* ------------------------------------------------------------------ migration & regression */
test('migration: Phase 13 is additive and idempotent; custom roles and existing data are untouched; a Phase 12 database upgrades', async () => {
  const cust = await M.Role.create({ key: 'custom_na', name: 'Custom NA', department: 'Accounts', permissions: ['bills.view'] });
  const counts = { users: await M.User.countDocuments(), res: await M.Reservation.countDocuments(), pay: await M.Payment.countDocuments(), fin: await M.FinanceTxn.countDocuments(), folios: await M.Folio.countDocuments(), audits: await M.NightAudit.countDocuments() };
  const r1 = await runMigrations(); const r2 = await runMigrations(); assert.equal(r2.rolePermissionGrants, 0);
  assert.deepEqual((await M.Role.findById(cust._id)).permissions, ['bills.view']);
  // simulate an installation that predates Phase 13
  for (const key of ['receptionist', 'accounts_manager', 'front_office_manager', 'general_manager']) { const r = await M.Role.findOne({ key }); await M.Role.updateOne({ _id: r._id }, { $set: { permissions: r.permissions.filter((p) => !p.startsWith('nightaudit.')).concat(key === 'receptionist' ? ['rooms.view'] : []) } }); }
  await M.Permission.deleteMany({ code: /^nightaudit\./ }); await M.Migration.deleteMany({ key: /^phase13/ });
  const up = await runMigrations(); assert.ok(up.rolePermissionGrants > 0);
  const rec = await M.Role.findOne({ key: 'receptionist' }); assert.ok(['nightaudit.view', 'nightaudit.execute', 'nightaudit.charges.apply', 'nightaudit.report.generate'].every((p) => rec.permissions.includes(p))); assert.ok(rec.permissions.includes('rooms.view'), 'existing permissions are kept'); assert.ok(!rec.permissions.includes('nightaudit.history.view'));
  assert.ok((await M.Role.findOne({ key: 'accounts_manager' })).permissions.includes('nightaudit.history.view')); assert.ok((await M.Role.findOne({ key: 'hotel_owner' })).permissions.includes('nightaudit.configure'));
  assert.equal((await M.Role.findOne({ key: 'sales_manager' })).permissions.some((p) => p.startsWith('nightaudit.')), false); assert.equal((await M.Role.findOne({ key: 'housekeeping_manager' })).permissions.some((p) => p.startsWith('nightaudit.')), false);
  assert.deepEqual((await M.Role.findById(cust._id)).permissions, ['bills.view']);
  assert.deepEqual({ users: await M.User.countDocuments(), res: await M.Reservation.countDocuments(), pay: await M.Payment.countDocuments(), fin: await M.FinanceTxn.countDocuments(), folios: await M.Folio.countDocuments(), audits: await M.NightAudit.countDocuments() }, counts, 'no existing data is touched');
  assert.equal((await runMigrations()).rolePermissionGrants, 0); void r1;
  const idx = await M.NightAuditRoomCharge.collection.indexes(); assert.ok(idx.some((i) => i.unique && i.key.reservation === 1 && i.key.businessDate === 1)); assert.ok((await M.NightAudit.collection.indexes()).some((i) => i.unique && i.key.businessDate === 1));
});
test('regression: with the default setting, Phase 3 check-in still posts the stay; turning the opt-in setting off restores it', async () => {
  assert.equal((await setDefer(false)).status, 200); const res = await book(await roomByNo('310'), 2); await checkIn(res);
  const f = await folioOf(res._id); assert.equal(f.charges.filter((x) => x.source === 'check-in' && x.type === 'Room').length, 2); assert.ok(f.totalCharges > 0);
});
