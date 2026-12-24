// Phase 10 - Maintenance. Requires a real MongoDB: MONGO_URI=mongodb://127.0.0.1:27017/awadh_test node --test tests/phase10.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, ymd } = require('./helpers');
const M = require('../models');

let c; const call = (...a) => c.call(...a);
const LOGINS = { owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', fom: 'fom@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', rest: 'restaurant@awadhpalace.test',
  kitchen: 'kitchen@awadhpalace.test', store: 'store@awadhpalace.test', rec: 'reception@awadhpalace.test', accounts: 'accounts@awadhpalace.test' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let n = 0; const ck = () => `p10-${Date.now()}-${++n}-abcdef`;
const T = {};
const list = (r) => r.data?.data || r.data;

before(async () => {
  c = await boot(LOGINS);
  const roles = Object.fromEntries((await call('owner', 'GET', '/roles')).data.map((r) => [r.key, r]));
  T.roles = roles;
  for (const [who, email] of [['tech1', 'tech1@awadhpalace.test'], ['tech2', 'tech2@awadhpalace.test']]) {
    const r = await call('owner', 'POST', '/users', { name: who, email, password: 'Awadh@123', role: roles.technician._id, department: 'Maintenance' }); assert.equal(r.status, 201, JSON.stringify(r));
    T[`${who}Id`] = r.data._id;
    const l = await call(null, 'POST', '/auth/login', { email, password: 'Awadh@123' }); c.tokens[who] = l.token;
  }
  const cat = (await call('store', 'GET', '/inventory/categories')).data;
  const mk = async (sku, key, dept, qty, unit, extra = {}) => { const category = cat.find((x) => x.key === key)._id;
    const r = await call('store', 'POST', '/inventory/items', { sku, name: `${sku} (test)`, category, baseUnit: 'pcs', purchaseUnit: 'box', usageUnit: 'pcs', conversions: [{ unit: 'box', factor: 10 }], minLevels: [], openingStock: [{ department: dept, quantity: qty, unit, unitPrice: 50 }], ...extra });
    assert.equal(r.status, 201, JSON.stringify(r)); return r.data._id || r.data.item?._id; };
  T.bulb = await mk('T-MNT-BULB', 'maintenance_parts', 'Maintenance', 20, 'pcs');
  T.rare = await mk('T-MNT-RARE', 'maintenance_parts', 'Maintenance', 1, 'pcs');
  T.kitchenOnly = await mk('T-MNT-KONLY', 'maintenance_parts', 'Kitchen', 10, 'pcs');
  T.kitchenItem = await mk('T-KIT-ITEM', 'kitchen_supplies', 'Kitchen', 10, 'pcs');
  T.room = async (num) => (await call('owner', 'GET', '/rooms')).data.find((r) => r.roomNumber === num);
});
after(async () => { await c.close(); });

const stockOf = async (sku, department) => { const r = await call('store', 'GET', `/inventory/stock?q=${encodeURIComponent(sku)}&department=${encodeURIComponent(department)}`); assert.equal(r.status, 200);
  const row = (r.data.rows || r.data).find((x) => x.item.sku === sku && x.department === department); return row ? row.qty : 0; };
const notes = async (who) => list(await call(who, 'GET', '/notifications'));
const roomNow = async (num) => (await call('owner', 'GET', `/rooms/${(await T.room(num))._id}`)).data;
const report = (who, body, key = ck()) => call(who, 'POST', '/maintenance/issues', { priority: 'Medium', category: 'Electrical', title: 'Test fault', ...body }, { 'Idempotency-Key': key });
const issueOf = async (id, who = 'gm') => (await call(who, 'GET', `/maintenance/issues/${id}`)).data;
async function repairTo(id, tech, { cost, complete = true } = {}) {
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/assign`, { userId: T[`${tech}Id`] })).status, 200);
  assert.equal((await call(tech, 'POST', `/maintenance/issues/${id}/start`)).status, 200);
  if (cost != null) assert.equal((await call(tech, 'PUT', `/maintenance/issues/${id}/cost`, { amount: cost })).status, 200);
  if (complete) { const r = await call(tech, 'POST', `/maintenance/issues/${id}/complete`, { notes: 'done' }); assert.equal(r.status, 200, JSON.stringify(r)); }
}

/* ------------------------------------------------------------------ 10.1 reporting */
test('10.1 a department manager reports a room-related issue; reporter and department come from the login, never from the client', async () => {
  const room = await T.room('302');
  const r = await report('hk', { title: 'Bathroom light not working', description: 'Flickers', room: room._id, priority: 'High', location: '3rd floor' }); assert.equal(r.status, 201, JSON.stringify(r));
  assert.match(r.data.reference, /^MNT-\d{4}$/); assert.equal(r.data.scope, 'Room'); assert.equal(r.data.roomNumber, '302'); assert.equal(r.data.status, 'Reported');
  assert.equal(r.data.department, 'Housekeeping'); assert.equal(r.data.reportedByName, (await call('hk', 'GET', '/auth/me')).user.name); assert.equal(r.data.urgent.flag, false);
  T.i1 = r.data._id;
  const forged = await report('hk', { title: 'Forged reporter', reportedBy: T.tech1Id, status: 'Verified' }); assert.equal(forged.status, 400);     // unknown fields refused (strict schema)
  assert.equal((await report('rec', { title: 'Receptionist has no maintenance permission' })).status, 403);
  assert.equal((await call(null, 'GET', '/maintenance/issues')).status, 401);
});

test('10.1 equipment-related issue; invalid references and inputs are rejected; no equipment record is required', async () => {
  const eq = await call('gm', 'POST', '/maintenance/equipment', { assetCode: 'ac-302', name: 'Split AC room 302', category: 'Air conditioning', room: (await T.room('302'))._id, department: 'Front Office' }); assert.equal(eq.status, 201, JSON.stringify(eq));
  assert.equal(eq.data.assetCode, 'AC-302'); T.eq = eq.data._id;
  const r = await report('fom', { title: 'AC not cooling', category: 'Air conditioning', equipment: T.eq }); assert.equal(r.status, 201, JSON.stringify(r));
  assert.equal(r.data.scope, 'Equipment'); assert.equal(r.data.equipmentCode, 'AC-302'); assert.equal(r.data.roomNumber, '302');           // equipment located in a room: room-related too
  T.i2 = r.data._id;
  assert.equal((await report('fom', { title: 'Wrong room', equipment: T.eq, room: (await T.room('304'))._id })).status, 400);
  assert.equal((await report('hk', { title: 'x', category: 'Plumbing' })).status, 400);                       // title too short
  assert.equal((await report('hk', { title: 'Bad category', category: 'Painting' })).status, 400);
  assert.equal((await report('hk', { title: 'Bad priority', priority: 'Whenever' })).status, 400);
  assert.equal((await report('hk', { title: 'Ghost room', room: '0'.repeat(24) })).status, 400);
  assert.equal((await report('hk', { title: 'Ghost equipment', equipment: '1'.repeat(24) })).status, 400);
  assert.equal((await call('hk', 'POST', '/maintenance/issues', { priority: 'Medium', category: 'Electrical', title: 'No key at all' })).status, 400);   // retry key required
  const plain = await report('hk', { title: 'Lift buzzing, asset not registered', category: 'Lift' }); assert.equal(plain.status, 201); assert.equal(plain.data.scope, 'General');
  await call('gm', 'POST', `/maintenance/equipment/${T.eq}/deactivate`, { reason: 'removed' });
  assert.equal((await report('fom', { title: 'On inactive equipment', equipment: T.eq })).status, 400);
  await call('gm', 'POST', `/maintenance/equipment/${T.eq}/activate`, {});
  for (const cat of ['Electrical', 'Plumbing', 'Air conditioning', 'Television', 'Wi-Fi', 'Furniture', 'Door lock', 'Lift', 'Kitchen equipment', 'Fire-safety equipment']) assert.equal((await report('rest', { title: `Cat ${cat}`, category: cat })).status, 201, cat);
});

test('10.1 urgent: separate from priority, immediate in-app notification, duplicate retries never notify twice, nothing automatic by default', async () => {
  const key = ck(); const before = (await notes('gm')).filter((x) => x.type === 'maintenance_urgent').length;
  const a = await report('rest', { title: 'Gas leak smell near kitchen', category: 'Kitchen equipment', priority: 'Low', urgent: true }, key); assert.equal(a.status, 201); assert.equal(a.data.urgent.flag, true); assert.equal(a.data.priority, 'Low'); T.urgentId = a.data._id;
  const b = await report('rest', { title: 'Gas leak smell near kitchen', category: 'Kitchen equipment', priority: 'Low', urgent: true }, key); assert.equal(b.status, 200); assert.equal(b.replayed, true); assert.equal(b.data._id, a.data._id);
  assert.equal((await M.MaintenanceIssue.countDocuments({ title: 'Gas leak smell near kitchen' })), 1);
  const ns = (await notes('gm')).filter((x) => x.type === 'maintenance_urgent'); assert.equal(ns.length, before + 1); assert.equal(ns[0].severity, 'urgent'); assert.match(ns[0].link, /\/maintenance\/issues\//);
  assert.equal((await M.MaintenanceIssue.findById(a.data._id)).urgent.notifications.length, 1);                      // the notification event is recorded
  const crit = await report('rest', { title: 'Critical but not flagged', priority: 'Critical' }); assert.equal(crit.data.urgent.flag, false);   // no criteria configured: nothing automatic
  assert.equal((await M.AuditLog.countDocuments({ module: 'Maintenance', action: 'notify', entityId: a.data._id })), 1);
  const dash = (await call('gm', 'GET', '/maintenance/overview')).data; assert.ok(dash.recentUrgent.some((x) => x._id === a.data._id)); assert.ok(dash.urgent >= 1);
});

test('10.1 urgent: concurrent identical submissions create one issue and one notification', async (t) => {
  if (!c.concurrency(t)) return;
  const key = ck(); const before = (await notes('gm')).filter((x) => x.type === 'maintenance_urgent').length;
  const rs = await Promise.all(Array.from({ length: 6 }, () => report('rest', { title: 'Parallel urgent fault', urgent: true }, key)));
  assert.ok(rs.every((r) => [200, 201].includes(r.status))); assert.equal(new Set(rs.map((r) => r.data._id)).size, 1);
  assert.equal(await M.MaintenanceIssue.countDocuments({ title: 'Parallel urgent fault' }), 1);
  assert.equal((await notes('gm')).filter((x) => x.type === 'maintenance_urgent').length, before + 1);
});

test('10.1 urgent recipients and criteria are configuration, not hard-coded', async () => {
  const fomId = (await call('owner', 'GET', '/users')).data.find((u) => u.email === LOGINS.fom)._id;
  assert.equal((await call('rest', 'PUT', '/maintenance/settings', { urgent: { recipients: { users: [fomId] } } })).status, 403);
  assert.equal((await call('gm', 'PUT', '/maintenance/settings', { urgent: { recipients: { users: [fomId] }, criteria: { enabled: true, priorities: ['Critical'], categories: ['Lift'] } } })).status, 200);
  const gmBefore = (await notes('gm')).filter((x) => x.type === 'maintenance_urgent').length, fomBefore = (await notes('fom')).filter((x) => x.type === 'maintenance_urgent').length;
  const r = await report('rest', { title: 'Criteria matched fault', priority: 'Critical' }); assert.equal(r.data.urgent.flag, true); assert.equal(r.data.urgent.auto, true);
  const lift = await report('rest', { title: 'Lift stuck between floors', category: 'Lift', priority: 'Low' }); assert.equal(lift.data.urgent.flag, true);
  assert.equal((await notes('fom')).filter((x) => x.type === 'maintenance_urgent').length, fomBefore + 2);                // configured recipient
  assert.equal((await notes('gm')).filter((x) => x.type === 'maintenance_urgent').length, gmBefore);                       // no fallback broadcast once recipients are configured
  assert.equal((await call('gm', 'PUT', '/maintenance/settings', { urgent: { recipients: { users: [], roles: [] }, criteria: { enabled: false, priorities: [], categories: [] } } })).status, 200);
});

test('10.1 mark / clear urgent by an authorised user is idempotent; a new marking notifies again', async () => {
  const r = await report('rest', { title: 'Marked urgent later', category: 'Plumbing' }); const id = r.data._id; const cnt = async () => (await notes('gm')).filter((x) => x.type === 'maintenance_urgent' && /Marked urgent later/.test(x.title)).length;
  assert.equal((await call('hk', 'POST', `/maintenance/issues/${id}/urgent`, { urgent: true })).status, 404);               // other department: issue not visible
  const u1 = await call('rest', 'POST', `/maintenance/issues/${id}/urgent`, { urgent: true, reason: 'Water on floor' }); assert.equal(u1.status, 200); assert.equal(u1.data.urgent.flag, true);
  const u2 = await call('rest', 'POST', `/maintenance/issues/${id}/urgent`, { urgent: true }); assert.equal(u2.unchanged, true); assert.equal(await cnt(), 1);
  await call('rest', 'POST', `/maintenance/issues/${id}/urgent`, { urgent: false }); assert.equal((await issueOf(id)).urgent.flag, false);
  await call('rest', 'POST', `/maintenance/issues/${id}/urgent`, { urgent: true }); assert.equal(await cnt(), 2);
  assert.ok((await issueOf(id)).history.some((h) => h.action === 'cleared-urgent'));
});

test('10.1 department visibility is enforced by the API: own department and own reports only', async () => {
  const hkList = list(await call('hk', 'GET', '/maintenance/issues')); assert.ok(hkList.length >= 2); assert.ok(hkList.every((i) => i.department === 'Housekeeping'));
  assert.equal((await call('hk', 'GET', `/maintenance/issues/${T.urgentId}`)).status, 404);                               // restaurant's issue
  assert.equal((await call('rest', 'GET', `/maintenance/issues/${T.i1}`)).status, 404);
  assert.equal((await call('gm', 'GET', `/maintenance/issues/${T.i1}`)).status, 200);
  assert.equal(list(await call('tech1', 'GET', '/maintenance/issues')).length, 0);                                        // technician: nothing until assigned
  assert.equal((await call('tech1', 'GET', `/maintenance/issues/${T.i1}`)).status, 404);
  assert.equal((await call('hk', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: T.tech1Id })).status, 403);
  assert.equal((await call('hk', 'PATCH', `/maintenance/issues/${T.i1}`, { priority: 'Low' })).status, 403);
});

test('10.1 edits are audited with old and new values; priority change is recorded', async () => {
  const r = await call('gm', 'PATCH', `/maintenance/issues/${T.i1}`, { priority: 'Critical', description: 'Flickers and buzzes' }); assert.equal(r.status, 200);
  const h = (await issueOf(T.i1)).history; assert.ok(h.some((x) => x.action === 'edited' && /priority High → Critical/.test(x.note)));
  const a = await M.AuditLog.findOne({ module: 'Maintenance', entityId: T.i1, action: 'update' }).sort({ timestamp: -1 }); assert.equal(a.oldValue.priority, 'High'); assert.equal(a.newValue.priority, 'Critical');
  assert.equal((await call('gm', 'PATCH', `/maintenance/issues/${T.i1}`, { priority: 'Whenever' })).status, 400);
  await call('gm', 'PATCH', `/maintenance/issues/${T.i1}`, { priority: 'High' });
});

/* ------------------------------------------------------------------ 10.2 assignment & repair */
test('10.2 assignment: validated on the server, history kept, reassignment moves visibility; only repair-capable users can be assigned', async () => {
  const recId = (await call('owner', 'GET', '/users')).data.find((u) => u.email === LOGINS.rec)._id;
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: recId })).status, 400);               // receptionist is not a technician
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: '0'.repeat(24) })).status, 400);
  const techs = (await call('gm', 'GET', '/maintenance/technicians')).data; assert.ok(techs.some((t) => t._id === T.tech1Id)); assert.ok(!techs.some((t) => t._id === recId));
  const a = await call('gm', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: T.tech1Id, note: 'first' }); assert.equal(a.status, 200); assert.equal(a.data.status, 'Assigned');
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: T.tech1Id })).status, 400);              // same technician again
  assert.equal((await call('tech1', 'GET', `/maintenance/issues/${T.i1}`)).status, 200);
  assert.ok((await notes('tech1')).some((x) => x.type === 'maintenance_assigned'));
  const b = await call('gm', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: T.tech2Id, note: 'busy' }); assert.equal(b.status, 200);
  const d = await issueOf(T.i1); assert.equal(d.assignments.length, 2); assert.equal(d.assignments[1].fromName, 'tech1'); assert.equal(d.assignments[1].toName, 'tech2'); assert.equal(d.assignedToName, 'tech2');
  assert.equal((await call('tech1', 'GET', `/maintenance/issues/${T.i1}`)).status, 404);                                       // lost access
  assert.equal(list(await call('tech2', 'GET', '/maintenance/issues?mine=1')).length, 1);
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${T.i1}/start`)).status, 404);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${T.i1}/assign`, { userId: T.tech2Id })).status, 403);         // technicians cannot assign
  assert.ok((await M.AuditLog.countDocuments({ module: 'Maintenance', entityId: T.i1, entityLabel: /assigned|reassigned/ })) >= 2);
});

test('10.2 lifecycle: invalid transitions are refused; completion is not verification; photos are validated and access controlled', async () => {
  const id = T.i1;
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/complete`, {})).status, 409);                           // not started
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 409);                                // nothing to verify
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=before`, PNG, { 'Content-Type': 'image/png' })).status, 403);   // not in progress yet
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/start`)).status, 200);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/start`)).status, 409);
  const bef = await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=before&caption=Before`, PNG, { 'Content-Type': 'image/png' }); assert.equal(bef.status, 201, JSON.stringify(bef)); T.beforeId = bef.data._id;
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=before`, Buffer.from('this is not an image at all'), { 'Content-Type': 'image/png' })).status, 400);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=bogus`, PNG, { 'Content-Type': 'image/png' })).status, 400);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=before`, PNG, { 'Content-Type': 'image/jpeg' })).status, 400);   // declared type must match the bytes
  const big = Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]); const huge = await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=after`, big, { 'Content-Type': 'image/png' }); assert.ok([400, 413].includes(huge.status), `oversize ${huge.status}`);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=after`, PNG, { 'Content-Type': 'image/png' })).status, 201);
  const raw = (who, fid) => fetch(`${c.base}/api/files/${fid}`, { headers: { Authorization: `Bearer ${c.tokens[who]}` } });
  assert.equal((await raw('tech2', T.beforeId)).status, 200); assert.equal((await raw('gm', T.beforeId)).status, 200); assert.equal((await raw('hk', T.beforeId)).status, 200);   // hk reported it: same department
  assert.equal((await raw('rest', T.beforeId)).status, 403); assert.equal((await raw('tech1', T.beforeId)).status, 403);
  const done = await call('tech2', 'POST', `/maintenance/issues/${id}/complete`, { notes: 'Replaced ballast' }); assert.equal(done.status, 200); assert.equal(done.data.status, 'Awaiting Verification');
  assert.notEqual(done.data.status, 'Verified'); assert.equal(done.data.verification.state, 'Pending');
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 403);                              // a technician cannot verify
  assert.equal((await call('hk', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 403);                                 // nor can a department manager
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/photos?kind=after`, PNG, { 'Content-Type': 'image/png' })).status, 403);   // closed for work
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/assign`, { userId: T.tech1Id })).status, 409);               // awaiting verification: no reassignment
  assert.ok((await notes('gm')).some((x) => x.type === 'maintenance_verify'));
});

test('10.2 verification: rejection reopens (history kept), eligible roles are configurable, approval closes the issue exactly once', async (t) => {
  const id = T.i1;
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/reject`, {})).status, 400);                                  // reason needed
  const rej = await call('gm', 'POST', `/maintenance/issues/${id}/reject`, { notes: 'Still flickering' }); assert.equal(rej.status, 200); assert.equal(rej.data.status, 'Reopened'); assert.equal(rej.data.verification.state, 'Rejected');
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/start`)).status, 200);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/complete`, { notes: 'Changed tube' })).status, 200);
  await call('owner', 'PUT', '/maintenance/settings', { verification: { eligibleRoles: ['hotel_owner'] } });
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 403);                                  // GM holds the permission but is not on the configured list
  await call('owner', 'PUT', '/maintenance/settings', { verification: { eligibleRoles: [] } });
  if (c.concurrency(t)) { const rs = await Promise.all(Array.from({ length: 5 }, () => call('gm', 'POST', `/maintenance/issues/${id}/verify`, { notes: 'ok' }))); assert.equal(rs.filter((r) => r.status === 200).length, 1); assert.ok(rs.filter((r) => r.status !== 200).every((r) => r.status === 409)); }
  else assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, { notes: 'ok' })).status, 200);
  const d = await issueOf(id); assert.equal(d.status, 'Verified'); assert.equal(d.verifications.length, 2); assert.deepEqual(d.verifications.map((v) => v.decision), ['Rejected', 'Verified']); assert.equal(d.reopenCount, 1);
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 409);
  assert.ok(await M.AuditLog.exists({ module: 'Maintenance', entityId: id, action: 'approve' }));
  assert.equal((await call('hk', 'POST', `/maintenance/issues/${id}/reopen`, { reason: 'x' })).status, 403);
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/reopen`, { reason: 'Failed again' })).data.status, 'Reopened');
  assert.equal((await issueOf(id)).history.length > 8, true);                                                                    // nothing was overwritten: the full trail is still there
});

test('10.2 the verifying technician rule: whoever completed a repair cannot verify it (configurable)', async () => {
  const r = await report('rest', { title: 'Self verification probe' }); const id = r.data._id;
  await call('owner', 'PUT', '/users/' + T.tech1Id, { role: T.roles.general_manager._id, name: 'tech1', email: 'tech1@awadhpalace.test', department: 'Maintenance' });
  const l = await call(null, 'POST', '/auth/login', { email: 'tech1@awadhpalace.test', password: 'Awadh@123' }); c.tokens.techgm = l.token;
  await call('gm', 'POST', `/maintenance/issues/${id}/assign`, { userId: T.tech1Id }); await call('techgm', 'POST', `/maintenance/issues/${id}/start`); await call('techgm', 'POST', `/maintenance/issues/${id}/complete`, {});
  assert.equal((await call('techgm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 403);
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 200);
  await call('owner', 'PUT', '/users/' + T.tech1Id, { role: T.roles.technician._id, name: 'tech1', email: 'tech1@awadhpalace.test', department: 'Maintenance' });
});

/* ------------------------------------------------------------------ inventory integration */
test('10.2 spare parts use the Phase 4 engine: stock, ledger, unit conversion, idempotency, shortage, department limits', async (t) => {
  const r = await report('fom', { title: 'Parts probe', room: (await T.room('307'))._id }); const id = r.data._id; T.partsIssue = id;
  await call('gm', 'POST', `/maintenance/issues/${id}/assign`, { userId: T.tech1Id });
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 1 }, { 'Idempotency-Key': ck() })).status, 409);   // not started
  await call('tech1', 'POST', `/maintenance/issues/${id}/start`);
  const pick = (await call('tech1', 'GET', '/maintenance/parts/pick')).data; const row = pick.find((p) => p.sku === 'T-MNT-BULB'); assert.equal(row.onHand, 20);
  assert.ok(!pick.some((p) => p.sku === 'T-KIT-ITEM'));                                                                     // only Maintenance parts are offered
  const k = ck(); const u = await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 3 }, { 'Idempotency-Key': k }); assert.equal(u.status, 201, JSON.stringify(u));
  assert.equal(u.data.status, 'Posted'); assert.equal(await stockOf('T-MNT-BULB', 'Maintenance'), 17); assert.equal(u.data.usedByName, 'tech1');
  const mv = await M.StockMovement.findById(u.data.movement); assert.equal(mv.type, 'Consumption'); assert.equal(mv.status, 'Posted'); assert.equal(mv.source, 'maintenance'); assert.equal(mv.reference.label, (await issueOf(id)).reference);
  assert.ok(await M.StockLedger.exists({ movement: mv._id }));                                                                // ledger row written by the engine
  const again = await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 3 }, { 'Idempotency-Key': k }); assert.equal(again.status, 200); assert.equal(again.replayed, true); assert.equal(await stockOf('T-MNT-BULB', 'Maintenance'), 17);
  const box = await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 1, unit: 'box' }, { 'Idempotency-Key': ck() }); assert.equal(box.status, 201); assert.equal(box.data.baseQty, 10); assert.equal(await stockOf('T-MNT-BULB', 'Maintenance'), 7);   // 1 box = 10 pcs
  const many = await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 8 }, { 'Idempotency-Key': ck() }); assert.equal(many.status, 409); assert.match(many.message, /Insufficient stock/); assert.equal(await stockOf('T-MNT-BULB', 'Maintenance'), 7);
  assert.equal((await M.MaintenancePartUse.countDocuments({ issue: id, status: 'Failed' })), 1);
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.rare, quantity: 2 }, { 'Idempotency-Key': ck() })).status, 409); assert.equal(await stockOf('T-MNT-RARE', 'Maintenance'), 1);   // shortage is shown, stock is never created
  const other = await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.kitchenOnly, quantity: 1, department: 'Kitchen' }, { 'Idempotency-Key': ck() }); assert.equal(other.status, 400);   // unknown field refused
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.kitchenOnly, quantity: 1 }, { 'Idempotency-Key': ck() })).status, 409);   // stocked only in Kitchen: Maintenance has none
  assert.equal(await stockOf('T-MNT-KONLY', 'Kitchen'), 10);
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.kitchenItem, quantity: 1 }, { 'Idempotency-Key': ck() })).status, 400);       // not a maintenance part
  assert.equal(await stockOf('T-KIT-ITEM', 'Kitchen'), 10);
  assert.equal((await call('tech2', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 1 }, { 'Idempotency-Key': ck() })).status, 404);               // another technician
  assert.equal((await call('rest', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 1 }, { 'Idempotency-Key': ck() })).status, 403);
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 0 }, { 'Idempotency-Key': ck() })).status, 400);
  if (c.concurrency(t)) { const kk = ck(); const rs = await Promise.all(Array.from({ length: 8 }, () => call('tech1', 'POST', `/maintenance/issues/${id}/parts`, { item: T.bulb, quantity: 1 }, { 'Idempotency-Key': kk }))); assert.ok(rs.every((x) => [200, 201].includes(x.status))); assert.equal(await stockOf('T-MNT-BULB', 'Maintenance'), 6); }
  assert.equal((await call('tech1', 'GET', `/maintenance/issues/${id}/parts`)).data.filter((p) => p.status === 'Posted').length >= 2, true);
  assert.equal(await M.StockMovement.countDocuments({ source: 'maintenance', status: 'Posted' }) >= 2, true);
});

test('10.2 repair cost: integer paise, validated, changes keep history and are audited, finance read model is read-only', async () => {
  const id = T.partsIssue;
  assert.equal((await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: -5 })).status, 400);
  assert.equal((await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 10.505 })).status, 400);
  assert.equal((await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 'abc' })).status, 400);
  const a = await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 1250.5, description: 'Labour + ballast' }); assert.equal(a.status, 200); assert.equal(a.data.cost.amountMinor, 125050); assert.equal(a.data.cost.currency, 'INR'); assert.equal(a.data.cost.recordedByName, 'tech1');
  assert.equal(Number.isInteger(a.data.cost.amountMinor), true);
  const b = await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 0.1 + 0.2 }); assert.equal(b.status, 200); assert.equal(b.data.cost.amountMinor, 30);   // float noise is rounded to exact paise, never stored as a fraction
  const c2 = await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 1300 }); const d = await issueOf(id); assert.equal(d.cost.amountMinor, 130000); assert.equal(d.costHistory.length, 2); assert.deepEqual(d.costHistory.map((x) => x.amountMinor), [125050, 30]);
  const au = await M.AuditLog.findOne({ module: 'Maintenance', entityId: id, entityLabel: /repair cost/, action: 'update', 'newValue.amountMinor': 130000 }); assert.equal(au.oldValue.amountMinor, 30); assert.equal(au.newValue.amountMinor, 130000);
  assert.equal((await call('tech2', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 1 })).status, 404);
  await call('tech1', 'POST', `/maintenance/issues/${id}/complete`, {});
  assert.equal((await call('tech1', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 5 })).status, 403);                                          // closed for the technician
  assert.equal((await call('gm', 'PUT', `/maintenance/issues/${id}/cost`, { amount: 1350, description: 'Corrected invoice' })).status, 200);          // verifier may correct before verifying
  await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {});
  const before = { expenses: await M.ApprovalRequest.countDocuments({ type: 'Expense' }) };
  const rc = await call('gm', 'GET', '/maintenance/repair-costs'); assert.equal(rc.status, 200); const row = rc.data.rows.find((x) => String(x.issueId) === String(id)); assert.equal(row.amountMinor, 135000); assert.equal(rc.data.totalsMinorByCurrency.INR >= 135000, true);
  assert.equal(await M.ApprovalRequest.countDocuments({ type: 'Expense' }), before.expenses);                                                         // no expense / finance record was created
  assert.equal((await call('rest', 'GET', '/maintenance/repair-costs')).status, 403);
});

/* ------------------------------------------------------------------ 10.3 room impact */
test('10.3 out of order through maintenance: reservations are blocked, the manual release path cannot go around it, a technician cannot restore the room', async () => {
  const room = await T.room('302'); assert.equal(room.status, 'Available');
  const r = await report('fom', { title: 'Ceiling leak above bed', category: 'Plumbing', room: room._id }); const id = r.data._id; T.leak = id;
  assert.equal((await call('hk', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Out of Order', reason: 'Leak' })).status, 403);                 // no room-status permission
  assert.equal((await call('rest', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Out of Order', reason: 'Leak' })).status, 403);
  const ap = await call('fom', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Out of Order', reason: 'Water coming through ceiling' }); assert.equal(ap.status, 200, JSON.stringify(ap));
  assert.equal(ap.data.roomImpact.changedRoom, true); assert.equal(ap.data.roomImpact.previousStatus, 'Available');
  const rm = await roomNow('302'); assert.equal(rm.status, 'Out of Order'); assert.equal(rm.outOfOrder, true); assert.match(rm.statusReason, /^Maintenance MNT-\d+: Water coming/);
  const h = rm.history.filter((x) => x.action === 'maintenance-out-of-order'); assert.equal(h.length, 1); assert.equal(h[0].byName, (await call('fom', 'GET', '/auth/me')).user.name);
  assert.ok(await M.AuditLog.exists({ module: 'Maintenance', entityId: id, action: 'status' }));
  const avail = (await call('fom', 'GET', `/rooms/availability?checkIn=${ymd(10)}&checkOut=${ymd(12)}`)).data; assert.ok(!avail.some((x) => x.roomNumber === '302'));
  const guest = (await call('rec', 'POST', '/guests', { firstName: 'Maint', lastName: 'Probe', phone: '9811111111' })).data;
  const res = await call('rec', 'POST', '/reservations', { guest: guest._id, room: room._id, checkIn: ymd(10), checkOut: ymd(12), adults: 1, source: 'Walk-in' }); assert.equal(res.status, 409);
  assert.equal((await call('fom', 'PATCH', `/rooms/${room._id}/status`, { status: 'Available' })).status, 409);                                              // generic release is refused while maintenance holds it
  assert.equal((await call('fom', 'PATCH', `/rooms/${room._id}/status`, { status: 'Vacant & Clean' })).status, 409);
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Out of Order', reason: 'again please' })).status, 409);         // one active hold per issue
  await repairTo(id, 'tech1');                                                                                                                              // technician completes
  assert.equal((await roomNow('302')).status, 'Out of Order');                                                                                              // completion alone never releases the room
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${id}/room/release`, { reason: 'I fixed it' })).status, 403);
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 403);                                                            // FOM has no verify permission by default
  const v = await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {}); assert.equal(v.status, 200); assert.equal(v.room.restored, true);
  const back = await roomNow('302'); assert.equal(back.status, 'Available'); assert.equal(back.outOfOrder, false);
  assert.ok(back.history.some((x) => x.action === 'maintenance-restored'));
  assert.equal((await call('rec', 'POST', '/reservations', { guest: guest._id, room: room._id, checkIn: ymd(10), checkOut: ymd(12), adults: 1, source: 'Walk-in' })).status, 201);
});

