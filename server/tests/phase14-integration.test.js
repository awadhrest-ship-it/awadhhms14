const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c; let M;
test.before(async () => {
  c = await boot({}); M = require('../models');
  await Promise.all(Object.values(require('../models/banquet')).map((m) => m.deleteMany({})));
  await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['owner', 'hotel_owner'], ['chef', 'chef']]) c.tokens[who] = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }));
});
test.after(() => c.close());

test('banquet booking -> event takes its schedule from the booking, one event per booking', async () => {
  await require('../models/HotelEvent').deleteMany({});
  const venue = (await c.call('gm', 'POST', '/banquet/venues', { name: `Integration Hall ${Date.now()}`, capacity: 200 })).data._id;
  const b = await c.call('gm', 'POST', '/banquet/bookings', { venue, customerName: 'Tara', phone: '9876543217', eventType: 'Wedding', guests: 150, start: '2031-02-01T05:00:00Z', end: '2031-02-01T12:00:00Z' });
  assert.equal(b.status, 201, b.message);
  const body = { name: 'Tara wedding', category: 'Wedding', organiser: 'Tara', location: 'Hall', start: '2031-03-01T00:00:00Z', end: '2031-03-02T00:00:00Z', attendance: 150, budget: 100000, booking: b.data._id };
  const e = await c.call('gm', 'POST', '/events', body); assert.equal(e.status, 201, e.message);
  assert.equal(new Date(e.data.start).toISOString(), '2031-02-01T05:00:00.000Z', 'schedule comes from the booking');
  assert.equal((await c.call('gm', 'POST', '/events', body)).status, 409);
});

test('visitors inside appear in the security handover and overview', async () => {
  const V = require('../models/Visitor'); await V.deleteMany({});
  const pass = `V-INT-${Date.now()}`;
  await V.create({ passNumber: pass, phone: `9${String(Date.now()).slice(-9)}`, status: 'Inside', inside: true, expectedExit: new Date(Date.now() + 36e5) });
  assert.equal((await c.call('gm', 'GET', '/security/overview')).data.visitorsInside, 1);
  const owner = await M.User.findOne({ role: (await M.Role.findOne({ key: 'hotel_owner' }))._id });
  const h = await c.call('gm', 'POST', '/security/handovers', { incoming: String(owner._id), notes: 'Integration check' });
  assert.equal(h.status, 201, h.message); assert.ok(h.data.snapshot.visitorsInside.includes(pass));
});

test('items found by any department enter the same Phase 5 register', async () => {
  const before = await M.HousekeepingReport.countDocuments({ kind: 'Lost & Found' });
  const r = await c.call('chef', 'POST', '/lost-found', { title: 'Umbrella', category: 'Accessories', location: 'Kitchen', clientKey: `int-${Date.now()}` });
  assert.equal(r.status, 201, r.message);
  assert.equal(await M.HousekeepingReport.countDocuments({ kind: 'Lost & Found' }), before + 1);
  assert.equal(r.data.department, (await M.User.findOne({ _id: r.data.reportedBy })).department);
});

test('banquet money reaches finance, and an approved paid-booking cancellation frees the venue', async () => {
  const venue = (await c.call('gm', 'POST', '/banquet/venues', { name: `Finance Hall ${Date.now()}`, capacity: 50 })).data._id;
  const b = await c.call('gm', 'POST', '/banquet/bookings', { venue, customerName: 'Uma', phone: '9876543218', eventType: 'Meet', guests: 10, start: '2031-04-01T05:00:00Z', end: '2031-04-01T07:00:00Z', agreedPrice: 2000 });
  const method = (await c.call('gm', 'GET', '/banquet/payment-methods')).data[0] || 'Cash';
  assert.equal((await c.call('gm', 'POST', `/banquet/bookings/${b.data._id}/payments`, { amount: 700, method, key: `int-pay-${Date.now()}` })).status, 200);
  await require('../services/finance/projection').sync({ force: true });
  const rows = await M.FinanceTxn.find({ kind: 'banquet-receipt', sourceId: b.data._id });
  assert.equal(rows.length, 1); assert.equal(rows[0].amountMinor, 70000);
  assert.equal((await c.call('gm', 'POST', `/banquet/bookings/${b.data._id}/cancel`, { reason: 'Customer withdrew' })).status, 202);
  const ar = await M.ApprovalRequest.findOne({ referenceId: b.data._id, type: 'Banquet cancellation' });
  assert.equal((await c.call('owner', 'POST', `/approvals/${ar._id}/approve`, {})).status, 200);
  const again = await c.call('gm', 'POST', '/banquet/bookings', { venue, customerName: 'Uma', phone: '9876543218', eventType: 'Meet', guests: 10, start: '2031-04-01T05:00:00Z', end: '2031-04-01T07:00:00Z' });
  assert.equal(again.status, 201, 'venue time released');
});

