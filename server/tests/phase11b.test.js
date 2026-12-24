// Phase 11 (B) - salary information, performance / warnings / training / resignation, task assignment & proof, notifications, audit, migration, dashboard, reports.
// Requires a real MongoDB: MONGO_URI=mongodb://127.0.0.1:27017/awadh_test node --test tests/phase11b.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot, ymd } = require('./helpers');
const M = require('../models');
const tasksSvc = require('../services/staff/tasks');
const { runMigrations } = require('../migrations');

let c; const call = (...a) => c.call(...a);
const LOGINS = { owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', rest: 'restaurant@awadhpalace.test', rec: 'reception@awadhpalace.test', accounts: 'accounts@awadhpalace.test', director: 'director@awadhpalace.test', kitchen: 'kitchen@awadhpalace.test' };
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const T = {}; let n = 0; const notes = async (who) => (await call(who, 'GET', '/notifications')).data;
async function mkEmp(fields, login) {
  const body = { fullName: fields.fullName || `B Person ${++n}`, department: 'Housekeeping', ...fields }; if (login) body.login = { email: login.email, password: 'Awadh@123', role: T.roles[login.role]._id };
  const r = await call('owner', 'POST', '/staff/employees', body); assert.equal(r.status, 201, JSON.stringify(r));
  if (login) { const l = await call(null, 'POST', '/auth/login', { email: login.email, password: 'Awadh@123' }); assert.equal(l.status, 200); c.tokens[login.as] = l.token; } return r.data;
}
const empOf = async (name) => (await call('owner', 'GET', `/staff/employees?q=${encodeURIComponent(name)}`)).data[0];
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();

before(async () => {
  c = await boot(LOGINS);
  T.roles = Object.fromEntries((await call('owner', 'GET', '/roles')).data.map((r) => [r.key, r]));
  T.s1 = await mkEmp({ fullName: 'Staff One' }, { email: 'b-s1@awadhpalace.test', role: 'housekeeping_staff', as: 's1' });
  T.s2 = await mkEmp({ fullName: 'Staff Two' }, { email: 'b-s2@awadhpalace.test', role: 'housekeeping_staff', as: 's2' });
  T.chef = await mkEmp({ fullName: 'Kitchen Chef', department: 'Kitchen' }, { email: 'b-chef@awadhpalace.test', role: 'chef', as: 'chef' });
  T.noLogin = await mkEmp({ fullName: 'No Login Helper' });
});
after(async () => { await c.close(); });

/* ================= 11.3 salary ================= */
test('11.3 salary information: record only, paise precision, revisions, edits keep before / after, amounts validated', async () => {
  const r1 = await call('gm', 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: '18500.50', effectiveFrom: ymd(-30), components: [{ label: 'Basic', amount: 15000 }, { label: 'Allowance', amount: 3500.5 }], notes: 'Offer letter' });
  assert.equal(r1.status, 201, JSON.stringify(r1)); assert.equal(r1.data.amount, 18500.5); assert.equal((await M.SalaryRecord.findById(r1.data._id)).amountMinor, 1850050, 'stored as integer paise');
  assert.equal((await call('gm', 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: 1, effectiveFrom: ymd(-30) })).status, 409, 'one revision per effective date');
  for (const bad of [{ amount: '100.123' }, { amount: -5 }, { amount: 'abc' }, { salaryType: 'Fortnightly-ish' }, { effectiveFrom: '2026-13-45' }, { extra: 1 }]) assert.equal((await call('gm', 'POST', `/staff/employees/${T.s2._id}/salary`, { salaryType: 'Monthly', amount: 100, effectiveFrom: ymd(-1), ...bad })).status, 400, JSON.stringify(bad));
  const r2 = await call('gm', 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: 20000, effectiveFrom: ymd(-5) }); assert.equal(r2.status, 201);
  const fut = await call('gm', 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: 22000, effectiveFrom: ymd(10) }); assert.equal(fut.status, 201);
  const view = await call('gm', 'GET', `/staff/employees/${T.s1._id}/salary`); assert.equal(view.data.current.amount, 20000, 'latest revision already in force'); assert.equal(view.data.upcoming[0].amount, 22000); assert.equal(view.data.revisions.length, 3);
  const up = await call('gm', 'PUT', `/staff/salary/${r2.data._id}`, { amount: 21000, notes: 'Corrected' }); assert.equal(up.status, 200); assert.equal(up.data.amount, 21000);
  const h = (await call('gm', 'GET', `/staff/employees/${T.s1._id}/salary`)).data.revisions.find((x) => x._id === r2.data._id).history.at(-1); assert.equal(h.action, 'edited'); assert.deepEqual(h.changes.amount, { from: 20000, to: 21000 }); assert.ok(h.byName);
  assert.equal((await call('gm', 'PUT', `/staff/salary/${r2.data._id}`, { effectiveFrom: ymd(-30) })).status, 409);
  assert.equal(await M.SalaryRecord.countDocuments({ employee: T.s1._id }), 3);
});
test('11.3 salary access: four separate permissions; default roles other than Owner / General Manager have none (Accounts Manager is TBC)', async () => {
  for (const who of ['hk', 'rest', 'rec', 'accounts', 'director', 'kitchen', 's1']) { assert.equal((await call(who, 'GET', `/staff/employees/${T.s1._id}/salary`)).status, 403, `${who} must not read salary`); assert.equal((await call(who, 'GET', '/staff/salary')).status, 403); }
  assert.equal((await call('hk', 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: 1, effectiveFrom: ymd(-2) })).status, 403);
  assert.equal((await call('hk', 'PUT', `/staff/salary/${(await M.SalaryRecord.findOne())._id}`, { amount: 1 })).status, 403);
  assert.equal((await call(null, 'GET', `/staff/employees/${T.s1._id}/salary`)).status, 401);
  assert.equal((await call('owner', 'GET', `/staff/employees/${T.s1._id}/salary`)).status, 200);
  // a custom role with ONLY view sees the current figure but cannot create, edit or see revision history
  const mk = async (name, perms, email) => { const r = await call('owner', 'POST', '/roles', { name, permissions: ['staff.employee.view', 'staff.employee.viewAll', 'staff.self.view', ...perms] }); assert.equal(r.status, 201, JSON.stringify(r)); const u = await call('owner', 'POST', '/users', { name, email, password: 'Awadh@123', role: r.data._id, department: 'Accounts' }); assert.equal(u.status, 201); c.tokens[email] = (await call(null, 'POST', '/auth/login', { email, password: 'Awadh@123' })).token; return email; };
  const viewer = await mk('Salary viewer (test)', ['staff.salary.view'], 'sv@awadhpalace.test'); const v = await call(viewer, 'GET', `/staff/employees/${T.s1._id}/salary`);
  assert.equal(v.status, 200); assert.equal(v.data.current.amount, 21000); assert.equal(v.data.revisions, undefined, 'no history without staff.salary.history'); assert.equal(v.data.canViewHistory, false);
  assert.equal((await call(viewer, 'POST', `/staff/employees/${T.s1._id}/salary`, { salaryType: 'Monthly', amount: 1, effectiveFrom: ymd(-1) })).status, 403);
  assert.equal((await call(viewer, 'GET', '/staff/reports/salary')).status, 403, 'salary report needs its own permission');
  const hist = await mk('Salary history (test)', ['staff.salary.view', 'staff.salary.history'], 'sh@awadhpalace.test'); assert.equal((await call(hist, 'GET', `/staff/employees/${T.s1._id}/salary`)).data.revisions.length, 3);
  const editor = await mk('Salary editor (test)', ['staff.salary.view', 'staff.salary.create', 'staff.salary.edit', 'staff.salary.report'], 'se@awadhpalace.test'); assert.equal((await call(editor, 'POST', `/staff/employees/${T.s2._id}/salary`, { salaryType: 'Daily', amount: 73419.25, effectiveFrom: ymd(-3) })).status, 201); assert.equal((await call(editor, 'GET', '/staff/reports/salary')).status, 200);
});
test('11.3 nobody can create or change their OWN salary information', async () => {
  const me = (await call('gm', 'GET', '/auth/me')).user; const emp = (await call('owner', 'GET', '/staff/employees?limit=200')).data.find((e) => e.user?.email === me.email);
  assert.ok(emp, 'GM has an employee record'); assert.equal((await call('gm', 'POST', `/staff/employees/${emp._id}/salary`, { salaryType: 'Monthly', amount: 999999, effectiveFrom: ymd(-1) })).status, 403);
  assert.equal((await call('owner', 'POST', `/staff/employees/${emp._id}/salary`, { salaryType: 'Monthly', amount: 150000, effectiveFrom: ymd(-1) })).status, 201, 'the Owner sets the GM salary');
  const rec = await M.SalaryRecord.findOne({ employee: emp._id }); assert.equal((await call('gm', 'PUT', `/staff/salary/${rec._id}`, { amount: 999999 })).status, 403);
});
test('11.3 salary is audited but the amounts never reach the audit log; no endpoint outside the salary module leaks it', async () => {
  const entries = await M.AuditLog.find({ entity: 'SalaryRecord' }).lean(); assert.ok(entries.length >= 4, 'create / edit are audited'); const text = JSON.stringify(entries.map((e) => ({ o: e.oldValue, n: e.newValue, note: e.note, label: e.entityLabel })));
  for (const needle of ['18500', '1850050', '21000', '20000', '22000', '150000', '73419']) assert.ok(!text.includes(needle), `audit log must not contain ${needle}`);
  assert.ok(entries.some((e) => e.action === 'update' && e.oldValue?.fieldsChanged?.includes('amount')), 'what changed is recorded');
  const audit = await call('owner', 'GET', '/audit-logs?module=Staff&limit=200'); assert.equal(audit.status, 200); assert.ok(!JSON.stringify(audit.data.map((e) => [e.oldValue, e.newValue, e.note])).match(/18500|21000|73419/));
  const probes = [['gm', '/staff/employees?limit=200'], ['gm', `/staff/employees/${T.s1._id}`], ['gm', '/staff/dashboard'], ['gm', '/staff/reports/directory'], ['gm', `/staff/attendance/history?employeeId=${T.s1._id}`], ['s1', '/staff/me'], ['gm', '/staff/employees/summary']];
  for (const [who, path] of probes) { const r = JSON.stringify(await call(who, 'GET', path)); assert.ok(!/salaryType|amountMinor|"salary"|18500|21000/i.test(r), `${path} leaked salary`); }
  assert.ok(!JSON.stringify(await M.Employee.findById(T.s1._id).lean()).match(/salary|amount/i), 'salary is not stored on the Employee document at all');
  const sal = await call('gm', 'GET', '/staff/salary'); assert.equal(sal.status, 200); assert.ok(sal.data.find((x) => x.employee._id === T.s1._id).current.amount === 21000);
  const rep = await call('gm', 'GET', '/staff/reports/salary'); assert.equal(rep.status, 200); assert.ok(rep.data.rows.some((r) => r.amount === 21000)); assert.equal((await call('hk', 'GET', '/staff/reports/salary')).status, 403);
});