test('10.3 housekeeping is not bypassed: a room that was dirty returns to the cleaning cycle, never straight to ready', async () => {
  await M.Room.updateOne({ roomNumber: '304' }, { status: 'Vacant & Dirty' }); const room = await T.room('304');
  const r = await report('fom', { title: 'Shower mixer leaking', category: 'Plumbing', room: room._id }); const id = r.data._id;
  const ap = await call('fom', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Maintenance Required', reason: 'Plumber needed' }); assert.equal(ap.status, 200); assert.equal((await roomNow('304')).status, 'Maintenance Required');
  assert.equal(ap.data.roomImpact.previousStatus, 'Vacant & Dirty');
  const avail = (await call('fom', 'GET', `/rooms/availability?checkIn=${ymd(20)}&checkOut=${ymd(21)}`)).data; assert.ok(!avail.some((x) => x.roomNumber === '304'));
  await repairTo(id, 'tech1'); const v = await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {}); assert.equal(v.room.restored, true);
  const back = await roomNow('304'); assert.equal(back.status, 'Vacant & Dirty'); assert.ok(back.housekeepingTask, 'a cleaning task exists again'); assert.notEqual(back.status, 'Vacant & Clean');
  const hk = require('../services/housekeeping'); assert.ok(hk.CYCLE.includes(back.status));
  const gen = await call('hk', 'PATCH', `/rooms/${room._id}/status`, { status: 'Available' }); assert.ok([400, 403, 409].includes(gen.status));               // the Phase 5 inspection gate still stands
});

