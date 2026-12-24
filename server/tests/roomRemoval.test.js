// Removing rooms from the Rooms page: blockers, delete vs archive, restore, races. Real MongoDB, real HTTP.
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot, ymd } = require('./helpers');
const M = require('../models');

let c; let cat; let guestId;
const mkRoom = async (no, who = 'gm') => { const r = await c.call(who, 'POST', '/rooms', { roomNumber: no, floor: 9, category: String(cat._id) }); return r; };
const book = async (room, who = 'rec') => { const r = await c.call(who, 'POST', '/reservations', { guest: guestId, room: room._id, checkIn: ymd(0), checkOut: ymd(2), adults: 2, children: 0, source: 'Walk-in', advanceAmount: 0 }); assert.equal(r.status, 201, JSON.stringify(r)); return r.data; };
const inList = async (no, q = '') => (await c.call('gm', 'GET', `/rooms${q}`)).data.some((r) => r.roomNumber === no);

test.before(async () => {
  c = await boot({ gm: 'gm@awadhpalace.test', owner: 'owner@awadhpalace.test', rec: 'reception@awadhpalace.test', fom: 'fom@awadhpalace.test', hk: 'housekeeping@awadhpalace.test' });
  cat = await M.RoomCategory.findOne();
  const g = await c.call('rec', 'POST', '/guests', { firstName: 'Room', lastName: 'Remover', phone: '9000014001' }); guestId = g.data._id;
});
test.after(async () => { await c.close(); });