/* ================= 11.4 performance ================= */
test('11.4 performance: optional configurable rating, history, department scoping, overview, filters', async () => {
  const body = { employeeId: T.s1._id, reviewDate: ymd(-1), periodLabel: 'Q3', notes: 'Reliable', strengths: 'Punctual', improvements: 'Speed', goals: [{ text: 'Cut turnaround by 5 min' }] };
  const p = await call('hk', 'POST', '/staff/performance', body); assert.equal(p.status, 201, JSON.stringify(p)); assert.equal(p.data.status, 'Draft'); assert.equal(p.data.rating, undefined, 'no mandatory rating'); assert.equal(p.data.department, 'Housekeeping'); assert.ok(p.data.reviewerName);
  assert.equal((await call('hk', 'POST', '/staff/performance', { ...body, reviewDate: ymd(-2), rating: 4 })).status, 400, 'a rating is refused until the hotel configures a scale');
  assert.equal((await call('owner', 'PUT', '/staff/settings', { performance: { ratingScale: { enabled: true, min: 1, max: 5, labels: [] } } })).status, 200);
  assert.equal((await call('hk', 'POST', '/staff/performance', { ...body, reviewDate: ymd(-2), rating: 9 })).status, 400); const ok = await call('hk', 'POST', '/staff/performance', { ...body, reviewDate: ymd(-3), rating: 4 }); assert.equal(ok.status, 201); assert.equal(ok.data.rating, 4);
  const up = await call('hk', 'PUT', `/staff/performance/${p.data._id}`, { status: 'Completed', rating: 3, strengths: 'Punctual and tidy' }); assert.equal(up.status, 200); assert.equal(up.data.history.length, 2); assert.ok(up.data.history[1].changes.status);
  assert.equal((await call('hk', 'POST', '/staff/performance', { ...body, employeeId: T.chef._id })).status, 404, 'other department');
  assert.equal((await call('gm', 'POST', '/staff/performance', { ...body, employeeId: T.chef._id })).status, 201);
  assert.equal((await call('s1', 'GET', '/staff/performance')).status, 403); assert.equal((await call('s1', 'POST', '/staff/performance', body)).status, 403); assert.equal((await call('rec', 'GET', '/staff/performance')).status, 403);
  const l = await call('hk', 'GET', `/staff/performance?employeeId=${T.s1._id}&status=Completed&q=tidy`); assert.equal(l.total, 1); assert.ok((await call('hk', 'GET', '/staff/performance')).data.every((r) => r.employee.department === 'Housekeeping'));
  const ov = await call('gm', 'GET', '/staff/performance/overview'); assert.equal(ov.data.ratingScaleEnabled, true); assert.ok(ov.data.departments.find((d) => d.department === 'Housekeeping').avgRating > 0); assert.ok(ov.data.departments.length >= 2);
  assert.ok(await M.AuditLog.findOne({ entity: 'PerformanceReview', action: 'update' })); await call('owner', 'PUT', '/staff/settings', { performance: { ratingScale: { enabled: false, min: 1, max: 5, labels: [] } } });
});