test('10.3 an unrelated Blocked / Out of Order hold is never released by closing a maintenance issue', async () => {
  for (const [num, status] of [['208', 'Out of Order'], ['306', 'Blocked']]) {
    const room = await T.room(num); assert.equal(room.status, status);
    const r = await report('fom', { title: `Fault in ${num}`, room: room._id }); const id = r.data._id;
    const ap = await call('fom', 'POST', `/maintenance/issues/${id}/room/apply`, { status: 'Out of Order', reason: 'Needs repair too' }); assert.equal(ap.status, 200); assert.equal(ap.data.roomImpact.changedRoom, false); assert.match(ap.data.roomImpact.roomNote, /shares that hold/);
    await repairTo(id, 'tech1'); const v = await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {}); assert.equal(v.status, 200); assert.equal(v.room.restored, false);
    const after = await roomNow(num); assert.equal(after.status, status); assert.equal(after.statusReason, room.statusReason);
  }
  const room = await T.room('301'); const r = await report('fom', { title: 'Fault 301', room: room._id }); await call('fom', 'POST', `/maintenance/issues/${r.data._id}/room/apply`, { status: 'Maintenance Required', reason: 'Check' });
  await call('hk', 'PATCH', `/rooms/${room._id}/status`, { status: 'Blocked', reason: 'Owner request' });                                                   // someone re-blocks it by hand meanwhile
  const cur = await roomNow('301'); if (cur.status === 'Blocked') { await repairTo(r.data._id, 'tech1'); const v = await call('gm', 'POST', `/maintenance/issues/${r.data._id}/verify`, {}); assert.equal(v.room.restored, false); assert.equal((await roomNow('301')).status, 'Blocked'); }
});

