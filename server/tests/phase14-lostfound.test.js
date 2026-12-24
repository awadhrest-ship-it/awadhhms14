const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c;
test.before(async () => {
  c = await boot({}); const M = require('../models');
  await require('../models/SalesAccount').deleteMany({ partyKey: 'lapsed co' }); await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['chef', 'chef'], ['rec', 'receptionist']]) c.tokens[who] = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }));
});
test.after(() => c.close());
test('lost and found: any department reports, valuables need approval, single return', async () => {
  const r = await c.call('chef', 'POST', '/lost-found', { title: 'Gold ring', category: 'Jewellery', location: 'Restaurant', clientKey: `lf-${Date.now()}` }); assert.equal(r.status, 201, r.message);
  const post = (who, step, body) => c.call(who, 'POST', `/lost-found/${r.data._id}/${step}`, body);
  assert.equal((await post('chef', 'return', { note: 'no' })).status, 403);
  assert.equal((await post('rec', 'claim', { name: 'Asha', phone: '9876543210', idChecked: 'Photo ID' })).status, 200);
  assert.equal((await post('rec', 'return', { note: 'Handed over' })).status, 409);
  assert.equal((await post('gm', 'approve')).status, 200);
  assert.equal((await post('rec', 'return', { note: 'Handed over' })).status, 200);
  assert.equal((await post('rec', 'return', { note: 'Handed over' })).status, 409);
});
test('expired agreement stops the client rate', async () => {
  const M = require('../models'); const S = require('../models/SalesAccount'); const { quote } = require('../services/pricing');
  const category = await M.RoomCategory.findOne();
  const plan = await M.RatePlan.create({ name: `Corp ${Date.now()}`, type: (await M.RatePlan.findOne()).type, rules: [{ clientName: 'Lapsed Co', rate: 1 }] });
  const q = () => quote({ categoryId: category._id, ratePlanId: plan._id, checkIn: '2030-08-01', checkOut: '2030-08-02', adults: 1, clientName: 'Lapsed Co' });
  const before = JSON.stringify(await q());
  await S.create({ type: 'corporate', name: 'Lapsed Co', partyKey: 'lapsed co', agreements: [{ validFrom: '2020-01-01', validTo: '2021-01-01', approvedAt: new Date() }] });
  assert.notEqual(JSON.stringify(await q()), before);
});