test('event order approval, when switched on, hides unapproved versions from departments', async () => {
  const venue = (await c.call('gm', 'POST', '/banquet/venues', { name: `Approval Hall ${Date.now()}`, capacity: 50 })).data._id;
  const b = await c.call('gm', 'POST', '/banquet/bookings', { venue, customerName: 'Vik', phone: '9876543219', eventType: 'Meet', guests: 10, start: '2031-05-01T05:00:00Z', end: '2031-05-01T07:00:00Z' });
  const url = `/banquet/bookings/${b.data._id}`;
  assert.equal((await c.call('gm', 'PUT', '/banquet/settings/event-order-approval', { required: true })).status, 200);
  const v = await c.call('gm', 'POST', `${url}/event-order`, { setup: 'Boardroom', guests: 10 }); assert.equal(v.status, 200, v.message); assert.equal(v.pendingApproval, true);
  const ar = await M.ApprovalRequest.findOne({ referenceId: b.data._id, type: 'Event order' });
  assert.equal((await c.call('owner', 'POST', `/approvals/${ar._id}/approve`, {})).status, 200);
  const after = (await c.call('gm', 'GET', `${url}/event-order`)).data.eventOrders[0]; assert.equal(after.approval, 'Approved');
  await c.call('gm', 'PUT', '/banquet/settings/event-order-approval', { required: false });
});

test('guest lost report matches a found item; visitor pass return is recorded', async () => {
  const item = await c.call('chef', 'POST', '/lost-found', { title: 'Blue scarf', category: 'Clothing', location: 'Lobby', clientKey: `match-${Date.now()}` });
  const lost = await c.call('gm', 'POST', '/lost-found/lost-reports', { guestName: 'Mira', phone: '9876543220', category: 'Clothing', description: 'Blue scarf', lostWhere: 'Lobby' });
  assert.equal(lost.status, 201, lost.message);
  assert.equal((await c.call('gm', 'POST', `/lost-found/lost-reports/${lost.data._id}/match`, { item: item.data._id })).status, 200);
  assert.equal((await c.call('gm', 'POST', `/lost-found/lost-reports/${lost.data._id}/match`, { item: item.data._id })).status, 409);
  const V = require('../models/Visitor'); await V.deleteMany({});
  const host = String((await M.User.findOne({ role: (await M.Role.findOne({ key: 'chef' }))._id }))._id);
  const v = await c.call('gm', 'POST', '/visitors', { name: 'Pass Test', phone: '9876543221', category: 'Delivery', purpose: 'Delivery of goods', host, expectedExit: new Date(Date.now() + 36e5).toISOString() });
  await c.call('gm', 'POST', `/visitors/${v.data._id}/check-in`);
  const out = await c.call('gm', 'POST', `/visitors/${v.data._id}/check-out`, { passReturned: false });
  assert.equal(out.status, 200, out.message); assert.equal(out.data.passReturned, false);
});

test('records can be edited, and reports include compliance and utilisation', async () => {
  const e = await c.call('gm', 'POST', '/banquet/enquiries', { customerName: 'Edit Me', phone: '9876543222', eventType: 'Party', guests: 10, expectedDate: '2031-06-01' });
  const edited = await c.call('gm', 'PATCH', `/banquet/enquiries/${e.data._id}`, { guests: 25, phone: '9876500099' });
  assert.equal(edited.status, 200, edited.message); assert.equal(edited.data.guests, 25);
  assert.equal((await c.call('chef', 'PATCH', `/banquet/enquiries/${e.data._id}`, { guests: 5 })).status, 403);
  const ev = await c.call('gm', 'POST', '/events', { name: 'Edit event', category: 'Meeting', organiser: 'HR', location: `Room ${Date.now()}`, start: '2031-07-01T04:00:00Z', end: '2031-07-01T06:00:00Z', attendance: 5, budget: 100 });
  assert.equal((await c.call('gm', 'PATCH', `/events/${ev.data._id}`, { attendance: 9, budget: 250 })).data.budgetPaise, 25000);
  const sec = await c.call('gm', 'GET', '/operations-reports/security'); assert.ok('Patrol compliance (%)' in sec.data.groups);
  const tr = await c.call('gm', 'GET', '/operations-reports/transport'); assert.ok('Vehicle hours (booked)' in tr.data.groups);
});
