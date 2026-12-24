const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c; let host;
test.before(async () => {
  c = await boot({}); const M = require('../models'); const { signToken } = require('../middleware/auth');
  await require('../models/Visitor').deleteMany({}); await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['rec', 'receptionist'], ['chef', 'chef']]) {
    const u = await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }); c.tokens[who] = signToken(u); if (who === 'chef') host = String(u._id);
  }
});
test.after(() => c.close());
test('visitor gate: approval, entry, duplicate, exit, privacy', async () => {
  const body = { name: 'Ravi', phone: '9876500000', category: 'Contractor', purpose: 'Repair work', host, expectedExit: new Date(Date.now() - 1000).toISOString() };
  assert.equal((await c.call('chef', 'GET', '/visitors')).status, 403);
  const v = await c.call('rec', 'POST', '/visitors', body); assert.equal(v.status, 201, v.message);
  const id = v.data._id;
  assert.equal((await c.call('rec', 'POST', `/visitors/${id}/check-in`)).status, 409);
  assert.equal((await c.call('rec', 'POST', `/visitors/${id}/decision`, { approve: true })).status, 409, 'not the host');
  assert.equal((await c.call('chef', 'POST', `/visitors/${id}/decision`, { approve: true })).status, 200);
  assert.equal((await c.call('rec', 'POST', `/visitors/${id}/check-in`)).status, 200);
  assert.equal((await c.call('rec', 'GET', '/visitors?view=overdue')).data.length, 1);
  const again = await c.call('rec', 'POST', '/visitors', { ...body, category: 'Delivery' });
  assert.equal((await c.call('rec', 'POST', `/visitors/${again.data._id}/check-in`)).status, 409);
  assert.equal((await c.call('rec', 'POST', `/visitors/${id}/check-out`)).status, 200);
  assert.equal((await c.call('rec', 'POST', `/visitors/${id}/check-out`)).status, 409);
});
test('settings persist: visitor approval categories, lost-and-found retention', async () => {
  const M = require('../models'); const owner = await M.User.findOne({ role: (await M.Role.findOne({ key: 'hotel_owner' }))._id });
  c.tokens.owner = require('../middleware/auth').signToken(owner);
  assert.equal((await c.call('owner', 'PUT', '/visitors/settings', { approvalCategories: ['Vendor'] })).status, 200);
  assert.deepEqual((await c.call('owner', 'GET', '/visitors/meta')).data.approvalCategories, ['Vendor']);
  assert.equal((await c.call('owner', 'PUT', '/lost-found/settings', { retentionDays: 45 })).status, 200);
  assert.equal((await c.call('owner', 'GET', '/lost-found')).retentionDays, 45);
  await c.call('owner', 'PUT', '/visitors/settings', { approvalCategories: ['Guest visitor', 'Contractor', 'Interview'] });
  await c.call('owner', 'PUT', '/lost-found/settings', { retentionDays: 90 });
});
