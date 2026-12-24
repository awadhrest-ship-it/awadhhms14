const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c;
test.before(async () => {
  c = await boot({}); const M = require('../models');
  await require('../models/SalesAccount').deleteMany({}); await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['sales', 'sales_manager']]) c.tokens[who] = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }));
});
test.after(() => c.close());
test('sales accounts: duplicates, agreement approval, derived summary', async () => {
  const post = (who, url, body) => c.call(who, 'POST', `/sales/accounts${url}`, body);
  const a = await post('sales', '', { type: 'travel-agent', name: 'City Tours' }); assert.equal(a.status, 201, a.message);
  assert.equal((await post('sales', '', { type: 'travel-agent', name: ' city  tours ' })).status, 409);
  const g = await post('sales', `/${a.data._id}/agreements`, { validFrom: '2020-01-01', validTo: '2035-01-01', terms: 'Net 30', commissionPercent: 10 });
  const url = `/${a.data._id}/agreements/${g.data.agreements[0]._id}/approve`;
  assert.equal((await post('sales', url)).status, 403);
  assert.equal((await post('gm', url)).status, 200);
  const s = await c.call('sales', 'GET', `/sales/accounts/${a.data._id}/summary`);
  assert.equal(s.status, 200, s.message); assert.equal(s.data.agreementActive, true); assert.equal(s.data.outstandingMinor, 0);
});
test('commission: entry per checked-out booking, approved once, no duplicates', async () => {
  const M = require('../models'); const S = require('../models/SalesAccount');
  const a = await S.findOne({ partyKey: 'city tours' });
  const guest = await M.Guest.create({ firstName: 'Agent', lastName: 'Guest', phone: `98${Date.now().toString().slice(-8)}`, travelAgent: { name: 'City Tours' } });
  const tmpl = await M.Reservation.findOne().lean(); delete tmpl._id;
  const r = await M.Reservation.create({ ...tmpl, reservationNumber: `R-${Date.now()}`, guest: guest._id, status: 'Checked Out', checkIn: new Date('2024-01-01'), checkOut: new Date('2024-01-03'), totalAmount: 10000 });
  const gen = () => c.call('sales', 'POST', `/sales/accounts/${a._id}/commission/generate`);
  const first = await gen(); assert.equal(first.status, 200, first.message); assert.equal(first.created, 1);
  assert.equal((await gen()).created, 0);
  assert.equal(first.data[0].amountMinor, 100000);
  const approve = (who) => c.call(who, 'POST', `/sales/commission/${first.data[0]._id}/approve`);
  assert.equal((await approve('sales')).status, 403);
  assert.equal((await approve('gm')).status, 200); assert.equal((await approve('gm')).status, 409);
  await M.Reservation.deleteOne({ _id: r._id });
});