test('10.3 several unresolved issues on one room: the room is restored only when the last one is verified', async () => {
  const room = await T.room('305'); const a = (await report('fom', { title: 'Multi A', room: room._id })).data._id, b = (await report('fom', { title: 'Multi B', room: room._id, category: 'Television' })).data._id;
  await call('fom', 'POST', `/maintenance/issues/${a}/room/apply`, { status: 'Out of Order', reason: 'Fault A' });
  const apB = await call('fom', 'POST', `/maintenance/issues/${b}/room/apply`, { status: 'Out of Order', reason: 'Fault B' }); assert.equal(apB.status, 200, JSON.stringify(apB)); assert.equal(apB.data.roomImpact.changedRoom, false);
  await repairTo(a, 'tech1'); await repairTo(b, 'tech2');
  const va = await call('gm', 'POST', `/maintenance/issues/${a}/verify`, {}); assert.equal(va.room.restored, false); assert.match(va.room.message, /still unresolved/); assert.equal((await roomNow('305')).status, 'Out of Order');
  const vb = await call('gm', 'POST', `/maintenance/issues/${b}/verify`, {}); assert.equal(vb.room.restored, true); assert.equal((await roomNow('305')).status, 'Available');
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${a}/room/sync`, {})).data.restored, false);                                                      // sync is idempotent
});

test('10.3 an authorised manual release (with a reason) and cancellation both let the room go; occupied rooms cannot be taken out of service', async () => {
  const room = await T.room('308'); const r = (await report('fom', { title: 'Release probe', room: room._id })).data._id;
  await call('fom', 'POST', `/maintenance/issues/${r}/room/apply`, { status: 'Out of Order', reason: 'Probe' });
  assert.equal((await call('rest', 'POST', `/maintenance/issues/${r}/room/release`, { reason: 'x y z' })).status, 403);
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${r}/room/release`, {})).status, 400);
  const rel = await call('fom', 'POST', `/maintenance/issues/${r}/room/release`, { reason: 'Fault was elsewhere' }); assert.equal(rel.status, 200); assert.equal((await roomNow('308')).status, 'Available');
  assert.equal((await issueOf(r)).roomImpact.releaseKind, 'Manual');
  const r2 = (await report('fom', { title: 'Cancel probe', room: room._id })).data._id; await call('fom', 'POST', `/maintenance/issues/${r2}/room/apply`, { status: 'Maintenance Required', reason: 'Probe' });
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${r2}/cancel`, {})).status, 403); assert.equal((await call('gm', 'POST', `/maintenance/issues/${r2}/cancel`, {})).status, 400);
  const cn = await call('gm', 'POST', `/maintenance/issues/${r2}/cancel`, { reason: 'Reported by mistake' }); assert.equal(cn.status, 200); assert.equal(cn.data.status, 'Cancelled'); assert.equal((await roomNow('308')).status, 'Available');
  await M.Room.updateOne({ roomNumber: '107' }, { status: 'Occupied' }); const occ = await T.room('107'); const r3 = (await report('fom', { title: 'Occupied probe', room: occ._id })).data._id;
  assert.equal((await call('fom', 'POST', `/maintenance/issues/${r3}/room/apply`, { status: 'Out of Order', reason: 'Probe' })).status, 409); assert.equal((await roomNow('107')).status, 'Occupied');
  await M.Room.updateOne({ roomNumber: '107' }, { status: 'Available' });
});

test('10.3 maintenance history appears in the room record, stays after closure, and is visible only to permitted users', async () => {
  const room = await T.room('302'); const full = (await call('fom', 'GET', `/rooms/${room._id}`)).data; const hist = full.maintenanceHistory; assert.ok(hist);
  const leak = hist.issues.find((i) => i._id === T.leak); assert.ok(leak); assert.equal(leak.status, 'Verified'); assert.equal(leak.assignedToName, 'tech1'); assert.equal(leak.roomImpact.state, 'Released'); assert.ok(leak.roomImpact.roomReleasedAt); assert.equal(leak.roomImpact.roomRestoredTo, 'Available');
  assert.ok(hist.issues.length >= 2); assert.ok(hist.roomEvents.some((e) => e.action === 'maintenance-out-of-order')); assert.ok(hist.roomEvents.some((e) => e.action === 'maintenance-restored'));
  const i1 = hist.issues.find((i) => i._id === T.i1); assert.equal(i1.photos.filter((p) => p.kind === 'before').length, 1); assert.equal(i1.photos.filter((p) => p.kind === 'after').length, 1);
  const hk = (await call('gm', 'GET', `/rooms/${(await T.room('307'))._id}`)).data.maintenanceHistory.issues.find((i) => String(i._id) === String(T.partsIssue)); assert.ok(hk.parts.length >= 2); assert.equal(hk.cost.amountMinor, 135000);
  assert.equal((await call('rec', 'GET', `/rooms/${room._id}`)).data.maintenanceHistory, undefined);
  assert.equal((await call('rec', 'GET', `/maintenance/rooms/${room._id}/history`)).status, 403);
});

test('10.3 damage report -> maintenance issue only by explicit action, once per report', async () => {
  const room = await T.room('304'); const rep = await call('hk', 'POST', '/housekeeping/reports', { kind: 'Damage', title: 'Cracked mirror', room: room._id, clientKey: ck() }); assert.equal(rep.status, 201, JSON.stringify(rep));
  const rid = rep.data._id || rep.data.report?._id;
  assert.equal(await M.MaintenanceIssue.countDocuments({ housekeepingReport: rid }), 0);                                          // nothing automatic
  const r = await report('hk', { title: 'Cracked mirror', category: 'Furniture', room: room._id, housekeepingReport: rid }); assert.equal(r.status, 201, JSON.stringify(r)); assert.equal(r.data.source, 'Housekeeping Report');
  assert.equal((await report('hk', { title: 'Cracked mirror again', housekeepingReport: rid })).status, 409);
  assert.equal(String((await M.HousekeepingReport.findById(rid)).maintenance.requestRef), r.data._id);
});

/* ------------------------------------------------------------------ 10.4 preventive maintenance */
test('10.4 equipment register: unique codes, immutable code, reasons for deactivation, permissions, nothing pre-filled', async () => {
  assert.equal(await M.MaintenanceEquipment.countDocuments({ assetCode: { $ne: 'AC-302' } }), 0);                                // no invented register
  assert.equal((await call('rest', 'POST', '/maintenance/equipment', { assetCode: 'X1', name: 'Nope', category: 'Lift' })).status, 403);
  assert.equal((await call('gm', 'POST', '/maintenance/equipment', { assetCode: 'AC-302', name: 'Dup', category: 'Lift' })).status, 409);
  assert.equal((await call('gm', 'POST', '/maintenance/equipment', { assetCode: 'X2', name: 'Bad cat', category: 'Painting' })).status, 400);
  const lift = await call('gm', 'POST', '/maintenance/equipment', { assetCode: 'LIFT-1', name: 'Passenger lift', category: 'Lift', department: 'Management', location: 'Lobby', manufacturer: 'M', serialNumber: 'S1' }); assert.equal(lift.status, 201); T.lift = lift.data._id;
  assert.equal((await call('gm', 'PUT', `/maintenance/equipment/${T.lift}`, { assetCode: 'LIFT-2' })).status, 400);
  assert.equal((await call('gm', 'PUT', `/maintenance/equipment/${T.lift}`, { location: 'Main lobby' })).data.location, 'Main lobby');
  assert.equal((await call('gm', 'POST', `/maintenance/equipment/${T.lift}/deactivate`, {})).status, 400);
  const detail = (await call('gm', 'GET', `/maintenance/equipment/${T.eq}`)).data; assert.ok(detail.issues.some((i) => i.reference)); assert.ok(Array.isArray(detail.schedules));
  assert.ok(list(await call('fom', 'GET', '/maintenance/equipment')).length >= 2);
});

test('10.4 schedules: configurable, no assumed frequency, inert when incomplete, validated', async () => {
  const bare = await call('gm', 'POST', '/maintenance/schedules', { title: 'Lift service', equipment: T.lift }); assert.equal(bare.status, 201); assert.equal(bare.data.frequency, undefined); assert.equal(bare.data.nextDueDate, undefined); T.bare = bare.data._id;
  const g = await call('gm', 'POST', `/maintenance/schedules/${T.bare}/generate`); assert.equal(g.status, 409); assert.match(g.message, /no valid frequency/);
  assert.equal((await call('gm', 'POST', '/maintenance/schedules', { title: 'Bad freq', equipment: T.lift, frequency: { unit: 'fortnight', every: 1 } })).status, 400);
  assert.equal((await call('gm', 'POST', '/maintenance/schedules', { title: 'Bad every', equipment: T.lift, frequency: { unit: 'month', every: 0 } })).status, 400);
  assert.equal((await call('gm', 'POST', '/maintenance/schedules', { title: 'Bad date', equipment: T.lift, firstDueDate: '31/12/2026' })).status, 400);
  assert.equal((await call('rest', 'POST', '/maintenance/schedules', { title: 'Not allowed', equipment: T.lift })).status, 403);
  assert.equal((await call('gm', 'POST', '/maintenance/schedules', { title: 'Ghost', equipment: '0'.repeat(24) })).status, 400);
  const noDate = await call('gm', 'POST', '/maintenance/schedules', { title: 'Has frequency, no date', equipment: T.lift, frequency: { unit: 'month', every: 3 } }); assert.equal((await call('gm', 'POST', `/maintenance/schedules/${noDate.data._id}/generate`)).status, 409);
  const due = (await call('gm', 'GET', '/maintenance/schedules/due')).data; assert.ok(due.incomplete.some((s) => s.title === 'Lift service')); assert.ok(!due.overdue.some((s) => s.title === 'Lift service'));
  assert.equal((await M.PreventiveOccurrence.countDocuments({})), 0);
});

test('10.4 generating work is idempotent; overdue / upcoming views; completion records history and moves the due date; inactive schedules do not generate', async (t) => {
  const first = ymd(-3); const s = await call('gm', 'POST', '/maintenance/schedules', { title: 'Monthly AC service', equipment: T.eq, description: 'Clean filters; check gas', frequency: { unit: 'month', every: 1 }, firstDueDate: first, assignedTo: T.tech1Id, priority: 'Low' }); assert.equal(s.status, 201, JSON.stringify(s)); const sid = s.data._id;
  assert.match(s.data.scheduleNumber, /^PM-\d{4}$/);
  const soon = await call('gm', 'POST', '/maintenance/schedules', { title: 'Quarterly lift check', equipment: T.lift, frequency: { unit: 'month', every: 3 }, firstDueDate: ymd(5) }); const soonId = soon.data._id;
  let due = (await call('gm', 'GET', '/maintenance/schedules/due')).data; assert.ok(due.overdue.some((x) => x._id === sid)); assert.ok(due.upcoming.some((x) => x._id === soonId)); assert.ok(!due.upcoming.some((x) => x._id === sid));
  assert.equal((await call('gm', 'POST', `/maintenance/schedules/${soonId}/generate`)).status, 409);                             // not due yet
  const g1 = await call('gm', 'POST', `/maintenance/schedules/${sid}/generate`); assert.equal(g1.status, 201, JSON.stringify(g1)); assert.equal(g1.data.source, 'Preventive'); assert.equal(g1.data.equipmentCode, 'AC-302'); assert.equal(g1.data.category, 'Air conditioning'); assert.equal(g1.data.priority, 'Low');
  assert.equal(g1.data.status, 'Assigned'); assert.equal(g1.data.assignedToName, 'tech1'); assert.match(g1.data.description, /Clean filters/);
  const g2 = await call('gm', 'POST', `/maintenance/schedules/${sid}/generate`); assert.equal(g2.status, 200); assert.equal(g2.replayed, true); assert.equal(g2.data._id, g1.data._id);
  const all = await call('gm', 'POST', '/maintenance/schedules/generate-due'); assert.ok(all.data.skipped.some((x) => x.schedule === s.data.scheduleNumber && /already generated/.test(x.reason)));
  assert.equal(await M.PreventiveOccurrence.countDocuments({ schedule: sid }), 1); assert.equal(await M.MaintenanceIssue.countDocuments({ 'preventive.schedule': sid }), 1);
  due = (await call('gm', 'GET', '/maintenance/schedules/due')).data; assert.equal(due.overdue.find((x) => x._id === sid).generated, true);
  assert.equal((await call('gm', 'PUT', `/maintenance/schedules/${sid}`, { frequency: { unit: 'week', every: 2 } })).status, 409);       // work for this date is open
  const id = g1.data._id; await call('tech1', 'POST', `/maintenance/issues/${id}/start`); await call('tech1', 'POST', `/maintenance/issues/${id}/complete`, { notes: 'Filters cleaned' });
  assert.equal((await M.PreventiveOccurrence.findOne({ schedule: sid })).status, 'Open');                                         // technician completion alone does not close it
  assert.equal((await call('gm', 'POST', `/maintenance/issues/${id}/verify`, {})).status, 200);
  const occ = await M.PreventiveOccurrence.findOne({ schedule: sid }); assert.equal(occ.status, 'Completed'); assert.equal(occ.completionNotes, 'Filters cleaned');
  const after = (await call('gm', 'GET', `/maintenance/schedules/${sid}`)).data; const d = new Date(`${first}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1);
  assert.equal(after.nextDueDate.slice(0, 10), d.toISOString().slice(0, 10)); assert.equal(after.completedCount, 1); assert.equal(after.occurrences.length, 1); assert.equal(after.occurrences[0].issueReference, g1.data.reference);
  assert.equal((await call('gm', 'POST', `/maintenance/schedules/${sid}/generate`)).status, 409);                                 // next occurrence is in the future
  await call('gm', 'PUT', `/maintenance/schedules/${sid}`, { nextDueDate: ymd(-1) });
  const sid2 = (await call('gm', 'POST', '/maintenance/schedules', { title: 'Inactive probe', equipment: T.lift, frequency: { unit: 'day', every: 7 }, firstDueDate: ymd(-2) })).data._id;
  assert.equal((await call('gm', 'POST', `/maintenance/schedules/${sid2}/deactivate`, {})).status, 400);
  await call('gm', 'POST', `/maintenance/schedules/${sid2}/deactivate`, { reason: 'Lift out of service' });
  assert.equal((await call('gm', 'POST', `/maintenance/schedules/${sid2}/generate`)).status, 409);
  const sweep = await call('gm', 'POST', '/maintenance/schedules/generate-due'); assert.ok(!sweep.data.generated.some((x) => x.schedule === 'inactive'));
  assert.equal(await M.PreventiveOccurrence.countDocuments({ schedule: sid2 }), 0);
  await call('gm', 'POST', `/maintenance/equipment/${T.lift}/deactivate`, { reason: 'Decommissioned' });
  const sid3 = (await call('gm', 'POST', '/maintenance/schedules', { title: 'Equipment-inactive probe', equipment: T.eq, frequency: { unit: 'day', every: 7 }, firstDueDate: ymd(-2) })).data._id;
  await call('gm', 'POST', `/maintenance/equipment/${T.eq}/deactivate`, { reason: 'Replaced' }); assert.equal((await call('gm', 'POST', `/maintenance/schedules/${sid3}/generate`)).status, 409);
  await call('gm', 'POST', `/maintenance/equipment/${T.eq}/activate`, {});
  T.pmSchedule = sid;
});