/* ================= warnings ================= */
test('11.4 warnings: issue, notify, own-record visibility, acknowledgement and response, withdrawal, attachments protected', async () => {
  const w = await call('hk', 'POST', '/staff/warnings', { employeeId: T.s1._id, warningDate: ymd(-1), category: 'Attendance', description: 'Late three days running', reason: 'Roster breach' }); assert.equal(w.status, 201, JSON.stringify(w)); assert.equal(w.data.acknowledgement.status, 'Pending'); const id = w.data._id;
  assert.equal((await call('hk', 'POST', '/staff/warnings', { employeeId: T.s1._id, warningDate: ymd(3), category: 'Attendance', description: 'future' })).status, 400); assert.equal((await call('hk', 'POST', '/staff/warnings', { employeeId: T.s1._id, warningDate: ymd(-1), category: 'Made up', description: 'x yz' })).status, 400);
  assert.equal((await call('hk', 'POST', '/staff/warnings', { employeeId: T.chef._id, warningDate: ymd(-1), category: 'Conduct', description: 'other dept' })).status, 404); assert.equal((await call('s2', 'POST', '/staff/warnings', { employeeId: T.s1._id, warningDate: ymd(-1), category: 'Conduct', description: 'peer' })).status, 403);
  assert.equal((await notes('s1')).filter((x) => x.type === 'staff_warning').length, 1);
  assert.equal((await call('s1', 'GET', '/staff/warnings')).total, 1); assert.equal((await call('s2', 'GET', '/staff/warnings')).total, 0, 'a colleague sees nothing'); assert.equal((await call('s2', 'GET', `/staff/warnings/${id}`)).status, 404); assert.equal((await call('rest', 'GET', `/staff/warnings/${id}`)).status, 404);
  const own = await call('s1', 'GET', `/staff/warnings/${id}`); assert.equal(own.status, 200); assert.equal(own.data.history, undefined, 'internal history is manager-only'); assert.equal((await call('hk', 'GET', `/staff/warnings/${id}`)).data.history.length, 1);
  assert.equal((await call('s2', 'POST', `/staff/warnings/${id}/acknowledge`, { status: 'Acknowledged' })).status, 404);
  const ack = await call('s1', 'POST', `/staff/warnings/${id}/acknowledge`, { status: 'Acknowledged', response: 'I was ill, will inform earlier' }); assert.equal(ack.status, 200); assert.equal(ack.data.acknowledgement.status, 'Acknowledged'); assert.equal(ack.data.employeeResponse, 'I was ill, will inform earlier');
  assert.equal((await call('s1', 'POST', `/staff/warnings/${id}/acknowledge`, { status: 'Refused' })).status, 409);
  assert.equal((await call('s1', 'PUT', `/staff/warnings/${id}`, { description: 'tamper' })).status, 403);
  const f = await call('hk', 'POST', `/staff/warnings/${id}/files?name=Roster%20extract`, PDF, { 'Content-Type': 'application/pdf' }); assert.equal(f.status, 201, JSON.stringify(f));
  assert.equal((await call('s1', 'GET', `/files/${f.data._id}`)).status, 200, 'the employee can open their own warning attachment'); assert.equal((await call('hk', 'GET', `/files/${f.data._id}`)).status, 200); for (const who of ['s2', 'rest', 'rec']) assert.equal((await call(who, 'GET', `/files/${f.data._id}`)).status, 403, who); assert.equal((await call(null, 'GET', `/files/${f.data._id}`)).status, 401);
  assert.equal((await call('s1', 'GET', `/staff/warnings/${id}`)).data.files.length, 1);
  assert.equal((await call('hk', 'POST', `/staff/warnings/${id}/withdraw`, {})).status, 400); assert.equal((await call('hk', 'POST', `/staff/warnings/${id}/withdraw`, { reason: 'Issued in error' })).data.status, 'Withdrawn'); assert.equal((await call('hk', 'POST', `/staff/warnings/${id}/withdraw`, { reason: 'Again please' })).status, 409); assert.equal((await call('hk', 'PUT', `/staff/warnings/${id}`, { description: 'edit after withdraw' })).status, 400);
  const w2 = await call('hk', 'POST', '/staff/warnings', { employeeId: T.s2._id, warningDate: ymd(-2), category: 'Conduct', description: 'Rude to a guest' }); assert.equal((await call('hk', 'POST', `/staff/warnings/${w2.data._id}/acknowledge`, { status: 'Refused', note: 'Declined to sign' })).data.acknowledgement.status, 'Refused');
  assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeWarning', action: 'create' }));
  assert.equal((await call('hk', 'GET', '/staff/warnings?category=Conduct')).total, 1); assert.equal((await call('gm', 'GET', '/staff/warnings')).total, 2);
});

/* ================= training ================= */
test('11.4 training: participants, per-person completion, certificates, own-record visibility, department-limited views', async () => {
  const t = await call('hk', 'POST', '/staff/training', { title: 'Fire safety induction', category: 'Safety', trainer: 'External instructor', trainingDate: ymd(7), description: 'Basics', employeeIds: [T.s1._id, T.s2._id] }); assert.equal(t.status, 201, JSON.stringify(t)); const id = t.data._id; assert.equal(t.data.participants.length, 2);
  assert.equal((await call('hk', 'POST', '/staff/training', { title: 'Mixed', trainingDate: ymd(7), employeeIds: [T.s1._id, T.chef._id] })).status, 404, 'cannot enrol another department');
  const g = await call('gm', 'POST', '/staff/training', { title: 'Service excellence', trainingDate: ymd(9), employeeIds: [T.s1._id, T.chef._id] }); assert.equal(g.status, 201);
  assert.equal((await notes('s1')).filter((x) => x.type === 'staff_training').length, 2); assert.equal((await call('s1', 'POST', '/staff/training', { title: 'x', trainingDate: ymd(1) })).status, 403);
  const mine = await call('s1', 'GET', '/staff/training'); assert.equal(mine.total, 2); assert.ok(mine.data.every((x) => x.participants.length === 1 && x.participants[0].employee._id === T.s1._id), 'a participant only sees their own row');
  assert.equal((await call('s2', 'GET', `/staff/training/${g.data._id}`)).status, 404); assert.equal((await call('s2', 'GET', `/staff/training/${id}`)).status, 200);
  const hkv = await call('hk', 'GET', '/staff/training'); assert.ok(hkv.data.every((x) => x.participants.every((p) => p.employee.department === 'Housekeeping')), 'department manager sees only their own people');
  assert.equal((await call('gm', 'GET', '/staff/training')).data.find((x) => x._id === g.data._id).participants.length, 2);
  assert.equal((await call('hk', 'GET', '/staff/training?upcoming=true')).total >= 1, true);
  const done = await call('hk', 'PUT', `/staff/training/${id}/participants/${T.s1._id}`, { status: 'Completed' }); assert.equal(done.status, 200); assert.equal(done.data.participants.find((p) => String(p.employee) === T.s1._id).completedOn, ymd(0));
  assert.equal((await call('hk', 'PUT', `/staff/training/${id}/participants/${T.chef._id}`, { status: 'Completed' })).status, 404);
  const cert = await call('hk', 'POST', `/staff/training/${id}/files?employeeId=${T.s1._id}&name=Certificate`, PDF, { 'Content-Type': 'application/pdf' }); assert.equal(cert.status, 201);
  assert.equal((await call('s1', 'GET', `/files/${cert.data._id}`)).status, 200, 'own certificate'); assert.equal((await call('s2', 'GET', `/files/${cert.data._id}`)).status, 403);
  assert.equal((await call('hk', 'PUT', `/staff/training/${id}`, { status: 'Completed', trainer: 'Fire officer', removeEmployeeIds: [T.s2._id] })).status, 200); assert.equal((await call('hk', 'GET', `/staff/training/${id}`)).data.participants.length, 1);
  assert.equal((await call('hk', 'GET', `/staff/training?employeeId=${T.s1._id}`)).total, 2); assert.ok(await M.AuditLog.findOne({ entity: 'TrainingRecord', action: 'create' }));
});

