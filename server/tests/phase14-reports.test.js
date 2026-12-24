const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers');
let c;
test.before(async () => {
  c = await boot({}); const M = require('../models');
  await require('../migrations').runMigrations({ log() {} });
  for (const [who, key] of [['gm', 'general_manager'], ['chef', 'chef']]) c.tokens[who] = require('../middleware/auth').signToken(await M.User.findOne({ role: (await M.Role.findOne({ key }))._id }));
});
test.after(() => c.close());
test('every report loads, is permission-guarded, and alerts do not repeat', async () => {
  for (const m of ['events', 'laundry', 'security', 'visitors', 'lost-found', 'transport']) {
    const r = await c.call('gm', 'GET', `/operations-reports/${m}`); assert.equal(r.status, 200, `${m}: ${r.message}`);
    assert.equal((await c.call('chef', 'GET', `/operations-reports/${m}`)).status, 403, m);
  }
  const M = require('../models'); const { sweep } = require('../services/phase14Alerts');
  await require('../models/Visitor').create({ passNumber: `V-${Date.now()}`, phone: `9${String(Date.now()).slice(-9)}`, status: 'Inside', inside: true, expectedExit: new Date(Date.now() - 6e4) });
  await sweep(); const n = await M.Notification.countDocuments({ type: 'visitor.overdue' }); assert.ok(n >= 1);
  await sweep(); assert.equal(await M.Notification.countDocuments({ type: 'visitor.overdue' }), n);
});