test('10.4 parallel generation of the same occurrence creates exactly one work item; skipping and date arithmetic behave', async (t) => {
  const { nextDue } = require('../services/maintenance/preventive'); const D = (s) => new Date(`${s}T00:00:00Z`); const iso = (d) => d.toISOString().slice(0, 10);
  const mk = (o) => ({ frequency: { unit: 'month', every: 1 }, basis: 'dueDate', firstDueDate: D('2026-01-31'), anchorDate: D('2026-01-31'), ...o });
  assert.equal(iso(nextDue(mk({}), D('2026-01-31'), D('2026-01-31'))), '2026-02-28');                                            // month-end clamp
  assert.equal(iso(nextDue(mk({ anchorDate: D('2026-01-31') }), D('2026-02-28'), D('2026-02-28'))), '2026-03-31');               // no drift to the 28th
  assert.equal(iso(nextDue(mk({ firstDueDate: D('2026-01-01'), anchorDate: D('2026-01-01') }), D('2026-01-01'), D('2026-03-20'))), '2026-04-01');   // late completion: missed intervals are not back-filled
  assert.equal(iso(nextDue(mk({ basis: 'completionDate' }), D('2026-01-01'), D('2026-01-10'))), '2026-02-10');
  assert.equal(iso(nextDue(mk({ frequency: { unit: 'week', every: 2 }, firstDueDate: D('2026-01-05'), anchorDate: D('2026-01-05') }), D('2026-01-05'), D('2026-01-05'))), '2026-01-19');
  assert.equal(nextDue(mk({ frequency: undefined }), D('2026-01-01'), D('2026-01-01')), null);
  const e = (await call('gm', 'POST', '/maintenance/equipment', { assetCode: 'GEN-1', name: 'Generator', category: 'Electrical' })).data._id;
  const s = (await call('gm', 'POST', '/maintenance/schedules', { title: 'Generator test run', equipment: e, frequency: { unit: 'week', every: 1 }, firstDueDate: ymd(-1) })).data._id;
  if (c.concurrency(t)) {
    const rs = await Promise.all(Array.from({ length: 8 }, () => call('gm', 'POST', `/maintenance/schedules/${s}/generate`))); assert.ok(rs.every((r) => [200, 201].includes(r.status)), JSON.stringify(rs.map((r) => r.status)));
    assert.equal(new Set(rs.map((r) => r.data?._id)).size, 1); assert.equal(await M.PreventiveOccurrence.countDocuments({ schedule: s }), 1); assert.equal(await M.MaintenanceIssue.countDocuments({ 'preventive.schedule': s }), 1);
  } else await call('gm', 'POST', `/maintenance/schedules/${s}/generate`);
  assert.equal((await call('gm', 'POST', `/maintenance/schedules/${s}/skip`, { reason: 'x' })).status, 409);                         // work exists: cancel it instead
  const issue = await M.MaintenanceIssue.findOne({ 'preventive.schedule': s }); assert.equal((await call('gm', 'POST', `/maintenance/issues/${issue._id}/cancel`, { reason: 'Not needed this week' })).status, 200);
  assert.equal((await M.PreventiveOccurrence.findOne({ schedule: s })).status, 'Cancelled');
  const re = await call('gm', 'POST', `/maintenance/schedules/${s}/generate`); assert.equal(re.status, 201); assert.notEqual(re.data._id, String(issue._id)); assert.equal((await M.PreventiveOccurrence.findOne({ schedule: s })).attempts, 2);   // cancelled work can be regenerated for the same date
  const i2 = re.data._id; await call('gm', 'POST', `/maintenance/issues/${i2}/cancel`, { reason: 'again' });
  const sk = await call('gm', 'POST', `/maintenance/schedules/${s}/skip`, { reason: 'Generator being replaced' }); assert.equal(sk.status, 200); assert.ok(new Date(sk.data.nextDueDate) > new Date(ymd(-1)));
  assert.equal((await M.PreventiveOccurrence.findOne({ schedule: s })).status, 'Skipped');
});

