const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c;
test.before(async () => {
  c = await boot({}); const M = require('../models');
  await Promise.all(Object.values(require('../models/transport')).map((m) => m.deleteMany({})));
  await require('../migrations').runMigrations({ log() {} });
  c.tokens.gm = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key: 'general_manager' }))._id }));
});
test.after(() => c.close());
test('transport: no double assignment, fare posted once', async () => {
  const M = require('../models'); const { Types } = require('mongoose');
  const post = (url, body) => c.call('gm', 'POST', `/transport/${url}`, body);
  const folio = await M.Folio.create({ folioNumber: `F-TRP-${Date.now()}`, reservation: new Types.ObjectId(), guest: new Types.ObjectId() });
  const v = await post('vehicles', { registration: 'MP20 AB 1234', type: 'Sedan', seats: 4, provider: 'Hotel', documentExpiry: '2031-01-01' });
  const d = await post('drivers', { name: 'Sunil', phone: '9000000001', provider: 'Hotel', licenceExpiry: '2031-01-01' });
  const trip = () => post('trips', { type: 'Airport pickup', guestName: 'Asha', phone: '9876543210', pickupAt: '2030-01-01T05:00:00Z', minutes: 60, from: 'Airport', to: 'Hotel', passengers: 2, fare: 800, folio: String(folio._id) });
  const [a, b] = [await trip(), await trip()]; assert.equal(a.status, 201, a.message);
  const assign = (t) => post(`trips/${t.data._id}/assign`, { vehicle: v.data._id, driver: d.data._id });
  assert.equal((await assign(a)).status, 200);
  assert.equal((await assign(b)).status, 409);
  const go = (status) => post(`trips/${a.data._id}/status`, { status });
  for (const s of ['En Route', 'Picked Up', 'Completed']) assert.equal((await go(s)).status, 200);
  assert.equal((await go('Completed')).status, 409);
  const after = await M.Folio.findById(folio._id); assert.equal(after.totalCharges, 800); assert.equal(after.charges.length, 1);
});
