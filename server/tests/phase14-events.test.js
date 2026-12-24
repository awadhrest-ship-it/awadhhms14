const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c;
test.before(async () => {
  c = await boot({}); const M = require('../models');
  await require('../models/HotelEvent').deleteMany({}); await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['chef', 'chef']]) c.tokens[who] = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }));
});
test.after(() => c.close());
test('events: access, clash, vendor cost, checklist before completion', async () => {
  const post = (url, body) => c.call('gm', 'POST', `/events${url}`, body);
  assert.equal((await c.call('chef', 'GET', '/events/overview')).status, 403);
  const body = { name: 'Training day', category: 'Training', organiser: 'HR', location: 'Lawn', start: '2030-07-01T04:00:00Z', end: '2030-07-01T08:00:00Z', attendance: 20, budget: 5000 };
  const e = await post('', body); assert.equal(e.status, 201, e.message);
  assert.equal((await post('', body)).status, 409);
  const url = `/${e.data._id}`;
  const v = await post(`${url}/vendors`, { name: 'Sound Co', service: 'PA system', quoted: 1500 });
  assert.equal((await post(`${url}/vendors/${v.data.vendors[0]._id}`, { finalCost: 1400 })).data.vendors[0].finalPaise, 140000);
  const list = await post(`${url}/checklist`, { item: 'Chairs', due: '2030-06-30' });
  const go = (status) => post(`${url}/status`, { status, note: 'ok' });
  await go('Confirmed'); await go('In Progress');
  assert.equal((await go('Completed')).status, 409);
  await post(`${url}/checklist/${list.data.checklist[0]._id}`);
  assert.equal((await go('Completed')).status, 200);
});