test('dashboard figures come from persisted records', async () => {
  const d = (await call('gm', 'GET', '/maintenance/overview')).data; const total = (await call('gm', 'GET', '/maintenance/issues?open=1&limit=300')).total;
  assert.equal(d.open, total); assert.equal(d.urgent, (await call('gm', 'GET', '/maintenance/issues?open=1&urgent=1')).total); assert.equal(d.unassigned, (await call('gm', 'GET', '/maintenance/issues?status=Reported')).total);
  assert.equal(d.verified, (await call('gm', 'GET', '/maintenance/issues?status=Verified')).total); assert.equal(d.verified, await M.MaintenanceIssue.countDocuments({ status: 'Verified' }));
  assert.equal(d.awaitingVerification, await M.MaintenanceIssue.countDocuments({ status: 'Awaiting Verification' })); assert.ok(d.preventive && 'overdue' in d.preventive && 'upcoming' in d.preventive);
  const hk = (await call('hk', 'GET', '/maintenance/overview')).data; assert.ok(hk.open <= d.open); assert.equal(hk.preventive, undefined);
  assert.equal((await call('tech2', 'GET', '/maintenance/overview')).status, 200);
});

/* ------------------------------------------------------------------ configuration, migration, audit, regression guards */
test('migration is idempotent, adds permissions safely, creates no Maintenance Manager role and does not reset roles, users or stock', async () => {
  const { runMigrations } = require('../migrations'); const perms = await M.Permission.countDocuments({ code: /^maintenance\./ }); assert.equal(perms, 16);
  const snap = async () => ({ roles: await M.Role.countDocuments(), users: await M.User.countDocuments(), perm: await M.Permission.countDocuments(), mig: await M.Migration.countDocuments(), gm: (await M.Role.findOne({ key: 'general_manager' })).permissions.length, rooms: await M.Room.countDocuments(), stock: await stockOf('T-MNT-BULB', 'Maintenance') });
  const a = await snap(); await runMigrations({}); await runMigrations({}); const b = await snap(); assert.deepEqual(b, a);
  assert.equal(await M.Role.countDocuments({ name: /maintenance manager/i }), 0);
  const tech = await M.Role.findOne({ key: 'technician' }); assert.ok(tech.permissions.includes('maintenance.repair.update')); assert.ok(!tech.permissions.includes('maintenance.repair.verify')); assert.ok(!tech.permissions.includes('maintenance.issue.assign'));
  const gm = await M.Role.findOne({ key: 'general_manager' }); assert.ok(['maintenance.repair.verify', 'maintenance.issue.assign'].every((p) => gm.permissions.includes(p)));
  const fom = await M.Role.findOne({ key: 'front_office_manager' }); assert.ok(!fom.permissions.includes('maintenance.repair.verify'));
  // an older database: a default role missing the new grant gets it once, a hand-edited role is not touched afterwards
  await M.Role.updateOne({ key: 'bar_manager' }, { $pull: { permissions: 'maintenance.issue.create' } }); await M.Migration.deleteOne({ key: 'phase10-role:bar_manager' }); await runMigrations({});
  assert.ok((await M.Role.findOne({ key: 'bar_manager' })).permissions.includes('maintenance.issue.create'));
  await M.Role.updateOne({ key: 'bar_manager' }, { $pull: { permissions: 'maintenance.issue.create' } }); await runMigrations({}); assert.ok(!(await M.Role.findOne({ key: 'bar_manager' })).permissions.includes('maintenance.issue.create'));
  await M.Role.updateOne({ key: 'bar_manager' }, { $addToSet: { permissions: 'maintenance.issue.create' } });
});