/* ================= resignation ================= */
test('11.4 resignation: recording changes nothing; every step is explicit; relieving needs its own permission; the login is separate', async () => {
  const e = await mkEmp({ fullName: 'Resigner' }, { email: 'b-res@awadhpalace.test', role: 'housekeeping_staff', as: 'res' });
  const r = await call('hk', 'POST', '/staff/resignations', { employeeId: e._id, submittedOn: ymd(-2), proposedLastWorkingDate: ymd(20), reason: 'Moving city' }); assert.equal(r.status, 201, JSON.stringify(r)); assert.equal(r.data.status, 'Submitted');
  assert.equal((await M.Employee.findById(e._id)).employmentStatus, 'Active', 'creating a record does not deactivate'); assert.equal((await M.User.findById(e.user)).active, true);
  assert.equal((await call('hk', 'POST', '/staff/resignations', { employeeId: e._id, submittedOn: ymd(-1) })).status, 409, 'one live resignation per employee');
  assert.equal((await call('hk', 'POST', '/staff/resignations', { employeeId: T.chef._id, submittedOn: ymd(-1) })).status, 404); assert.equal((await call('hk', 'POST', '/staff/resignations', { employeeId: e._id, submittedOn: ymd(-1), proposedLastWorkingDate: ymd(-10) })).status, 400, 'proposed last day before the submission date');
  assert.equal((await call('res', 'GET', '/staff/resignations')).total, 1, 'employee sees their own'); assert.equal((await call('s1', 'GET', '/staff/resignations')).total, 0);
  assert.equal((await call('hk', 'POST', `/staff/resignations/${r.data._id}/relieve`, { actualRelievingDate: ymd(0) })).status, 403, 'department manager lacks the relieve permission');
  assert.equal((await call('gm', 'POST', `/staff/resignations/${r.data._id}/relieve`, { actualRelievingDate: ymd(0) })).status, 409, 'cannot relieve before acceptance');
  assert.equal((await call('hk', 'POST', `/staff/resignations/${r.data._id}/acknowledge`, { note: 'Received letter' })).data.status, 'Acknowledged'); assert.equal((await call('hk', 'POST', `/staff/resignations/${r.data._id}/acknowledge`, {})).status, 409);
  assert.equal((await call('hk', 'POST', `/staff/resignations/${r.data._id}/accept`, { note: 'Accepted' })).data.status, 'Accepted');
  assert.equal((await M.Employee.findById(e._id)).employmentStatus, 'Active', 'accepting still does not change the employee'); assert.equal((await call('gm', 'POST', `/staff/resignations/${r.data._id}/relieve`, { actualRelievingDate: ymd(-9) })).status, 400, 'before submission date');
  const rel = await call('gm', 'POST', `/staff/resignations/${r.data._id}/relieve`, { actualRelievingDate: ymd(0), note: 'Handover done' }); assert.equal(rel.status, 200, JSON.stringify(rel)); assert.equal(rel.data.status, 'Relieved'); assert.equal(rel.data.actualRelievingDate, ymd(0)); assert.equal(rel.data.loginDeactivated, false);
  const emp = await M.Employee.findById(e._id); assert.equal(emp.employmentStatus, 'Left'); assert.equal((await M.User.findById(e.user)).active, true, 'login stays active: deactivation is its own explicit action');
  assert.equal((await call('gm', 'POST', `/staff/resignations/${r.data._id}/relieve`, { actualRelievingDate: ymd(0) })).status, 409);
  const e2 = await mkEmp({ fullName: 'Resigner Two' }, { email: 'b-res2@awadhpalace.test', role: 'housekeeping_staff', as: 'res2' }); const r2 = await call('hk', 'POST', '/staff/resignations', { employeeId: e2._id, submittedOn: ymd(-1) });
  assert.equal((await call('hk', 'POST', `/staff/resignations/${r2.data._id}/decline`, {})).status, 400, 'decline needs a note'); assert.equal((await call('hk', 'POST', `/staff/resignations/${r2.data._id}/withdraw`, { note: 'Changed mind' })).data.status, 'Withdrawn');
  const r3 = await call('hk', 'POST', '/staff/resignations', { employeeId: e2._id, submittedOn: ymd(0) }); assert.equal(r3.status, 201, 'a new one is allowed after withdrawal'); await call('hk', 'POST', `/staff/resignations/${r3.data._id}/accept`, {});
  assert.equal((await call('owner', 'POST', `/staff/resignations/${r3.data._id}/relieve`, { actualRelievingDate: ymd(0), deactivateLogin: true })).data.loginDeactivated, true); assert.equal((await M.User.findById(e2.user)).active, false);
  const f = await call('hk', 'POST', `/staff/resignations/${r3.data._id}/files?name=Letter`, PDF, { 'Content-Type': 'application/pdf' }); assert.equal(f.status, 201); assert.equal((await call('s1', 'GET', `/files/${f.data._id}`)).status, 403);
  const det = await call('hk', 'GET', `/staff/resignations/${r.data._id}`); assert.ok(det.data.decisions.length >= 3 && det.data.history.length >= 4); assert.ok(await M.AuditLog.findOne({ entity: 'ResignationRecord', action: 'status' }));
  assert.equal((await call('hk', 'GET', '/staff/resignations?status=Relieved')).total, 2, 'both relieved employees');
});