test('permissions: only users holding rooms.delete can check or remove a room; nothing else changes', async () => {
  const a = await mkRoom('R-PERM'); assert.equal(a.status, 201); const id = a.data._id;
  assert.equal((await c.call('rec', 'DELETE', `/rooms/${id}`)).status, 403); assert.equal((await c.call('hk', 'DELETE', `/rooms/${id}`)).status, 403);
  assert.equal((await c.call('rec', 'GET', `/rooms/${id}/removal-check`)).status, 403); assert.equal((await c.call('rec', 'POST', `/rooms/${id}/restore`)).status, 403);
  assert.equal((await c.call(null, 'DELETE', `/rooms/${id}`)).status, 401);
  assert.ok(await M.Room.findById(id), 'still there'); assert.equal((await c.call('gm', 'GET', `/rooms/${id}/removal-check`)).status, 200);
  await c.call('gm', 'DELETE', `/rooms/${id}`);
});
test('a room nothing refers to is deleted permanently, and the removal is audit-logged', async () => {
  const a = await mkRoom('R-FRESH'); const id = a.data._id;
  const chk = await c.call('gm', 'GET', `/rooms/${id}/removal-check`); assert.equal(chk.data.mode, 'delete'); assert.equal(chk.data.canRemove, true); assert.deepEqual(chk.data.blockers, []);
  const d = await c.call('gm', 'DELETE', `/rooms/${id}`); assert.equal(d.status, 200); assert.equal(d.data.mode, 'delete'); assert.match(d.message, /deleted permanently/);
  assert.equal(await M.Room.findById(id), null); assert.equal(await inList('R-FRESH', '?archived=true'), false); assert.equal((await c.call('gm', 'DELETE', `/rooms/${id}`)).status, 404);
  assert.ok(await M.AuditLog.findOne({ module: 'Rooms', action: 'delete', entityLabel: 'R-FRESH' }));
  assert.equal((await mkRoom('R-FRESH')).status, 201, 'the number can be used again after a permanent delete'); await c.call('gm', 'DELETE', `/rooms/${(await M.Room.findOne({ roomNumber: 'R-FRESH' }))._id}`);
});
test('blockers: an active booking, an occupied room and an open housekeeping task stop the removal and name the reason', async () => {
  const room = (await mkRoom('R-BLOCK')).data; const res = await book(room);
  let d = await c.call('gm', 'DELETE', `/rooms/${room._id}`); assert.equal(d.status, 409); assert.match(d.message, /active booking/); assert.ok(d.error?.blockers?.some((b) => b.code === 'ACTIVE_RESERVATIONS') || /RES-/.test(d.message));
  assert.equal((await M.Room.findById(room._id)).active, true);
  const ci = await c.call('rec', 'POST', `/reservations/${res._id}/check-in`, { idVerified: true, document: { type: 'Aadhaar', number: 'R1' } }); assert.equal(ci.status, 200, JSON.stringify(ci));
  d = await c.call('gm', 'DELETE', `/rooms/${room._id}`); assert.equal(d.status, 409); assert.match(d.message, /occupied/i);
  const chk = (await c.call('gm', 'GET', `/rooms/${room._id}/removal-check`)).data; assert.equal(chk.canRemove, false); assert.ok(chk.blockers.length >= 2);
  // guest leaves; the checkout leaves an open housekeeping task
  await M.Reservation.updateOne({ _id: res._id }, { $set: { status: 'Checked Out', checkedOutAt: new Date() } }); await M.Room.updateOne({ _id: room._id }, { $set: { status: 'Vacant & Dirty' } });
  const task = await M.HousekeepingTask.create({ sourceKey: `test:${room._id}`, room: room._id, type: 'Manual', status: 'Unassigned' });
  d = await c.call('gm', 'DELETE', `/rooms/${room._id}`); assert.equal(d.status, 409); assert.match(d.message, /housekeeping task/);
  await M.HousekeepingTask.updateOne({ _id: task._id }, { $set: { status: 'Cancelled' } });
  const ok = await c.call('gm', 'DELETE', `/rooms/${room._id}`); assert.equal(ok.status, 200); assert.equal(ok.data.mode, 'archive', 'it has stay history, so it is archived, not erased'); assert.ok(ok.data.references.Reservation >= 1);
  assert.match(ok.message, /archived/);
  // archived = hidden everywhere, history intact
  const row = await M.Room.findById(room._id); assert.equal(row.active, false); assert.ok(await M.Reservation.findById(res._id), 'the stay record is untouched'); assert.ok(await M.Folio.findOne({ reservation: res._id }));
  assert.equal(await inList('R-BLOCK'), false); assert.equal(await inList('R-BLOCK', '?archived=true'), true);
  const av = await c.call('rec', 'GET', `/rooms/availability?checkIn=${ymd(5)}&checkOut=${ymd(6)}`); assert.ok(!JSON.stringify(av.data).includes('R-BLOCK'));
  const rebook = await c.call('rec', 'POST', '/reservations', { guest: guestId, room: room._id, checkIn: ymd(5), checkOut: ymd(6), adults: 1, children: 0, source: 'Walk-in', advanceAmount: 0 }); assert.equal(rebook.status, 400, 'an archived room cannot be booked'); assert.match(rebook.message, /inactive/i);
  // archiving twice is harmless; creating the same number explains what to do
  assert.equal((await c.call('gm', 'DELETE', `/rooms/${room._id}`)).status, 200);
  const dup = await mkRoom('R-BLOCK'); assert.equal(dup.status, 409); assert.match(dup.message, /archived/); assert.match(dup.message, /Restore/);
  // restore
  const rs = await c.call('gm', 'POST', `/rooms/${room._id}/restore`); assert.equal(rs.status, 200); const back = await M.Room.findById(room._id); assert.equal(back.active, true); assert.equal(await inList('R-BLOCK'), true);
  assert.equal((await c.call('gm', 'POST', `/rooms/${room._id}/restore`)).status, 409, 'not archived any more');
  assert.ok(back.history.some((h) => h.action === 'Archived') && back.history.some((h) => h.action === 'Restored'));
  assert.equal((await mkRoom('R-BLOCK')).status, 409, 'an active room with that number still blocks a duplicate');
});
test('race: a booking and a removal at the same moment never leave an active booking on a removed room', async () => {
  const room = (await mkRoom('R-RACE')).data;
  const [b, d] = await Promise.all([c.call('rec', 'POST', '/reservations', { guest: guestId, room: room._id, checkIn: ymd(0), checkOut: ymd(2), adults: 1, children: 0, source: 'Walk-in', advanceAmount: 0 }), c.call('gm', 'DELETE', `/rooms/${room._id}`)]);
  assert.ok([200, 409].includes(d.status) && [201, 400, 409].includes(b.status), JSON.stringify([b.status, d.status]));
  const r = await M.Room.findById(room._id); const active = await M.Reservation.countDocuments({ room: room._id, status: { $in: ['Pending', 'Confirmed', 'Checked In'] } });
  assert.ok(!((!r || !r.active) && active > 0), `room removed=${!r || !r.active} while ${active} active booking(s) remain`);
});
test('the owner and the Front Office Manager (rooms.delete) can remove rooms; the seeded demo rooms behave the same way', async () => {
  const x = (await mkRoom('R-OWN', 'owner')).data; assert.equal((await c.call('owner', 'DELETE', `/rooms/${x._id}`)).status, 200);
  const y = (await mkRoom('R-FOM', 'owner')).data; assert.equal((await c.call('fom', 'DELETE', `/rooms/${y._id}`)).status, 200);
  const seeded = await M.Room.findOne({ status: 'Available', active: true }); const chk = (await c.call('gm', 'GET', `/rooms/${seeded._id}/removal-check`)).data; assert.ok(['delete', 'archive'].includes(chk.mode)); assert.equal(typeof chk.canRemove, 'boolean');
});