test('settings: validated, audited, persisted; defaults impose no urgency policy', async () => {
  const s = (await call('gm', 'GET', '/maintenance/settings')).data; assert.equal(s.urgent.criteria.enabled, false); assert.deepEqual(s.urgent.recipients.users, []); assert.deepEqual(s.urgent.recipients.roles, []); assert.deepEqual(s.verification.eligibleRoles, []); assert.equal(s.preventive.autoGenerate, false);
  assert.equal((await call('gm', 'PUT', '/maintenance/settings', { defaultPriority: 'Nope' })).status, 400); assert.equal((await call('gm', 'PUT', '/maintenance/settings', { urgent: { criteria: { enabled: true, priorities: ['Nope'] } } })).status, 400);
  assert.equal((await call('gm', 'PUT', '/maintenance/settings', { repair: { requireAfterPhoto: true }, preventive: { upcomingDays: 30 } })).status, 200);
  const r = (await report('rest', { title: 'Needs after photo' })).data._id; await call('gm', 'POST', `/maintenance/issues/${r}/assign`, { userId: T.tech1Id }); await call('tech1', 'POST', `/maintenance/issues/${r}/start`);
  assert.equal((await call('tech1', 'POST', `/maintenance/issues/${r}/complete`, {})).status, 400); await call('tech1', 'POST', `/maintenance/issues/${r}/photos?kind=after`, PNG, { 'Content-Type': 'image/png' }); assert.equal((await call('tech1', 'POST', `/maintenance/issues/${r}/complete`, {})).status, 200);
  await call('gm', 'PUT', '/maintenance/settings', { repair: { requireAfterPhoto: false }, preventive: { upcomingDays: 14 } });
  assert.ok(await M.AuditLog.exists({ module: 'Maintenance', entityLabel: 'Maintenance settings' }));
});

