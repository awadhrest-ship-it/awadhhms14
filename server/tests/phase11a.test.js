// Phase 11 (A) - employee records, documents, shifts, attendance, leave, weekly off, overtime, biometric boundary.
// Requires a real MongoDB: MONGO_URI=mongodb://127.0.0.1:27017/awadh_test node --test tests/phase11a.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, ymd } = require('./helpers');
const M = require('../models');

let c; const call = (...a) => c.call(...a);
const LOGINS = { owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', fom: 'fom@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', rest: 'restaurant@awadhpalace.test', rec: 'reception@awadhpalace.test', accounts: 'accounts@awadhpalace.test', director: 'director@awadhpalace.test' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const T = {}; let n = 0;
const notes = async (who) => (await call(who, 'GET', '/notifications')).data;
async function mkEmp(fields, login) {   // created by the owner; returns the employee (and a logged-in token name when a login was requested)
  const body = { fullName: fields.fullName || `Test Person ${++n}`, department: 'Housekeeping', ...fields }; if (login) body.login = { email: login.email, password: 'Awadh@123', role: T.roles[login.role]._id };
  const r = await call('owner', 'POST', '/staff/employees', body); assert.equal(r.status, 201, JSON.stringify(r));
  if (login) { const l = await call(null, 'POST', '/auth/login', { email: login.email, password: 'Awadh@123' }); assert.equal(l.status, 200); c.tokens[login.as] = l.token; }
  return r.data;
}
const tpl = (body) => call('gm', 'POST', '/staff/shifts/templates', body);
const assign = (body) => call('gm', 'POST', '/staff/shifts/assignments', body);
async function mkShift(name, type, intervals) { const r = await tpl({ name, type, intervals }); assert.equal(r.status, 201, JSON.stringify(r)); return r.data; }

before(async () => {
  c = await boot(LOGINS);
  T.roles = Object.fromEntries((await call('owner', 'GET', '/roles')).data.map((r) => [r.key, r]));
  T.hkStaff = await mkEmp({ fullName: 'HK Staff One', designation: 'Room attendant' }, { email: 'p11-hk1@awadhpalace.test', role: 'housekeeping_staff', as: 'hkstaff1' });
  T.hkStaff2 = await mkEmp({ fullName: 'HK Staff Two' }, { email: 'p11-hk2@awadhpalace.test', role: 'housekeeping_staff', as: 'hkstaff2' });
  T.chef = await mkEmp({ fullName: 'Chef One', department: 'Kitchen' }, { email: 'chef1@awadhpalace.test', role: 'chef', as: 'chef1' });
  T.morning = await mkShift('Morning (test)', 'Morning', [{ start: '06:00', end: '14:00' }]);
  T.night = await mkShift('Night (test)', 'Night', [{ start: '22:00', end: '06:00' }]);
});
after(async () => { await c.close(); });

/* ================= 11.1 employee records ================= */
test('11.1 create employee with a linked login; list / get / search / filter / paginate; no password or salary in responses', async () => {
  assert.match(T.hkStaff.employeeCode, /^EMP-\d{4}$/); assert.ok(T.hkStaff.user, 'login linked');
  const u = await M.User.findById(T.hkStaff.user).populate('role'); assert.equal(u.role.key, 'housekeeping_staff'); assert.equal(u.department, 'Housekeeping');
  const list = await call('owner', 'GET', '/staff/employees?q=HK%20Staff&limit=1&page=1'); assert.equal(list.status, 200); assert.equal(list.data.length, 1); assert.ok(list.total >= 2); assert.ok(list.pages >= 2);
  const f = await call('owner', 'GET', '/staff/employees?department=Kitchen&status=Active'); assert.ok(f.data.every((e) => e.department === 'Kitchen'));
  const got = await call('owner', 'GET', `/staff/employees/${T.hkStaff._id}`); const text = JSON.stringify([list, got]); assert.ok(!/password|salary|amountMinor/i.test(text), 'no secrets or salary in employee payloads');
  const sum = await call('owner', 'GET', '/staff/employees/summary'); assert.ok(sum.data.total >= 12); assert.ok(sum.data.byDepartment.length > 3);
});
test('11.1 an employee without a login is supported; device IDs are unique; unknown fields are rejected (no mass assignment)', async () => {
  const e = await mkEmp({ fullName: 'No Login Person', biometricIds: ['DUP-1'] }); assert.equal(e.user, undefined);
  const dup = await call('owner', 'POST', '/staff/employees', { fullName: 'Other', department: 'Kitchen', biometricIds: ['DUP-1'] }); assert.equal(dup.status, 409);
  const mass = await call('owner', 'POST', '/staff/employees', { fullName: 'Hacker', department: 'Kitchen', employmentStatus: 'Left', salary: 99999 }); assert.equal(mass.status, 400);
  const mass2 = await call('owner', 'PUT', `/staff/employees/${e._id}`, { employeeCode: 'EMP-9999' }); assert.equal(mass2.status, 400);
});
test('11.1 authorization: department managers see only their own department; employees and other roles are blocked', async () => {
  const hk = await call('hk', 'GET', '/staff/employees'); assert.equal(hk.status, 200); assert.ok(hk.data.every((e) => e.department === 'Housekeeping'));
  assert.equal((await call('hk', 'GET', `/staff/employees/${T.chef._id}`)).status, 404, 'other department hidden (404, not 403)');
  assert.equal((await call('hk', 'POST', '/staff/employees', { fullName: 'X', department: 'Housekeeping' })).status, 403);
  assert.equal((await call('hkstaff1', 'GET', '/staff/employees')).status, 403);
  assert.equal((await call('hkstaff1', 'PUT', `/staff/employees/${T.hkStaff._id}`, { designation: 'Boss' })).status, 403);
  assert.equal((await call('rec', 'GET', '/staff/employees')).status, 403);
  assert.equal((await call(null, 'GET', '/staff/employees')).status, 401);
  const dir = await call('director', 'GET', '/staff/employees'); assert.equal(dir.status, 200); assert.ok(dir.total >= 12, 'Director sees all (view only)');
  assert.equal((await call('director', 'PUT', `/staff/employees/${T.chef._id}`, { designation: 'x' })).status, 403);
});
test('11.1 a person can read their own record but not others, and sees no internal notes or history', async () => {
  const own = await call('hkstaff1', 'GET', `/staff/employees/${T.hkStaff._id}`); assert.equal(own.status, 200); assert.equal(own.data.history, undefined); assert.equal(own.data.notes, undefined); assert.equal(own.data.isSelf, true);
  assert.equal((await call('hkstaff1', 'GET', `/staff/employees/${T.hkStaff2._id}`)).status, 404);
});
test('11.1 editing is audited with history; department / role change on a linked login follows Phase 1 rules', async () => {
  const up = await call('gm', 'PUT', `/staff/employees/${T.hkStaff._id}`, { designation: 'Senior attendant', phone: '9000000001' }); assert.equal(up.status, 200); assert.equal(up.data.designation, 'Senior attendant');
  const got = await call('gm', 'GET', `/staff/employees/${T.hkStaff._id}`); assert.ok(got.data.history.some((h) => h.action === 'updated' && h.changes.designation));
  assert.ok(await M.AuditLog.findOne({ entity: 'Employee', entityId: T.hkStaff._id, action: 'update' }));
  // a role that may edit employees but NOT users may not move a linked employee between departments / roles
  const role = await call('owner', 'POST', '/roles', { name: 'HR Clerk (test)', permissions: ['staff.employee.view', 'staff.employee.viewAll', 'staff.employee.edit', 'staff.self.view'] }); assert.equal(role.status, 201);
  await mkEmp({ fullName: 'Clerk', department: 'Management' }, { email: 'clerk@awadhpalace.test', role: 'hotel_owner', as: 'tmp' });   // owner role used only to create the login; replaced below
  const u = await call('owner', 'POST', '/users', { name: 'Clerk Two', email: 'clerk2@awadhpalace.test', password: 'Awadh@123', role: role.data._id, department: 'Management' }); assert.equal(u.status, 201);
  c.tokens.clerk = (await call(null, 'POST', '/auth/login', { email: 'clerk2@awadhpalace.test', password: 'Awadh@123' })).token;
  const mv = await call('clerk', 'PUT', `/staff/employees/${T.hkStaff._id}`, { department: 'Kitchen' }); assert.equal(mv.status, 403, 'needs users.edit');
  assert.equal((await M.User.findById(T.hkStaff.user)).department, 'Housekeeping');
  const rl = await call('clerk', 'PUT', `/staff/employees/${T.hkStaff._id}`, { role: T.roles.hotel_owner._id }); assert.equal(rl.status, 403);
  assert.equal((await call('clerk', 'PUT', `/staff/employees/${T.hkStaff._id}`, { designation: 'Attendant' })).status, 200, 'plain profile edits are fine');
  // GM holds users.edit: the login moves with the employee, and the Users change is audited too
  const t = await mkEmp({ fullName: 'Mover', department: 'Housekeeping' }, { email: 'mover@awadhpalace.test', role: 'housekeeping_staff', as: 'mover' });
  const ok = await call('gm', 'PUT', `/staff/employees/${t._id}`, { department: 'Kitchen' }); assert.equal(ok.status, 200); assert.equal((await M.User.findById(t.user)).department, 'Kitchen');
  assert.ok(await M.AuditLog.findOne({ module: 'Users', entityId: t.user, action: 'update' }));
});
test('11.1 role grant rule: an employee cannot be given a role holding permissions the actor lacks', async () => {
  const e = await mkEmp({ fullName: 'Role Target' });
  const r = await call('gm', 'PUT', `/staff/employees/${e._id}`, { role: T.roles.hotel_owner._id }); assert.equal(r.status, 403, 'the Owner role holds users.delete, which the General Manager does not');
  const ok = await call('gm', 'PUT', `/staff/employees/${e._id}`, { role: T.roles.housekeeping_staff._id }); assert.equal(ok.status, 200, 'a role within the actor\'s own permissions is fine');
  assert.equal((await call('gm', 'POST', '/staff/employees', { fullName: 'Escalate', department: 'Management', login: { email: 'esc@awadhpalace.test', password: 'Awadh@123', role: T.roles.hotel_owner._id } })).status, 403, 'creating a login obeys the same rule');
  assert.equal(await M.User.countDocuments({ email: 'esc@awadhpalace.test' }), 0);
});
test('11.1 status: Inactive / Left never touches the login unless explicitly requested by someone holding users.delete', async () => {
  const e = await mkEmp({ fullName: 'Leaver' }, { email: 'leaver@awadhpalace.test', role: 'housekeeping_staff', as: 'leaver' });
  const i = await call('gm', 'POST', `/staff/employees/${e._id}/status`, { status: 'Inactive', note: 'long absence' }); assert.equal(i.status, 200); assert.equal((await M.User.findById(e.user)).active, true, 'login untouched');
  const d = await call('gm', 'POST', `/staff/employees/${e._id}/status`, { status: 'Left', deactivateLogin: true }); assert.equal(d.status, 403, 'GM lacks users.delete');
  const o = await call('owner', 'POST', `/staff/employees/${e._id}/status`, { status: 'Left', leftOn: ymd(0), deactivateLogin: true }); assert.equal(o.status, 200); assert.equal((await M.User.findById(e.user)).active, false);
  assert.ok(await M.AuditLog.findOne({ module: 'Users', entityId: e.user, action: 'delete' }));
  assert.equal((await call('hk', 'POST', `/staff/employees/${T.hkStaff._id}/status`, { status: 'Inactive' })).status, 403);
});
test('11.1 link an existing login; one login belongs to one employee; backfill is idempotent', async () => {
  const u = await call('owner', 'POST', '/users', { name: 'Orphan Login', email: 'orphan@awadhpalace.test', password: 'Awadh@123', role: T.roles.chef._id, department: 'Kitchen' });
  const un = await call('owner', 'GET', '/staff/employees/unlinked-users'); assert.ok(un.data.some((x) => x._id === u.data._id));
  const e = await call('owner', 'POST', '/staff/employees', { fullName: 'Orphan', department: 'Kitchen', userId: u.data._id }); assert.equal(e.status, 201); assert.equal(e.data.user, u.data._id);
  assert.equal((await call('owner', 'POST', '/staff/employees', { fullName: 'Second', department: 'Kitchen', userId: u.data._id })).status, 409);
  const b1 = await call('owner', 'POST', '/staff/employees/backfill', {}); const b2 = await call('owner', 'POST', '/staff/employees/backfill', {}); assert.equal(b2.data.created, 0, `second backfill creates nothing (first made ${b1.data.created})`);
});
test('11.1 documents: stored outside MongoDB, protected by permission, never public, archived with a reason and audited', async () => {
  const up = await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/documents?type=ID%20proof&name=Aadhaar`, PDF, { 'Content-Type': 'application/pdf' }); assert.equal(up.status, 201, JSON.stringify(up)); const id = up.data._id;
  const att = await M.Attachment.findById(id); assert.ok(att.storageKey && !att.toObject().data, 'bytes live in storage, not MongoDB'); assert.equal(att.entityType, 'Employee');
  const bad = await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/documents?type=ID&name=Fake`, Buffer.from('this is not a pdf or image at all'), { 'Content-Type': 'application/pdf' }); assert.equal(bad.status, 400);
  assert.equal((await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/documents?name=NoType`, PDF, { 'Content-Type': 'application/pdf' })).status, 400);
  const list = await call('gm', 'GET', `/staff/employees/${T.hkStaff._id}/documents`); assert.ok(list.data.some((d) => d._id === id && d.name === 'Aadhaar' && d.type === 'ID proof'));
  const file = await call('gm', 'GET', `/files/${id}`); assert.equal(file.status, 200);
  assert.equal((await call(null, 'GET', `/files/${id}`)).status, 401, 'URL alone grants nothing');
  assert.equal((await call('hk', 'GET', `/files/${id}`)).status, 403, 'department manager has no document permission');
  assert.equal((await call('hkstaff1', 'GET', `/files/${id}`)).status, 403, 'even the employee cannot open the file by id');
  assert.equal((await call('hk', 'GET', `/staff/employees/${T.hkStaff._id}/documents`)).status, 403);
  assert.equal((await call('hk', 'POST', `/staff/employees/${T.hkStaff._id}/documents?type=x&name=y`, PDF, { 'Content-Type': 'application/pdf' })).status, 403);
  assert.equal((await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/documents/${id}/archive`, {})).status, 400, 'reason required');
  assert.equal((await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/documents/${id}/archive`, { reason: 'Replaced by new copy' })).status, 200);
  assert.ok(!(await call('gm', 'GET', `/staff/employees/${T.hkStaff._id}/documents`)).data.some((d) => d._id === id));
  assert.equal((await call('gm', 'GET', `/files/${id}`)).status, 200, 'manager can still open an archived document');
  assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeDocument', action: 'create' })); assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeDocument', action: 'delete' }));
  const ph = await call('gm', 'POST', `/staff/employees/${T.hkStaff._id}/photo`, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), { 'Content-Type': 'image/png' }); assert.equal(ph.status, 201);
  assert.equal((await call('hkstaff1', 'GET', `/files/${ph.data.photo}`)).status, 200, 'own profile photo visible to self'); assert.equal((await call('hkstaff2', 'GET', `/files/${ph.data.photo}`)).status, 403);
});

/* ================= 11.2 shifts ================= */
test('11.2 all six shift types; overnight and split handled; invalid patterns rejected; timings are never defaulted', async () => {
  assert.equal(T.night.scheduledMinutes, 480); assert.equal(T.night.crossesMidnight, true); assert.equal(T.morning.crossesMidnight, false);
  const ev = await mkShift('Evening (test)', 'Evening', [{ start: '14:00', end: '22:00' }]); assert.equal(ev.scheduledMinutes, 480);
  const split = await mkShift('Split (test)', 'Split', [{ start: '16:00', end: '20:00' }, { start: '07:00', end: '11:00' }]); assert.equal(split.scheduledMinutes, 480); assert.equal(split.intervals[0].start, '07:00');
  const custom = await mkShift('Custom (test)', 'Custom', [{ start: '10:00', end: '19:30' }]); assert.equal(custom.scheduledMinutes, 570);
  const rot = await tpl({ name: 'Rotating (test)', type: 'Rotating', rotation: [{ shift: T.morning._id, days: 2 }, { shift: T.night._id, days: 2 }, { shift: null, days: 1 }] }); assert.equal(rot.status, 201, JSON.stringify(rot));
  Object.assign(T, { evening: ev, split, custom, rotating: rot.data });
  const all = await call('gm', 'GET', '/staff/shifts/templates'); assert.deepEqual([...new Set(all.data.map((t) => t.type))].sort(), ['Custom', 'Evening', 'Morning', 'Night', 'Rotating', 'Split']);
  assert.equal((await tpl({ name: 'Bad split', type: 'Split', intervals: [{ start: '07:00', end: '11:00' }] })).status, 400);
  assert.equal((await tpl({ name: 'Bad morning', type: 'Morning', intervals: [{ start: '06:00', end: '10:00' }, { start: '11:00', end: '14:00' }] })).status, 400);
  assert.equal((await tpl({ name: 'Zero', type: 'Custom', intervals: [{ start: '09:00', end: '09:00' }] })).status, 400);
  assert.equal((await tpl({ name: 'Overlap', type: 'Custom', intervals: [{ start: '06:00', end: '12:00' }, { start: '11:00', end: '14:00' }] })).status, 400);
  assert.equal((await tpl({ name: 'No times', type: 'Custom' })).status, 400);
  assert.equal((await tpl({ name: 'Rot of rot', type: 'Rotating', rotation: [{ shift: rot.data._id, days: 1 }] })).status, 400);
  assert.equal((await tpl({ name: 'Morning (test)', type: 'Morning', intervals: [{ start: '05:00', end: '09:00' }] })).status, 409, 'unique name');
  assert.equal((await call('hkstaff1', 'POST', '/staff/shifts/templates', { name: 'Mine', type: 'Custom', intervals: [{ start: '01:00', end: '02:00' }] })).status, 403);
  const upd = await call('gm', 'PUT', `/staff/shifts/templates/${T.custom._id}`, { intervals: [{ start: '10:00', end: '18:00' }] }); assert.equal(upd.status, 200); assert.equal(upd.data.scheduledMinutes, 480);
  assert.equal((await call('gm', 'PUT', `/staff/shifts/templates/${T.custom._id}`, { type: 'Night' })).status, 400, 'type is fixed');
});
test('11.2 assignment: overlap (incl. overnight spill) is refused, back-to-back is fine, bulk by department is all-or-nothing', async () => {
  const e = await mkEmp({ fullName: 'Shift Overlap' }); const d = ymd(30);
  assert.equal((await assign({ shiftId: T.night._id, employeeId: e._id, fromDate: d, toDate: d })).status, 201);
  const next = ymd(31);
  assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: next, toDate: next })).status, 201, 'Night ends 06:00, Morning starts 06:00: back-to-back is allowed');
  const early = await mkShift('Early (test)', 'Custom', [{ start: '05:00', end: '13:00' }]); const bad = await assign({ shiftId: early._id, employeeId: e._id, fromDate: next, toDate: next });
  assert.equal(bad.status, 409); assert.ok(bad.details?.length, 'conflict details returned');
  assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: d, toDate: next })).status, 409, 'range overlapping both');
  assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: next, toDate: d })).status, 400, 'end before start');
  assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: d, toDate: ymd(900) })).status, 400, 'range cap');
  // bulk by department; one clashing person blocks everyone (nothing partially saved)
  const b1 = await mkEmp({ fullName: 'Bulk One', department: 'Kitchen' }); const b2 = await mkEmp({ fullName: 'Bulk Two', department: 'Kitchen' });
  const pre = await assign({ shiftId: T.morning._id, employeeId: b2._id, fromDate: ymd(60), toDate: ymd(60) }); assert.equal(pre.status, 201);
  const bulk = await assign({ shiftId: T.morning._id, employeeIds: [b1._id, b2._id], fromDate: ymd(60), toDate: ymd(60) }); assert.equal(bulk.status, 409);
  assert.equal(await M.ShiftAssignment.countDocuments({ employee: b1._id }), 0, 'all-or-nothing');
  const okBulk = await assign({ shiftId: T.evening._id, employeeIds: [b1._id, b2._id], fromDate: ymd(61), toDate: ymd(61) }); assert.equal(okBulk.status, 201); assert.equal(okBulk.data.created, 2);
  const dept = await call('hk', 'POST', '/staff/shifts/assignments', { shiftId: T.morning._id, department: 'Kitchen', fromDate: ymd(70), toDate: ymd(70) }); assert.equal(dept.status, 400, 'a manager cannot assign to another department');
  const own = await call('hk', 'POST', '/staff/shifts/assignments', { shiftId: T.morning._id, employeeId: T.hkStaff2._id, fromDate: ymd(70), toDate: ymd(70) }); assert.equal(own.status, 201, 'own department is fine');
  assert.equal((await call('hk', 'POST', '/staff/shifts/assignments', { shiftId: T.morning._id, employeeId: b1._id, fromDate: ymd(80), toDate: ymd(80) })).status, 400, 'other department employee');
  assert.equal((await call('hkstaff1', 'POST', '/staff/shifts/assignments', { shiftId: T.morning._id, employeeId: T.hkStaff._id, fromDate: ymd(80), toDate: ymd(80) })).status, 403);
});
test('11.2 change and cancel assignments (audited, reason required, employee notified once)', async () => {
  const e = T.hkStaff; const a = await assign({ shiftId: T.evening._id, employeeId: e._id, fromDate: ymd(100), toDate: ymd(102) }); assert.equal(a.status, 201); const id = a.data.assignments[0];
  assert.equal((await call('gm', 'PUT', `/staff/shifts/assignments/${id}`, { toDate: ymd(103) })).status, 200);
  assert.equal((await call('gm', 'POST', `/staff/shifts/assignments/${id}/cancel`, {})).status, 400);
  assert.equal((await call('gm', 'POST', `/staff/shifts/assignments/${id}/cancel`, { reason: 'Roster redone' })).status, 200);
  assert.equal((await call('gm', 'POST', `/staff/shifts/assignments/${id}/cancel`, { reason: 'Again please' })).status, 409);
  const mine = (await notes('hkstaff1')).filter((x) => x.type === 'staff_shift'); assert.ok(mine.length >= 2); assert.equal(new Set(mine.map((x) => x.title + x.message)).size >= 2, true);
  assert.ok(await M.AuditLog.findOne({ entity: 'ShiftAssignment', action: 'delete' }));
});
test('11.2 schedules: daily / weekly / monthly / employee / department views; rotating pattern resolves day by day', async () => {
  const e = await mkEmp({ fullName: 'Rotator', department: 'Bar' }); const from = ymd(-10);
  const a = await assign({ shiftId: T.rotating._id, employeeId: e._id, fromDate: from, toDate: ymd(20), anchorDate: from }); assert.equal(a.status, 201, JSON.stringify(a));
  const wk = await call('gm', 'GET', `/staff/shifts/schedule?view=week&date=${from}&employeeId=${e._id}`); assert.equal(wk.status, 200); const mondayRange = wk.data.rows[0].days; assert.equal(mondayRange.length, 7);
  const m = await call('gm', 'GET', `/staff/shifts/schedule?view=month&date=${from}&employeeId=${e._id}`); assert.ok(m.data.rows[0].days.length >= 28);
  const names = (await call('gm', 'GET', `/staff/shifts/schedule?view=day&date=${from}&employeeId=${e._id}`)).data.rows[0].days[0].shifts.map((s) => s.name);
  assert.deepEqual(names, ['Morning (test)'], 'cycle starts at the anchor with the first step');
  const seq = []; for (let i = 0; i < 6; i += 1) { const r = await call('gm', 'GET', `/staff/shifts/schedule?view=day&date=${ymd(-10 + i)}&employeeId=${e._id}`); seq.push(r.data.rows[0].days[0].shifts[0]?.name || 'off'); }
  assert.deepEqual(seq, ['Morning (test)', 'Morning (test)', 'Night (test)', 'Night (test)', 'off', 'Morning (test)']);
  const dept = await call('gm', 'GET', `/staff/shifts/schedule?view=week&date=${ymd(0)}&department=Bar`); assert.ok(dept.data.rows.some((r) => r.employee._id === e._id)); assert.ok(dept.data.rows.every((r) => r.employee.department === 'Bar'));
  assert.equal((await call('hk', 'GET', `/staff/shifts/schedule?view=week&employeeId=${e._id}`)).status, 404, 'another department');
  const my = await call('hkstaff1', 'GET', `/staff/shifts/schedule?view=week&employeeId=${T.hkStaff._id}`); assert.equal(my.status, 200, 'own schedule');
  assert.equal((await call('hkstaff1', 'GET', `/staff/shifts/schedule?view=week&employeeId=${T.hkStaff2._id}`)).status, 404);
});
test('11.2 weekly off: per-employee days, history preserved, clash with assigned shifts refused unless forced, shown in schedule and conflicts', async () => {
  const e = await mkEmp({ fullName: 'Weekly Off Person', department: 'Sales' }); const from = ymd(-2); const to = ymd(40);
  assert.equal((await assign({ shiftId: T.custom._id, employeeId: e._id, fromDate: from, toDate: to })).status, 201);
  const sunday = await call('gm', 'POST', '/staff/weekly-off', { employeeId: e._id, days: [0], effectiveFrom: from }); assert.equal(sunday.status, 409, 'a shift is assigned on Sundays'); assert.ok(sunday.details.length);
  const forced = await call('gm', 'POST', '/staff/weekly-off', { employeeId: e._id, days: [0], effectiveFrom: from, force: true }); assert.equal(forced.status, 201);
  const conf = await call('gm', 'GET', `/staff/shifts/conflicts?from=${from}&to=${ymd(14)}&department=Sales`); assert.ok(conf.data.conflicts.some((x) => x.type === 'weekly-off' && x.employee === e._id));
  const other = await mkEmp({ fullName: 'Friday Off', department: 'Sales' }); assert.equal((await call('gm', 'POST', '/staff/weekly-off', { employeeId: other._id, days: [5, 6], effectiveFrom: from })).status, 201, 'different employees have different days');
  const chg = await call('gm', 'POST', '/staff/weekly-off', { employeeId: other._id, days: [2], effectiveFrom: ymd(5) }); assert.equal(chg.status, 201);
  assert.equal((await call('gm', 'POST', '/staff/weekly-off', { employeeId: other._id, days: [3], effectiveFrom: ymd(5) })).status, 409);
  const all = await call('gm', 'GET', `/staff/weekly-off?employeeId=${other._id}&current=false`); assert.equal(all.data.length, 2, 'history kept'); assert.ok(all.data.some((w) => w.effectiveTo === ymd(4)));
  const cal = await call('gm', 'GET', `/staff/weekly-off/calendar?month=${ymd(0).slice(0, 7)}&department=Sales`); assert.ok(cal.data.rows.some((r) => r.employee._id === other._id));
  const sch = await call('gm', 'GET', `/staff/shifts/schedule?view=month&date=${ymd(0)}&employeeId=${other._id}`); assert.ok(sch.data.rows[0].days.some((d) => d.weeklyOff));
  assert.equal((await call('hk', 'POST', '/staff/weekly-off', { employeeId: other._id, days: [1], effectiveFrom: ymd(50) })).status, 404);
  assert.equal((await call('hkstaff1', 'POST', '/staff/weekly-off', { employeeId: T.hkStaff._id, days: [1], effectiveFrom: ymd(50) })).status, 403);
  assert.equal((await call('gm', 'POST', '/staff/weekly-off', { employeeId: other._id, days: [9], effectiveFrom: ymd(60) })).status, 400);
});

/* ================= 11.2 attendance ================= */
const mark = (who, body) => call(who, 'POST', '/staff/attendance', body);
test('11.2 manual attendance: duration, duplicates, future dates, status rules; late / early only when grace is configured', async () => {
  const e = await mkEmp({ fullName: 'Attendance Person', department: 'Front Office' }); T.att = e;
  assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: ymd(-30), toDate: ymd(10) })).status, 201);
  const a = await mark('gm', { employeeId: e._id, date: ymd(-1), status: 'Present', checkInTime: '06:25', checkOutTime: '14:00' }); assert.equal(a.status, 201, JSON.stringify(a));
  assert.equal(a.data.workedMinutes, 455); assert.equal(a.data.shift.name, 'Morning (test)'); assert.equal(a.data.late, false, 'grace not configured => nobody is flagged late'); assert.equal(a.data.source, 'Manual');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-1), status: 'Present' })).status, 409, 'duplicate for the same employee and day');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(5), status: 'Present' })).status, 400, 'future');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-2), status: 'Absent', checkInTime: '09:00' })).status, 400, 'no times for Absent');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-2), status: 'Present', checkInTime: '14:00', checkOutTime: '13:00' })).status, 400, 'checkout before checkin');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-2), status: 'Bogus' })).status, 400);
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-2), status: 'Absent', remarks: 'No call' })).status, 201);
  assert.equal((await mark('hkstaff1', { employeeId: T.hkStaff._id, date: ymd(-2), status: 'Present' })).status, 403, 'employees cannot mark attendance');
  assert.equal((await mark('hk', { employeeId: e._id, date: ymd(-3), status: 'Present' })).status, 404, 'other department');
  const s = await call('owner', 'PUT', '/staff/settings', { attendance: { lateGraceMinutes: 10, earlyGraceMinutes: 15 } }); assert.equal(s.status, 200);
  const late = await mark('gm', { employeeId: e._id, date: ymd(-3), status: 'Present', checkInTime: '06:25', checkOutTime: '13:00' }); assert.equal(late.data.late, true); assert.equal(late.data.lateMinutes, 25); assert.equal(late.data.earlyDeparture, true); assert.equal(late.data.earlyMinutes, 60);
  const ontime = await mark('gm', { employeeId: e._id, date: ymd(-4), status: 'Present', checkInTime: '06:10', checkOutTime: '14:00' }); assert.equal(ontime.data.late, false, 'exactly at grace is on time');
  const miss = await mark('gm', { employeeId: e._id, date: ymd(-5), status: 'Present', checkInTime: '06:00' }); assert.equal(miss.data.missingCheckOut, true); assert.equal(miss.data.workedMinutes, 0);
  await call('owner', 'PUT', '/staff/settings', { attendance: { lateGraceMinutes: null, earlyGraceMinutes: null } });
});
test('11.2 overnight attendance belongs to its start date and is measured exactly across midnight', async () => {
  const e = await mkEmp({ fullName: 'Night Worker', department: 'Front Office' }); assert.equal((await assign({ shiftId: T.night._id, employeeId: e._id, fromDate: ymd(-20), toDate: ymd(5) })).status, 201);
  const a = await mark('gm', { employeeId: e._id, date: ymd(-3), status: 'Present', checkInTime: '22:05', checkOutTime: '06:10', checkOutNextDay: true }); assert.equal(a.status, 201, JSON.stringify(a));
  assert.equal(a.data.workedMinutes, 485); assert.equal(a.data.shift.name, 'Night (test)'); assert.equal(a.data.date, ymd(-3));
  assert.equal(new Date(a.data.checkOut) - new Date(a.data.checkIn), 485 * 60000); assert.equal(new Date(a.data.shift.scheduledEnd) - new Date(a.data.shift.scheduledStart), 480 * 60000);
  const noFlag = await mark('gm', { employeeId: e._id, date: ymd(-4), status: 'Present', checkInTime: '22:00', checkOutTime: '06:00' }); assert.equal(noFlag.status, 400, 'without the next-day flag 06:00 is before 22:00');
  const split = await mark('gm', { employeeId: e._id, date: ymd(-5), status: 'Present', sessions: [{ in: `${ymd(-5)}T22:00:00+05:30`, out: `${ymd(-4)}T02:00:00+05:30` }, { in: `${ymd(-4)}T03:00:00+05:30`, out: `${ymd(-4)}T06:00:00+05:30` }] });
  assert.equal(split.status, 201, JSON.stringify(split)); assert.equal(split.data.workedMinutes, 420, 'two sessions, the break is not counted');
  assert.equal((await mark('gm', { employeeId: e._id, date: ymd(-6), status: 'Present', sessions: [{ in: `${ymd(-6)}T10:00:00+05:30`, out: `${ymd(-6)}T12:00:00+05:30` }, { in: `${ymd(-6)}T11:00:00+05:30`, out: `${ymd(-6)}T13:00:00+05:30` }] })).status, 400, 'overlapping sessions');
});
test('11.2 clock punches: IN / OUT, overnight in one record, double check-in refused, check-out without check-in flagged', async () => {
  const e = await mkEmp({ fullName: 'Punch Person', department: 'Front Office' }); assert.equal((await assign({ shiftId: T.night._id, employeeId: e._id, fromDate: ymd(-20), toDate: ymd(5) })).status, 201);
  const p = (body) => call('gm', 'POST', '/staff/attendance/punch', { employeeId: e._id, ...body });
  const i = await p({ direction: 'IN', at: `${ymd(-2)}T22:00:00+05:30` }); assert.equal(i.status, 200); assert.equal(i.data.action, 'check-in'); assert.equal(i.data.attendance.missingCheckOut, true);
  assert.equal((await p({ direction: 'IN', at: `${ymd(-2)}T22:30:00+05:30` })).status, 409);
  const o = await p({ direction: 'OUT', at: `${ymd(-1)}T06:00:00+05:30` }); assert.equal(o.status, 200); assert.equal(o.data.attendance.date, ymd(-2), 'overnight stays on the start date'); assert.equal(o.data.attendance.workedMinutes, 480); assert.equal(o.data.attendance.missingCheckOut, false);
  assert.equal(await M.Attendance.countDocuments({ employee: e._id }), 1);
  const lone = await p({ direction: 'OUT', at: `${ymd(-6)}T14:00:00+05:30` }); assert.equal(lone.data.attendance.missingCheckIn, true);
  assert.equal((await p({ direction: 'IN', at: new Date(Date.now() + 3600e3).toISOString() })).status, 400, 'future');
  const t = await p({ at: `${ymd(-8)}T09:00:00+05:30` }); assert.equal(t.data.action, 'check-in', 'no direction toggles: first is IN'); const t2 = await p({ at: `${ymd(-8)}T17:00:00+05:30` }); assert.equal(t2.data.action, 'check-out');
  assert.equal((await call('hkstaff1', 'POST', '/staff/attendance/punch', { employeeId: T.hkStaff._id })).status, 403);
});
test('11.2 corrections: reason required, history keeps before / after, optimistic safety, employee notified once per correction, only with the correct permission', async () => {
  const e = T.att; const rec = await M.Attendance.findOne({ employee: e._id, date: ymd(-1) }); assert.ok(rec);
  assert.equal((await call('gm', 'PUT', `/staff/attendance/${rec._id}`, { checkOutTime: '15:00' })).status, 400, 'reason required');
  const fix = await call('gm', 'PUT', `/staff/attendance/${rec._id}`, { checkInTime: '06:00', checkOutTime: '14:30', reason: 'Biometric missed the punch' }); assert.equal(fix.status, 200, JSON.stringify(fix)); assert.equal(fix.data.workedMinutes, 510);
  const h = fix.data.history.at(-1); assert.equal(h.action, 'corrected'); assert.equal(h.note, 'Biometric missed the punch'); assert.ok(h.changes.workedMinutes && h.changes.workedMinutes.from === 455 && h.changes.workedMinutes.to === 510); assert.ok(h.byName);
  assert.equal((await call('hk', 'PUT', `/staff/attendance/${rec._id}`, { status: 'Absent', reason: 'x y z' })).status, 403, 'managers can mark but not correct by default');
  assert.equal((await call('hkstaff1', 'PUT', `/staff/attendance/${rec._id}`, { status: 'Absent', reason: 'sneaky' })).status, 403);
  const ab = await call('gm', 'PUT', `/staff/attendance/${rec._id}`, { status: 'Absent', reason: 'Marked wrongly' }); assert.equal(ab.data.workedMinutes, 0); assert.equal(ab.data.sessions.length, 0);
  assert.equal((await call('gm', 'PUT', `/staff/attendance/${rec._id}`, { status: 'Absent', checkInTime: '09:00', reason: 'invalid combo' })).status, 400);
  assert.ok(await M.AuditLog.findOne({ entity: 'Attendance', action: 'update', entityId: rec._id }));
  const g = await call('gm', 'GET', `/staff/attendance/${rec._id}`); assert.equal(g.data.history.length, 3, 'marked + 2 corrections');
  const dupN = (await M.Notification.find({ type: 'staff_attendance' })).length; assert.equal(dupN, 0, 'attendance-person has no login -> no notification');
  // employee with a login: one notification per correction, not two for a retried identical request body
  const rec2 = await call('gm', 'POST', '/staff/attendance', { employeeId: T.hkStaff._id, date: ymd(-1), status: 'Present', checkInTime: '08:00', checkOutTime: '16:00' }); assert.equal(rec2.status, 201);
  await call('gm', 'PUT', `/staff/attendance/${rec2.data._id}`, { checkOutTime: '17:00', reason: 'Stayed late' });
  assert.equal((await notes('hkstaff1')).filter((x) => x.type === 'staff_attendance').length, 1);
});
test('11.2 register, history filters, monthly summary (derived leave / weekly off, late counts)', async () => {
  const day = ymd(-3); const reg = await call('gm', 'GET', `/staff/attendance/register?date=${day}&department=Front%20Office`); assert.equal(reg.status, 200);
  const row = reg.data.rows.find((r) => r.employee._id === T.att._id); assert.equal(row.status, 'Present'); assert.equal(row.shifts[0].name, 'Morning (test)'); assert.ok(reg.data.summary.total >= 2);
  const filt = await call('gm', 'GET', `/staff/attendance/register?date=${day}&status=Not%20Marked`); assert.ok(filt.data.rows.every((r) => r.status === 'Not Marked'));
  const hist = await call('gm', 'GET', `/staff/attendance/history?employeeId=${T.att._id}&from=${ymd(-10)}&to=${ymd(0)}&status=Present`); assert.ok(hist.total >= 3); assert.ok(hist.data.every((a) => a.status === 'Present'));
  const dept = await call('gm', 'GET', `/staff/attendance/history?department=Front%20Office&from=${ymd(-10)}`); assert.ok(dept.data.every((a) => a.employee.department === 'Front Office'));
  const mon = await call('gm', 'GET', `/staff/attendance/monthly?month=${ymd(-1).slice(0, 7)}&department=Front%20Office`); assert.equal(mon.status, 200); const r = mon.data.rows.find((x) => x.employee._id === T.att._id); assert.ok(r.present >= 2 && r.absent >= 0 && r.workedMinutes > 0);
  assert.equal((await call('hk', 'GET', `/staff/attendance/register?date=${day}&department=Front%20Office`)).data.rows.length, 0, 'department manager sees only own department');
  assert.equal((await call('hkstaff1', 'GET', '/staff/attendance/register')).status, 403);
  const mine = await call('hkstaff1', 'GET', `/staff/attendance/history?employeeId=${T.hkStaff._id}`); assert.equal(mine.status, 200); assert.ok(mine.data.every((a) => a.employee._id === T.hkStaff._id));
  const theirs = await call('hkstaff1', 'GET', `/staff/attendance/history?employeeId=${T.att._id}`); assert.equal(theirs.total, 0, "cannot read someone else's attendance");
});

/* ================= 11.2 leave ================= */
test('11.2 leave: request, validation, overlap, idempotent retry, approval scoped to department, no self-approval, notifications, history, calendar', async () => {
  const key = `lv-${Date.now()}-abcdef`; const body = { leaveType: 'Casual', startDate: ymd(10), endDate: ymd(12), reason: 'Family function', clientKey: key };
  const r1 = await call('hkstaff1', 'POST', '/staff/leave', body); assert.equal(r1.status, 201, JSON.stringify(r1)); assert.equal(r1.data.days, 3); assert.equal(r1.data.status, 'Pending');
  const r2 = await call('hkstaff1', 'POST', '/staff/leave', body); assert.equal(r2.data._id, r1.data._id, 'retry returns the same request');
  assert.equal(await M.LeaveRequest.countDocuments({ employee: T.hkStaff._id }), 1);
  const mgrNotes = (await notes('hk')).filter((x) => x.type === 'staff_leave'); assert.equal(mgrNotes.length, 1, 'approver notified exactly once despite the retry');
  assert.equal((await notes('rest')).filter((x) => x.type === 'staff_leave').length, 0, 'other department managers are not told');
  assert.equal((await call('hkstaff1', 'POST', '/staff/leave', { leaveType: 'Casual', startDate: ymd(11), endDate: ymd(13) })).status, 409, 'overlap');
  assert.equal((await call('hkstaff1', 'POST', '/staff/leave', { leaveType: 'Nonsense', startDate: ymd(20), endDate: ymd(21) })).status, 400);
  assert.equal((await call('hkstaff1', 'POST', '/staff/leave', { leaveType: 'Sick', startDate: ymd(21), endDate: ymd(20) })).status, 400);
  assert.equal((await call('hkstaff1', 'POST', '/staff/leave', { employeeId: T.hkStaff2._id, leaveType: 'Sick', startDate: ymd(30), endDate: ymd(30) })).status, 403, "cannot request for someone else");
  assert.equal((await call('hkstaff2', 'POST', `/staff/leave/${r1.data._id}/approve`, {})).status, 403);
  assert.equal((await call('rest', 'POST', `/staff/leave/${r1.data._id}/approve`, {})).status, 404, 'other department manager cannot decide');
  assert.equal((await call('hk', 'POST', `/staff/leave/${r1.data._id}/reject`, {})).status, 400, 'reject needs a reason');
  const ok = await call('hk', 'POST', `/staff/leave/${r1.data._id}/approve`, { note: 'Enjoy' }); assert.equal(ok.status, 200); assert.equal(ok.data.status, 'Approved'); assert.ok(ok.data.decidedAt); assert.equal(ok.data.decidedByName, (await call('hk', 'GET', '/auth/me')).user.name);
  assert.equal((await call('gm', 'POST', `/staff/leave/${r1.data._id}/reject`, { note: 'too late now' })).status, 409, 'already decided');
  assert.equal((await notes('hkstaff1')).filter((x) => x.type === 'staff_leave' && /approved/i.test(x.title)).length, 1);
  // self-approval blocked: the housekeeping manager asks for leave and tries to approve it
  const hkMgr = (await call('owner', 'GET', '/staff/employees?q=Kavita')).data[0]; assert.ok(hkMgr.user);
  const own = await call('hk', 'POST', '/staff/leave', { employeeId: hkMgr._id, leaveType: 'Sick', startDate: ymd(40), endDate: ymd(40) }); assert.equal(own.status, 201);
  assert.equal((await call('hk', 'POST', `/staff/leave/${own.data._id}/approve`, {})).status, 403, 'nobody decides their own leave'); assert.equal((await call('gm', 'POST', `/staff/leave/${own.data._id}/approve`, {})).status, 200);
  // second person on the same dates -> overlap visibility
  const o2 = await call('hkstaff2', 'POST', '/staff/leave', { leaveType: 'Sick', startDate: ymd(11), endDate: ymd(11) }); assert.equal(o2.status, 201);
  const cal = await call('hk', 'GET', `/staff/leave/calendar?month=${ymd(11).slice(0, 7)}`); assert.ok(cal.data.leaves.length >= 2); assert.ok(cal.data.overlapDays.some((d) => d.date === ymd(11) && d.department === 'Housekeeping' && d.people.length >= 2));
  const rej = await call('hk', 'POST', `/staff/leave/${o2.data._id}/reject`, { note: 'Short staffed' }); assert.equal(rej.data.status, 'Rejected');
  const cancel = await call('hkstaff1', 'POST', `/staff/leave/${r1.data._id}/cancel`, { note: 'Plans changed' }); assert.equal(cancel.status, 200); assert.equal(cancel.data.status, 'Cancelled');
  const hist = await call('hkstaff1', 'GET', `/staff/leave?employeeId=${T.hkStaff._id}`); assert.ok(hist.total >= 1); assert.equal((await call('hkstaff1', 'GET', `/staff/leave?employeeId=${T.hkStaff2._id}`)).total, 0);
  const ov = await call('hk', 'GET', '/staff/leave/overview'); assert.ok(ov.data.every((d) => d.department === 'Housekeeping'));
  assert.ok(await M.AuditLog.findOne({ entity: 'LeaveRequest', action: 'approve' })); assert.ok(await M.AuditLog.findOne({ entity: 'LeaveRequest', action: 'reject' }));
  assert.equal((await call('rec', 'GET', '/staff/leave')).status, 200, 'any employee can see their own leave (self scope)'); assert.equal((await call('rec', 'GET', '/staff/leave')).total, 0);
});
test('11.2 approved leave shows in the register and clashes with assigned shifts are reported', async () => {
  const e = await mkEmp({ fullName: 'Leave Clash', department: 'Kitchen' }, { email: 'lc@awadhpalace.test', role: 'chef', as: 'lc' }); assert.equal((await assign({ shiftId: T.morning._id, employeeId: e._id, fromDate: ymd(-1), toDate: ymd(20) })).status, 201);
  const l = await call('lc', 'POST', '/staff/leave', { leaveType: 'Sick', startDate: ymd(-1), endDate: ymd(1) }); assert.equal(l.status, 201); assert.equal((await call('gm', 'POST', `/staff/leave/${l.data._id}/approve`, {})).status, 200);
  const reg = await call('gm', 'GET', `/staff/attendance/register?date=${ymd(0)}&department=Kitchen`); assert.equal(reg.data.rows.find((r) => r.employee._id === e._id).status, 'On Leave');
  const conf = await call('gm', 'GET', `/staff/shifts/conflicts?from=${ymd(-1)}&to=${ymd(2)}&department=Kitchen`); assert.ok(conf.data.conflicts.some((x) => x.type === 'leave' && x.employee === e._id));
});

/* ================= 11.2 overtime ================= */
test('11.2 overtime: computed on the server from attendance, candidates listed, duplicates refused, approval only when configured, no rates anywhere', async () => {
  const e = T.att; const a = await mark('gm', { employeeId: e._id, date: ymd(-6), status: 'Present', checkInTime: '06:00', checkOutTime: '16:00' }); assert.equal(a.data.workedMinutes, 600);
  const cand = await call('gm', 'GET', `/staff/overtime/candidates?from=${ymd(-10)}&to=${ymd(0)}`); assert.ok(cand.data.some((x) => x.attendanceId === a.data._id && x.overtimeMinutes === 120));
  assert.equal((await call('gm', 'POST', '/staff/overtime', { attendanceId: a.data._id, overtimeMinutes: 9999 })).status, 400, 'client cannot supply numbers');
  const o = await call('gm', 'POST', '/staff/overtime', { attendanceId: a.data._id, reason: 'Banquet turnover' }); assert.equal(o.status, 201); assert.equal(o.data.overtimeMinutes, 120); assert.equal(o.data.scheduledMinutes, 480); assert.equal(o.data.actualMinutes, 600); assert.equal(o.data.status, 'Recorded');
  assert.ok(!/rate|multiplier|amount|pay/i.test(Object.keys(o.data).join(',')), 'no payment fields');
  assert.equal((await call('gm', 'POST', '/staff/overtime', { attendanceId: a.data._id })).status, 409);
  assert.ok(!(await call('gm', 'GET', `/staff/overtime/candidates?from=${ymd(-10)}&to=${ymd(0)}`)).data.some((x) => x.attendanceId === a.data._id), 'no longer a candidate');
  const none = await mark('gm', { employeeId: e._id, date: ymd(-7), status: 'Present', checkInTime: '06:00', checkOutTime: '13:00' }); assert.equal((await call('gm', 'POST', '/staff/overtime', { attendanceId: none.data._id })).status, 400, 'no overtime when under schedule');
  // approval workflow switched on
  await call('owner', 'PUT', '/staff/settings', { overtime: { requireApproval: true, thresholdMinutes: 30 } });
  const b = await mark('gm', { employeeId: e._id, date: ymd(-8), status: 'Present', checkInTime: '06:00', checkOutTime: '14:20' }); assert.equal((await call('gm', 'POST', '/staff/overtime', { attendanceId: b.data._id })).status, 400, 'under the configured cut-off');
  const c2 = await mark('gm', { employeeId: e._id, date: ymd(-9), status: 'Present', checkInTime: '06:00', checkOutTime: '15:00' }); const p = await call('gm', 'POST', '/staff/overtime', { attendanceId: c2.data._id }); assert.equal(p.data.status, 'Pending Approval');
  assert.ok((await M.Notification.find({ type: 'staff_overtime' })).length >= 1);
  assert.equal((await call('hk', 'POST', `/staff/overtime/${p.data._id}/approve`, {})).status, 403);
  assert.equal((await call('gm', 'POST', `/staff/overtime/${p.data._id}/reject`, {})).status, 400);
  assert.equal((await call('gm', 'POST', `/staff/overtime/${p.data._id}/approve`, {})).data.status, 'Approved'); assert.equal((await call('gm', 'POST', `/staff/overtime/${p.data._id}/approve`, {})).status, 409);
  assert.equal((await call('gm', 'PUT', `/staff/overtime/${p.data._id}`, { reason: 'x' })).status, 400, 'approved overtime is locked');
  // correcting the attendance recalculates the (approved) overtime and sends it back for approval
  await call('gm', 'PUT', `/staff/attendance/${c2.data._id}`, { checkOutTime: '16:00', reason: 'Real checkout time' }); const re = await M.OvertimeRecord.findById(p.data._id); assert.equal(re.overtimeMinutes, 120); assert.equal(re.status, 'Pending Approval');
  await call('owner', 'PUT', '/staff/settings', { overtime: { requireApproval: false, thresholdMinutes: 0 } });
  const lst = await call('gm', 'GET', `/staff/overtime?employeeId=${e._id}`); assert.ok(lst.total >= 2); assert.equal((await call('hkstaff1', 'GET', `/staff/overtime?employeeId=${e._id}`)).total, 0);
  assert.ok(await M.AuditLog.findOne({ entity: 'OvertimeRecord', action: 'create' })); assert.ok(await M.AuditLog.findOne({ entity: 'OvertimeRecord', action: 'approve' }));
});

/* ================= biometric boundary ================= */
test('11.2 biometric boundary: device key (hashed, shown once), secure ingest, mapping, duplicates, invalid rows, unmatched review, file import, history', async () => {
  const emp = await mkEmp({ fullName: 'Biometric Person', department: 'Front Office', biometricIds: ['B-1001'] }); const other = await mkEmp({ fullName: 'Unmapped Person', department: 'Front Office' });
  const info = await call('gm', 'GET', '/staff/biometric/info'); assert.match(info.data.status, /No physical device or vendor is connected/);
  assert.equal((await call('hk', 'POST', '/staff/biometric/devices', { name: 'D', deviceCode: 'D1' })).status, 403);
  const dev = await call('gm', 'POST', '/staff/biometric/devices', { name: 'Reception unit (test)', deviceCode: 'rec-1', provider: 'to be confirmed' }); assert.equal(dev.status, 201); assert.match(dev.data.deviceKey, /^bk_[a-f0-9]{48}$/); assert.equal(dev.data.keyHash, undefined);
  const stored = await M.BiometricDevice.findById(dev.data._id).select('+keyHash'); assert.notEqual(stored.keyHash, dev.data.deviceKey); assert.equal(stored.keyHash.length, 64);
  const list = await call('gm', 'GET', '/staff/biometric/devices'); assert.ok(!JSON.stringify(list).includes(dev.data.deviceKey)); assert.ok(!JSON.stringify(list).includes(stored.keyHash));
  const key = dev.data.deviceKey; const day = ymd(-1);
  const events = { events: [{ externalId: 'B-1001', timestamp: `${day}T09:00:00+05:30`, direction: 'IN' }, { externalId: 'B-1001', timestamp: `${day}T17:00:00+05:30`, direction: 'OUT' }, { externalId: 'B-9999', timestamp: `${day}T09:05:00+05:30`, direction: 'IN' }, { externalId: 'B-1001', timestamp: 'garbage', direction: 'IN' }, { externalId: 'B-1001', timestamp: `${day}T10:00:00+05:30`, direction: 'SIDEWAYS' }] };
  assert.equal((await call(null, 'POST', '/staff/biometric/ingest', events)).status, 401); assert.equal((await call(null, 'POST', '/staff/biometric/ingest', events, { 'X-Device-Key': 'bk_wrong' })).status, 401);
  assert.equal((await call('gm', 'POST', '/staff/biometric/ingest', events)).status, 401, 'a user token is not a device key');
  const r1 = await call(null, 'POST', '/staff/biometric/ingest', events, { 'X-Device-Key': key }); assert.equal(r1.status, 200, JSON.stringify(r1)); assert.deepEqual({ ...r1.data.counts, _id: undefined }, { received: 5, applied: 2, duplicates: 0, unmatched: 1, invalid: 2, _id: undefined });
  assert.equal(r1.data.errors.length, 2); const rec = await M.Attendance.findOne({ employee: emp._id, date: day }); assert.equal(rec.workedMinutes, 480); assert.equal(rec.source, 'Biometric');
  const r2 = await call(null, 'POST', '/staff/biometric/ingest', events, { 'X-Device-Key': key }); assert.equal(r2.data.counts.duplicates, 3); assert.equal(r2.data.counts.applied, 0); assert.equal(await M.Attendance.countDocuments({ employee: emp._id, date: day }), 1, 'replay creates nothing');
  assert.equal((await call(null, 'POST', '/staff/biometric/ingest', { events: [{ externalId: 'B-1001', timestamp: new Date(Date.now() + 36e5).toISOString() }] }, { 'X-Device-Key': key })).data.counts.invalid, 1, 'future timestamps refused');
  // manual review of the unmatched event
  const un = await call('gm', 'GET', '/staff/biometric/events?status=Unmatched'); assert.equal(un.total, 1); const evId = un.data[0]._id;
  assert.equal((await call('gm', 'POST', `/staff/biometric/events/${evId}/resolve`, { action: 'assign' })).status, 400);
  const res = await call('gm', 'POST', `/staff/biometric/events/${evId}/resolve`, { action: 'assign', employeeId: other._id, mapId: true }); assert.equal(res.status, 200); assert.equal(res.data.status, 'Applied'); assert.deepEqual((await M.Employee.findById(other._id)).biometricIds, ['B-9999']);
  assert.equal((await call('gm', 'POST', `/staff/biometric/events/${evId}/resolve`, { action: 'ignore', note: 'again' })).status, 404, 'already handled');
  // file import (CSV) with an unknown id, then mapping it and reprocessing
  const csv = `externalId,timestamp,direction\nB-1001,${ymd(-2)}T09:00:00+05:30,IN\nB-1001,${ymd(-2)}T18:00:00+05:30,OUT\nB-7777,${ymd(-2)}T09:00:00+05:30,IN\n`;
  const imp = await call('gm', 'POST', '/staff/biometric/import', { text: csv, format: 'csv', fileName: 'day.csv' }); assert.equal(imp.status, 201, JSON.stringify(imp)); assert.equal(imp.data.counts.applied, 2); assert.equal(imp.data.counts.unmatched, 1);
  await call('gm', 'PUT', `/staff/employees/${(await mkEmp({ fullName: 'Late Mapped', department: 'Front Office' }))._id}`, { biometricIds: ['B-7777'] }); const rp = await call('gm', 'POST', '/staff/biometric/reprocess', {}); assert.equal(rp.data.applied, 1);
  assert.equal((await call('gm', 'POST', '/staff/biometric/import', { text: '{not json', format: 'json' })).status, 400);
  const hist = await call('gm', 'GET', '/staff/biometric/imports'); assert.ok(hist.total >= 4); assert.ok(hist.data.some((h) => h.source === 'file' && h.fileName === 'day.csv') && hist.data.some((h) => h.source === 'device-push'));
  assert.equal((await call('hkstaff1', 'GET', '/staff/biometric/events')).status, 403);
  assert.equal((await call('gm', 'POST', `/staff/biometric/devices/${dev.data._id}/deactivate`, {})).status, 200); assert.equal((await call(null, 'POST', '/staff/biometric/ingest', events, { 'X-Device-Key': key })).status, 401, 'disabled device');
  const rot = await call('gm', 'POST', `/staff/biometric/devices/${dev.data._id}/rotate-key`, {}); assert.notEqual(rot.data.deviceKey, key); await call('gm', 'POST', `/staff/biometric/devices/${dev.data._id}/activate`, {});
  assert.equal((await call(null, 'POST', '/staff/biometric/ingest', { events: [] }, { 'X-Device-Key': key })).status, 401, 'old key dead after rotation'); assert.equal((await call(null, 'POST', '/staff/biometric/ingest', { events: [] }, { 'X-Device-Key': rot.data.deviceKey })).status, 200);
});