/* ================= 11.5 tasks ================= */
const mkTask = (who, over = {}) => call(who, 'POST', '/staff/tasks', { title: `Task ${++n}`, department: 'Housekeeping', assigneeId: T.s1._id, dueAt: inHours(5), ...over });
test('11.5 manager creates and assigns a task; employee notified exactly once (even on retry); only managers may assign; department reach is enforced', async () => {
  const key = `task-${Date.now()}-key`; const t = await mkTask('hk', { title: 'Deep clean lobby', description: 'Whole lobby', instructions: 'Use the grey mop', priority: 'High', checklist: ['Sweep', 'Mop'], clientKey: key });
  assert.equal(t.status, 201, JSON.stringify(t)); assert.match(t.data.taskNumber, /^TSK-\d{5}$/); assert.equal(t.data.status, 'Assigned'); assert.equal(t.data.checklist.length, 2); assert.equal(t.data.priority, 'High'); T.t1 = t.data;
  const again = await mkTask('hk', { title: 'Deep clean lobby', clientKey: key }); assert.equal(again.data._id, t.data._id, 'idempotent'); assert.equal(await M.EmployeeTask.countDocuments({ title: 'Deep clean lobby' }), 1);
  assert.equal((await notes('s1')).filter((x) => x.type === 'staff_task' && /Deep clean lobby/.test(x.title)).length, 1, 'one notification only');
  assert.equal((await call('s1', 'POST', '/staff/tasks', { title: 'Do my own', department: 'Housekeeping', assigneeId: T.s2._id })).status, 403, 'employees cannot assign'); assert.equal((await call('rec', 'POST', '/staff/tasks', { title: 'x y z', department: 'Front Office', assigneeId: T.s2._id })).status, 403);
  assert.equal((await mkTask('hk', { department: 'Kitchen', assigneeId: T.chef._id })).status, 403, 'another department is out of reach by default'); assert.equal((await mkTask('rest', { assigneeId: T.s1._id })).status, 403);
  assert.equal((await mkTask('hk', { assigneeId: T.chef._id })).status, 400, 'assignee must belong to the task department'); assert.equal((await mkTask('hk', { assigneeId: T.noLogin._id })).status, 400, 'no login = cannot receive tasks'); assert.match((await mkTask('hk', { assigneeId: T.noLogin._id })).message, /no login/i);
  const hkMgr = await empOf('Kavita'); assert.equal((await mkTask('hk', { assigneeId: hkMgr._id })).status, 400, 'not to yourself');
  assert.equal((await mkTask('hk', { dueAt: '2020-01-01T00:00:00Z' })).status, 400, 'due date in the past'); assert.equal((await mkTask('hk', { priority: 'Whenever' })).status, 400); assert.equal((await mkTask('hk', { assignedBy: 'someone' })).status, 400, 'unknown fields rejected');
  const noWork = await call('owner', 'POST', '/roles', { name: 'No tasks role (test)', permissions: ['staff.self.view'] }); const nw = await mkEmp({ fullName: 'Cannot Work Tasks' }, { email: 'b-nw@awadhpalace.test', role: 'housekeeping_staff', as: 'nw' }); await M.User.updateOne({ _id: nw.user }, { role: noWork.data._id });
  assert.match((await mkTask('hk', { assigneeId: nw._id })).message, /staff\.task\.work/);
  // cross-department: GM may; a configured grant lets the Housekeeping Manager reach Kitchen; revoking it closes the door again
  const gmT = await mkTask('gm', { department: 'Kitchen', assigneeId: T.chef._id }); assert.equal(gmT.status, 201, JSON.stringify(gmT));
  assert.equal((await call('owner', 'PUT', '/staff/settings', { task: { requireProof: true, reviewByDefault: true, dueSoonMinutes: 60, departmentGrants: { housekeeping_manager: ['Kitchen'] } } })).status, 200);
  assert.equal((await mkTask('hk', { department: 'Kitchen', assigneeId: T.chef._id })).status, 201, 'explicit grant'); assert.equal((await mkTask('rest', { department: 'Kitchen', assigneeId: T.chef._id })).status, 403, 'grant is per role');
  await call('owner', 'PUT', '/staff/settings', { task: { requireProof: true, reviewByDefault: true, dueSoonMinutes: 60, departmentGrants: {} } }); assert.equal((await mkTask('hk', { department: 'Kitchen', assigneeId: T.chef._id })).status, 403);
  const ass = await call('hk', 'GET', '/staff/tasks/assignees?department=Housekeeping'); assert.ok(ass.data.assignees.some((a) => a._id === T.s1._id) && !ass.data.assignees.some((a) => a._id === T.noLogin._id)); assert.equal((await call('hk', 'GET', '/staff/tasks/assignees?department=Kitchen')).status, 403);
  assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeTask', action: 'create' }));
});
test('11.5 visibility: assignee sees it in My Tasks; colleagues and other departments cannot', async () => {
  const mine = await call('s1', 'GET', '/staff/tasks/mine'); assert.ok(mine.data.some((x) => x._id === T.t1._id)); assert.equal((await call('s2', 'GET', '/staff/tasks/mine')).data.some((x) => x._id === T.t1._id), false);
  assert.equal((await call('s1', 'GET', `/staff/tasks/${T.t1._id}`)).status, 200); for (const who of ['s2', 'chef', 'rest', 'rec']) assert.equal((await call(who, 'GET', `/staff/tasks/${T.t1._id}`)).status, 404, who);
  assert.equal((await call('hk', 'GET', `/staff/tasks/${T.t1._id}`)).data.canManage, true); assert.equal((await call('s1', 'GET', `/staff/tasks/${T.t1._id}`)).data.canManage, false);
  assert.equal((await call('s2', 'GET', '/staff/tasks')).data.some((x) => x._id === T.t1._id), false); assert.equal((await call('rest', 'GET', '/staff/tasks')).data.some((x) => x._id === T.t1._id), false); assert.ok((await call('hk', 'GET', '/staff/tasks?q=lobby')).data.some((x) => x._id === T.t1._id));
  const bodies = { start: {}, submit: { note: 'sneaky submit' }, cancel: { reason: 'nope nope' }, approve: {} };
  for (const who of ['s2', 'rest']) for (const act of ['start', 'submit', 'cancel', 'approve']) assert.ok([403, 404].includes((await call(who, 'POST', `/staff/tasks/${T.t1._id}/${act}`, bodies[act])).status), `${who} ${act}`);
});
test('11.5 completion is explicit: start, checklist, photo / note / checklist proof, review, approval; opening a task never completes it', async () => {
  const id = T.t1._id; await call('s1', 'GET', `/staff/tasks/${id}`); assert.equal((await M.EmployeeTask.findById(id)).status, 'Assigned', 'viewing does nothing');
  assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'done' })).status, 400, 'start first'); assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/photos`, PNG, { 'Content-Type': 'image/png' })).status, 400, 'photos only after starting');
  assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/start`, {})).data.status, 'In Progress'); assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/start`, {})).data.status, 'In Progress', 'idempotent');
  assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/progress`, { progress: 40, note: 'Half way' })).data.progress, 40);
  const items = (await call('s1', 'GET', `/staff/tasks/${id}`)).data.checklist; assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'finished' })).status, 400, 'checklist incomplete');
  assert.equal((await call('s1', 'PUT', `/staff/tasks/${id}/checklist/${items[0]._id}`, { done: true })).data.checklist[0].done, true); assert.equal((await call('s1', 'PUT', `/staff/tasks/${id}/checklist/${items[1]._id}`, { done: true })).status, 200);
  assert.equal((await call('s2', 'PUT', `/staff/tasks/${id}/checklist/${items[0]._id}`, { done: false })).status, 404);
  const ph = await call('s1', 'POST', `/staff/tasks/${id}/photos`, PNG, { 'Content-Type': 'image/png' }); assert.equal(ph.status, 201, JSON.stringify(ph)); const photoId = ph.data.attachment; assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/photos`, PDF, { 'Content-Type': 'application/pdf' })).status, 400, 'photo proof must be an image');
  const sub = await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'Lobby spotless' }); assert.equal(sub.status, 200, JSON.stringify(sub)); assert.equal(sub.data.status, 'Submitted'); assert.equal(sub.data.progress, 100);
  const stored = await M.EmployeeTask.findById(id).lean(); assert.equal(stored.proof.note, 'Lobby spotless'); assert.equal(stored.proof.photos.length, 1); assert.deepEqual(stored.proof.checklist.map((x) => x.done), [true, true]); assert.ok(stored.proof.submittedAt); assert.equal(String(stored.proof.submittedBy), String((await M.User.findOne({ email: 'b-s1@awadhpalace.test' }))._id));
  assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'again' })).status, 400, 'cannot submit twice'); assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/start`, {})).status, 409, 'cannot restart while submitted');
  assert.equal((await notes('hk')).filter((x) => x.type === 'staff_task' && /submitted for review/i.test(x.title)).length, 1);
  assert.equal((await call('s1', 'GET', `/files/${photoId}`)).status, 200); assert.equal((await call('hk', 'GET', `/files/${photoId}`)).status, 200); for (const who of ['s2', 'rest', 'rec', 'chef']) assert.equal((await call(who, 'GET', `/files/${photoId}`)).status, 403, who); assert.equal((await call(null, 'GET', `/files/${photoId}`)).status, 401);
  const view = await call('hk', 'GET', `/staff/tasks/${id}`); assert.equal(view.data.proofPhotos.length, 1); assert.ok(view.data.history.map((h) => h.action).join(',').match(/assigned.*started.*submitted/));
  assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/approve`, {})).status, 403, 'employees cannot approve'); assert.equal((await call('rest', 'POST', `/staff/tasks/${id}/approve`, {})).status, 404);
  const ap = await call('hk', 'POST', `/staff/tasks/${id}/approve`, { note: 'Good' }); assert.equal(ap.data.status, 'Completed'); assert.ok(ap.data.completedAt); assert.equal((await call('hk', 'POST', `/staff/tasks/${id}/approve`, {})).status, 409);
  assert.equal((await notes('s1')).filter((x) => x.type === 'staff_task' && /approved/i.test(x.title)).length, 1);
  assert.equal((await call('hk', 'POST', `/staff/tasks/${id}/reopen`, {})).status, 400, 'reason required'); const ro = await call('hk', 'POST', `/staff/tasks/${id}/reopen`, { reason: 'Corners still dusty' }); assert.equal(ro.data.status, 'Reopened'); assert.equal(ro.data.reopenReason, 'Corners still dusty'); assert.equal(ro.data.completedAt, undefined);
  assert.equal((await notes('s1')).filter((x) => /reopened/i.test(x.title)).length, 1); assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'x' })).status, 400, 'a reopened task must be started again');
  await call('s1', 'POST', `/staff/tasks/${id}/start`, {}); const items2 = (await call('s1', 'GET', `/staff/tasks/${id}`)).data.checklist; assert.ok(items2.every((i) => i.done), 'checklist state kept'); assert.equal((await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'Dusted the corners' })).data.status, 'Submitted');
  assert.equal((await call('hk', 'POST', `/staff/tasks/${id}/reopen`, { reason: 'Reject: still not right' })).data.status, 'Reopened', 'a submitted task can be sent back'); await call('s1', 'POST', `/staff/tasks/${id}/start`, {}); await call('s1', 'POST', `/staff/tasks/${id}/submit`, { note: 'Third time lucky' }); assert.equal((await call('hk', 'POST', `/staff/tasks/${id}/approve`, {})).data.status, 'Completed');
  const acts = (await call('hk', 'GET', `/staff/tasks/${id}`)).data.history.map((h) => h.action); for (const a of ['assigned', 'started', 'submitted', 'approved', 'reopened']) assert.ok(acts.includes(a), a);
  assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeTask', action: 'approve' })); assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeTask', entityLabel: /TSK/, newValue: { status: 'Reopened' } }));
  assert.equal((await call('s1', 'GET', '/staff/tasks/mine?status=history')).data.some((x) => x._id === id), true, 'task history for the employee');
});
test('11.5 proof rules: note-only, photo-only and checklist-only proofs each work; no proof is refused; review can be switched off per task', async () => {
  const a = (await mkTask('hk')).data; await call('s1', 'POST', `/staff/tasks/${a._id}/start`, {}); assert.equal((await call('s1', 'POST', `/staff/tasks/${a._id}/submit`, {})).status, 400); assert.equal((await call('s1', 'POST', `/staff/tasks/${a._id}/submit`, { note: 'ok' })).status, 400, 'too short to count'); assert.equal((await call('s1', 'POST', `/staff/tasks/${a._id}/submit`, { note: 'All done properly' })).data.status, 'Submitted', 'note proof');
  const b = (await mkTask('hk')).data; await call('s1', 'POST', `/staff/tasks/${b._id}/start`, {}); await call('s1', 'POST', `/staff/tasks/${b._id}/photos`, PNG, { 'Content-Type': 'image/png' }); assert.equal((await call('s1', 'POST', `/staff/tasks/${b._id}/submit`, {})).data.status, 'Submitted', 'photo proof');
  const l = (await mkTask('hk', { checklist: ['One'] })).data; await call('s1', 'POST', `/staff/tasks/${l._id}/start`, {}); await call('s1', 'PUT', `/staff/tasks/${l._id}/checklist/${l.checklist[0]._id}`, { done: true }); assert.equal((await call('s1', 'POST', `/staff/tasks/${l._id}/submit`, {})).data.status, 'Submitted', 'checklist proof');
  const d = (await mkTask('hk', { requiresReview: false })).data; await call('s1', 'POST', `/staff/tasks/${d._id}/start`, {}); const done = await call('s1', 'POST', `/staff/tasks/${d._id}/submit`, { note: 'Straight to completed' }); assert.equal(done.data.status, 'Completed'); assert.ok(done.data.completedAt);
  const free = (await mkTask('hk', { proofRequired: false, requiresReview: false })).data; await call('s1', 'POST', `/staff/tasks/${free._id}/start`, {}); assert.equal((await call('s1', 'POST', `/staff/tasks/${free._id}/submit`, {})).data.status, 'Completed', 'manager may waive proof for a task');
  const rm = (await mkTask('hk')).data; await call('s1', 'POST', `/staff/tasks/${rm._id}/start`, {}); const p = await call('s1', 'POST', `/staff/tasks/${rm._id}/photos`, PNG, { 'Content-Type': 'image/png' }); assert.equal((await call('s1', 'DELETE', `/staff/tasks/${rm._id}/photos/${p.data.attachment}`)).status, 200); assert.equal((await call('s1', 'POST', `/staff/tasks/${rm._id}/submit`, {})).status, 400); assert.equal(await M.Attachment.countDocuments({ _id: p.data.attachment }), 0);
  const sup = await call('hk', 'POST', `/staff/tasks/${rm._id}/files?name=Floor%20plan`, PDF, { 'Content-Type': 'application/pdf' }); assert.equal(sup.status, 201); assert.equal((await call('s1', 'GET', `/files/${sup.data._id}`)).status, 200); assert.equal((await call('s2', 'GET', `/files/${sup.data._id}`)).status, 403); assert.equal((await call('s1', 'POST', `/staff/tasks/${rm._id}/files?name=x`, PDF, { 'Content-Type': 'application/pdf' })).status, 403, 'employees cannot attach manager files');
});
test('11.5 concurrency: two simultaneous submits / approvals result in exactly one transition and one notification', async (tctx) => {
  if (!c.concurrency(tctx)) return;
  const t = (await mkTask('hk', { requiresReview: true })).data; await call('s1', 'POST', `/staff/tasks/${t._id}/start`, {});
  const subs = await Promise.all([1, 2, 3].map(() => call('s1', 'POST', `/staff/tasks/${t._id}/submit`, { note: 'Done at once' }))); assert.equal(subs.filter((r) => r.status === 200).length, 1, JSON.stringify(subs.map((s) => s.status)));
  assert.equal((await notes('hk')).filter((x) => x.type === 'staff_task' && x.title.includes(t.title) && /submitted/i.test(x.title)).length, 1);
  const aps = await Promise.all([1, 2, 3].map(() => call('hk', 'POST', `/staff/tasks/${t._id}/approve`, {}))); assert.equal(aps.filter((r) => r.status === 200).length, 1); assert.equal((await notes('s1')).filter((x) => x.title.includes(t.title) && /approved/i.test(x.title)).length, 1);
});
test('11.5 reassign, edit and cancel: guarded, audited, both people told, old assignee loses access', async () => {
  const t = (await mkTask('hk', { title: 'Move linen' })).data;
  assert.equal((await call('hk', 'POST', `/staff/tasks/${t._id}/reassign`, { assigneeId: T.s1._id })).status, 400, 'already theirs'); assert.equal((await call('hk', 'POST', `/staff/tasks/${t._id}/reassign`, { assigneeId: T.chef._id })).status, 400, 'other department');
  const r = await call('hk', 'POST', `/staff/tasks/${t._id}/reassign`, { assigneeId: T.s2._id, note: 'Staff One is off' }); assert.equal(r.status, 200, JSON.stringify(r)); assert.equal(r.data.status, 'Assigned'); assert.equal(r.data.reassignments.length, 1);
  assert.ok((await notes('s2')).some((x) => /reassigned to you: Move linen/.test(x.title))); assert.ok((await notes('s1')).some((x) => /reassigned away from you: Move linen/.test(x.title)));
  assert.equal((await call('s1', 'GET', `/staff/tasks/${t._id}`)).status, 404, 'the previous assignee no longer sees it'); assert.equal((await call('s1', 'POST', `/staff/tasks/${t._id}/start`, {})).status, 404);
  assert.equal((await call('s2', 'POST', `/staff/tasks/${t._id}/reassign`, { assigneeId: T.s1._id })).status, 403);
  const e = await call('hk', 'PUT', `/staff/tasks/${t._id}`, { priority: 'Urgent', dueAt: inHours(9), checklist: ['Fold', 'Stack'] }); assert.equal(e.status, 200); assert.equal(e.data.priority, 'Urgent'); assert.equal(e.data.checklist.length, 2); assert.equal((await call('s2', 'PUT', `/staff/tasks/${t._id}`, { priority: 'Low' })).status, 403);
  assert.equal((await call('hk', 'POST', `/staff/tasks/${t._id}/cancel`, {})).status, 400, 'reason required'); const cx = await call('hk', 'POST', `/staff/tasks/${t._id}/cancel`, { reason: 'No longer needed' }); assert.equal(cx.data.status, 'Cancelled'); assert.equal(cx.data.cancelReason, 'No longer needed');
  assert.equal((await call('s2', 'POST', `/staff/tasks/${t._id}/start`, {})).status, 409); assert.equal((await call('hk', 'POST', `/staff/tasks/${t._id}/cancel`, { reason: 'Again please' })).status, 409); assert.equal((await call('hk', 'PUT', `/staff/tasks/${t._id}`, { priority: 'Low' })).status, 400); assert.equal((await call('hk', 'POST', `/staff/tasks/${t._id}/reassign`, { assigneeId: T.s1._id })).status, 400);
  assert.ok((await notes('s2')).some((x) => /cancelled: Move linen/i.test(x.title))); assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeTask', entityLabel: /reassigned/ })); assert.ok(await M.AuditLog.findOne({ entity: 'EmployeeTask', action: 'status', note: 'No longer needed' }));
});
test('11.5 overdue and due-soon reminders fire once per task, however often the sweep runs; board counts are real', async () => {
  const od = (await mkTask('hk', { title: 'Overdue one' })).data; const soon = (await mkTask('hk', { title: 'Due soon one', dueAt: inHours(0.5) })).data; await M.EmployeeTask.updateOne({ _id: od._id }, { dueAt: new Date(Date.now() - 3600e3) });
  assert.ok((await call('hk', 'GET', '/staff/tasks?overdue=true')).data.some((x) => x._id === od._id && x.overdue === true)); assert.equal((await call('hk', 'GET', '/staff/tasks?overdue=true')).data.some((x) => x._id === soon._id), false);
  const first = await tasksSvc.sweep(); assert.ok(first >= 2); const count = async (re) => (await M.Notification.find({ type: 'staff_task', title: re })).length;
  assert.equal(await count(/Task overdue: Overdue one/), 2, 'assignee + assigner once each'); assert.equal(await count(/Task due soon: Due soon one/), 1);
  await tasksSvc.sweep(); await tasksSvc.sweep(); assert.equal(await count(/Task overdue: Overdue one/), 2); assert.equal(await count(/Task due soon: Due soon one/), 1);
  const b = await call('gm', 'GET', '/staff/tasks/board'); assert.equal(b.status, 200); const total = Object.entries(b.data.counts).filter(([k]) => k !== 'overdue').reduce((s, [, v]) => s + v, 0); assert.equal(total, await M.EmployeeTask.countDocuments()); assert.ok(b.data.counts.overdue >= 1 && b.data.counts.completed >= 1 && b.data.counts.cancelled >= 1);
  assert.ok(b.data.byDepartment.some((d) => d.department === 'Housekeeping')); assert.ok(b.data.byEmployee.some((x) => x.employee.fullName === 'Staff One')); const hb = await call('hk', 'GET', '/staff/tasks/board'); assert.ok(hb.data.byDepartment.every((d) => d.department === 'Housekeeping'));
  assert.equal((await call('s1', 'GET', '/staff/tasks/board')).status, 403);
});
test('11.5 existing Phase 5 / Phase 10 work lists are untouched', async () => {
  assert.equal((await call('hk', 'GET', '/housekeeping/tasks')).status, 200); assert.equal((await call('hk', 'GET', '/maintenance/issues')).status, 200);
  const op = await call('hk', 'GET', `/staff/employees/${T.s1._id}/operational`); assert.equal(op.status, 200); assert.equal(op.data.linked, true); assert.equal(typeof op.data.openHousekeepingTasks, 'number');
});

/* ================= self service ================= */
test('self-service: /staff/me gives an employee their own shifts, attendance, leave, warnings and training only', async () => {
  const me = await call('s1', 'GET', '/staff/me'); assert.equal(me.status, 200); assert.equal(me.data.linked, true); assert.equal(me.data.employee.isSelf, true); assert.ok(me.data.schedule.rows.length === 1); assert.ok(me.data.warnings.every((w) => w.employee._id === T.s1._id)); assert.ok(me.data.training.length >= 1);
  const nobody = await call('rec', 'GET', '/staff/me'); assert.equal(nobody.status, 200);
  assert.equal((await call(null, 'GET', '/staff/me')).status, 401);
});

/* ================= audit, migration, dashboard, reports ================= */
test('audit: every sensitive Phase 11 operation leaves an entry, and no secrets are logged', async () => {
  for (const [entity, action] of [['Employee', 'create'], ['Employee', 'status'], ['SalaryRecord', 'create'], ['SalaryRecord', 'update'], ['PerformanceReview', 'create'], ['EmployeeWarning', 'create'], ['TrainingRecord', 'create'], ['ResignationRecord', 'create'], ['ResignationRecord', 'status'], ['EmployeeTask', 'create'], ['EmployeeTask', 'approve'], ['EmployeeTask', 'update'], ['Attachment', 'create']])
    assert.ok(await M.AuditLog.findOne({ entity, action }), `${entity}/${action} audited`);
  const all = JSON.stringify(await M.AuditLog.find({ module: { $in: ['Staff', 'Users'] } }).lean()); assert.ok(!/Awadh@123/.test(all), 'no plaintext password'); assert.ok(!/\$2[aby]\$/.test(all), 'no password hash');
  assert.ok((await call('owner', 'GET', '/audit-logs?module=Staff&limit=5')).data.length > 0);
});
test('migration: idempotent, additive, preserves users / roles / custom roles; salary only Owner & GM; self-service for everyone', async () => {
  const users = await M.User.countDocuments(); const roles = await M.Role.countDocuments(); const custom = await M.Role.findOne({ name: 'Salary viewer (test)' }); const before = [...custom.permissions];
  const linked = await runMigrations({}); const unlinkedBefore = users - (await M.Employee.countDocuments({ user: { $ne: null } })); assert.equal(unlinkedBefore, 0, 'every login now has an employee record'); assert.ok((linked.employeesBackfilled || 0) >= 0);
  const emps = await M.Employee.countDocuments(); const r = await runMigrations({}); assert.equal(r.rolePermissionGrants, 0); assert.equal(r.employeesBackfilled || 0, 0); assert.equal(await M.User.countDocuments(), users); assert.equal(await M.Role.countDocuments(), roles); assert.equal(await M.Employee.countDocuments(), emps); assert.deepEqual([...(await M.Role.findById(custom._id)).permissions], before, 'custom roles untouched');
  const codes = (await M.Permission.find({ code: /^staff\./ })).map((p) => p.code); assert.equal(codes.length, 44); const role = async (k) => (await M.Role.findOne({ key: k })).permissions.filter((p) => p.startsWith('staff.'));
  assert.ok((await role('hotel_owner')).includes('staff.salary.view') && (await role('general_manager')).includes('staff.salary.edit')); for (const k of ['accounts_manager', 'housekeeping_manager', 'director', 'housekeeping_staff', 'receptionist']) assert.ok(!(await role(k)).some((p) => p.startsWith('staff.salary')), k);
  assert.deepEqual((await role('housekeeping_staff')).sort(), ['staff.leave.request', 'staff.self.view', 'staff.task.work']); assert.ok((await role('housekeeping_manager')).includes('staff.task.assign') && !(await role('housekeeping_manager')).includes('staff.task.assignAll') && !(await role('housekeeping_manager')).includes('staff.employee.viewAll'));
  // an "old" database: marker removed and permissions stripped -> exactly those are re-granted, nothing else changes
  const hkm = await M.Role.findOne({ key: 'housekeeping_manager' }); const nonStaff = hkm.permissions.filter((p) => !p.startsWith('staff.')); hkm.permissions = nonStaff; await hkm.save(); await M.Migration.deleteOne({ key: 'phase11-role:housekeeping_manager' });
  const r2 = await runMigrations({}); assert.ok(r2.rolePermissionGrants > 10); const after = await M.Role.findOne({ key: 'housekeeping_manager' }); assert.deepEqual(after.permissions.filter((p) => !p.startsWith('staff.')).sort(), nonStaff.sort()); assert.ok(after.permissions.includes('staff.task.assign'));
  // a later manual removal by an administrator is respected (the marker prevents re-adding)
  after.permissions = after.permissions.filter((p) => p !== 'staff.warning.manage'); await after.save(); await runMigrations({}); assert.ok(!(await M.Role.findOne({ key: 'housekeeping_manager' })).permissions.includes('staff.warning.manage'));
});
test('dashboard: every figure comes from real records, scoped by department, with filters', async () => {
  await call('gm', 'POST', '/staff/attendance', { employeeId: T.s2._id, date: ymd(0), status: 'Absent' });
  const d = await call('gm', 'GET', '/staff/dashboard'); assert.equal(d.status, 200); const active = await M.Employee.countDocuments({ employmentStatus: 'Active' }); assert.equal(d.data.employees.active, active); assert.equal(d.data.employees.total, await M.Employee.countDocuments()); assert.equal(d.data.employees.left, await M.Employee.countDocuments({ employmentStatus: 'Left' }));
  assert.equal(d.data.employees.byDepartment.reduce((s, x) => s + x.active, 0), active); assert.ok(d.data.absentToday.some((x) => x._id === T.s2._id)); assert.equal(d.data.attendanceToday.Absent, 1); assert.equal(Object.values(d.data.attendanceToday).filter((v) => typeof v === 'number').length > 4, true);
  assert.equal(d.data.pendingLeave, await M.LeaveRequest.countDocuments({ status: 'Pending' })); assert.equal(d.data.tasks.overdue, await M.EmployeeTask.countDocuments({ status: { $in: ['Assigned', 'In Progress', 'Submitted', 'Reopened'] }, dueAt: { $lt: new Date() } })); assert.equal(d.data.tasks.completed, await M.EmployeeTask.countDocuments({ status: 'Completed' }));
  assert.ok(d.data.upcomingTraining.length >= 1); assert.ok(d.data.recentActivity.length > 0); assert.equal(d.data.upcomingWeeklyOffs.length, 6);
  const hk = await call('hk', 'GET', '/staff/dashboard'); assert.equal(hk.data.employees.total, await M.Employee.countDocuments({ department: 'Housekeeping' })); assert.equal(hk.data.scope, 'Housekeeping'); assert.equal((await call('hk', 'GET', '/staff/dashboard?department=Kitchen')).data.employees.total, 0, 'cannot widen scope with a filter');
  const f = await call('gm', 'GET', '/staff/dashboard?department=Kitchen'); assert.ok(f.data.employees.byDepartment.every((x) => x.department === 'Kitchen')); assert.equal((await call('s1', 'GET', '/staff/dashboard')).status, 403); assert.equal((await call('rec', 'GET', '/staff/dashboard')).status, 403);
  assert.equal((await call('gm', 'GET', `/staff/dashboard?date=${ymd(-1)}`)).data.date, ymd(-1)); assert.equal((await call('gm', 'GET', '/staff/dashboard?date=garbage')).status, 400);
});
test('reports: all twelve exist, are department-scoped, filterable, exportable as CSV (formula-safe); salary report is separately protected', async () => {
  const types = (await call('gm', 'GET', '/staff/reports')).data.map((t) => t.key); for (const k of ['directory', 'departments', 'attendance', 'shifts', 'leave', 'weeklyoff', 'overtime', 'tasks', 'performance', 'training', 'warnings', 'resignations']) assert.ok(types.includes(k), k);
  for (const k of types) { const r = await call('gm', 'GET', `/staff/reports/${k}?from=${ymd(-30)}&to=${ymd(30)}`); assert.equal(r.status, 200, `${k}: ${JSON.stringify(r).slice(0, 200)}`); assert.ok(r.data.columns.length >= 4 && Array.isArray(r.data.rows), k); }
  assert.ok(!(await call('hk', 'GET', '/staff/reports')).data.some((t) => t.key === 'salary')); assert.equal((await call('hk', 'GET', '/staff/reports/salary')).status, 403); assert.equal((await call('s1', 'GET', '/staff/reports/directory')).status, 403); assert.equal((await call('rec', 'GET', '/staff/reports/attendance')).status, 403);
  const hkDir = await call('hk', 'GET', '/staff/reports/directory'); assert.ok(hkDir.data.rows.length > 0 && hkDir.data.rows.every((x) => x.department === 'Housekeeping')); assert.equal((await call('hk', 'GET', '/staff/reports/directory?department=Kitchen')).data.rows.length, 0);
  assert.equal((await call('gm', 'GET', '/staff/reports/directory?status=Left')).data.rows.every((x) => x.employmentStatus === 'Left'), true); assert.equal((await call('gm', 'GET', '/staff/reports/attendance?from=2020-01-01&to=2026-12-31')).status, 400, 'range capped'); assert.equal((await call('gm', 'GET', '/staff/reports/nonsense')).status, 400);
  await mkEmp({ fullName: '=HYPERLINK("http://x")', department: 'Sales' }); const csv = await c.raw('gm', 'GET', '/staff/reports/directory?format=csv&department=Sales'); assert.match(csv.headers['content-type'], /text\/csv/); assert.ok(csv.text.includes("'=HYPERLINK"), 'formula injection neutralised'); assert.ok(csv.text.split('\n')[0].includes('Code'));
  const sal = await call('gm', 'GET', '/staff/reports/salary'); assert.ok(sal.data.rows.length > 0); const wo = await call('gm', 'GET', '/staff/reports/departments'); assert.ok(wo.data.rows.reduce((s, r) => s + r.total, 0) === await M.Employee.countDocuments());
});