test('audit trail covers reporting, assignment, repair, parts, cost, verification, room status, equipment and schedules', async () => {
  const has = (q) => M.AuditLog.exists({ module: 'Maintenance', ...q });
  for (const q of [{ action: 'create', entity: 'MaintenanceIssue' }, { action: 'update', entityLabel: /reassigned/ }, { action: 'status', entityLabel: /started/ }, { action: 'create', entity: 'MaintenancePartUse' }, { entityLabel: /repair cost/ },
    { action: 'approve' }, { action: 'reject' }, { entity: 'Room', entityLabel: /→/ }, { entity: 'MaintenanceEquipment', action: 'create' }, { entity: 'PreventiveSchedule', action: 'create' }, { entity: 'PreventiveSchedule', entityLabel: /completed for/ }, { action: 'notify' }]) assert.ok(await has(q), JSON.stringify(q));
  assert.equal(await M.MaintenanceIssue.countDocuments({ status: 'Cancelled' }) > 0, true);                                                                 // cancelled records still exist: nothing is hard-deleted
});

test('regression guards: Phase 2 room controls, Phase 4 stock totals and Phase 5 gates still behave', async () => {
  const room = await T.room('301'); await M.Room.updateOne({ _id: room._id }, { status: 'Available', blocked: false, outOfOrder: false });
  assert.equal((await call('fom', 'PATCH', `/rooms/${room._id}/status`, { status: 'Blocked' })).status, 400);                                               // reason still mandatory
  assert.equal((await call('fom', 'PATCH', `/rooms/${room._id}/status`, { status: 'Out of Order', reason: 'Manual test' })).status, 200);
  assert.equal((await call('fom', 'PATCH', `/rooms/${room._id}/status`, { status: 'Vacant & Clean' })).status, 200);                                         // no maintenance issue holds it: the manual path is unchanged
  const sums = await M.StockBalance.aggregate([{ $group: { _id: null, q: { $sum: '$qtyQ' } } }]); assert.ok(sums[0].q >= 0);
  const rec = await call('store', 'GET', '/inventory/reconcile'); assert.ok([200, 404].includes(rec.status));
  assert.equal((await call('rec', 'GET', '/maintenance/overview')).status, 403);
  assert.equal((await call('accounts', 'POST', '/maintenance/issues', { title: 'Accounts printer power fault', category: 'Electrical', priority: 'Low' }, { 'Idempotency-Key': ck() })).status, 201);
});
