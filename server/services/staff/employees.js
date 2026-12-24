/** Phase 11.1 Employee records. Salary is never read here. Role / department changes on a linked login go through the SAME rules as Phase 1 user management. */
const bcrypt = require('bcryptjs');
const { Employee, User, Role, Counter, HousekeepingTask, MaintenanceIssue } = require('../../models');
const { DEPARTMENTS } = require('../../config/permissions');
const { audit } = require('../audit');
const { bad, notFound, forbidden, conflict } = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/wrap');
const C = require('./core');

const FIELDS = ['fullName', 'phone', 'email', 'address', 'dateOfBirth', 'gender', 'department', 'designation', 'role', 'dateOfJoining', 'employmentType', 'emergencyContact', 'biometricIds', 'notes'];
const toDay = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00.000Z`) : undefined);
const present = (e, { history = false } = {}) => {
  const o = e.toObject ? e.toObject() : e; delete o.__v; if (!history) delete o.history; return o;
};

async function assertRoleGrant(req, roleId) {                         // the Phase 1 rule: you cannot hand out permissions you do not hold yourself
  const role = await Role.findById(roleId); if (!role) throw bad('Role not found');
  const mine = new Set(req.user.role.permissions);
  if (role.permissions.some((p) => !mine.has(p))) throw forbidden('You cannot assign a role that holds permissions you do not hold yourself');
  return role;
}
async function assertBiometricFree(ids, exceptId) {
  if (!ids?.length) return;
  const clash = await Employee.findOne({ biometricIds: { $in: ids }, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select('fullName employeeCode');
  if (clash) throw conflict(`That attendance-device ID is already mapped to ${clash.fullName} (${clash.employeeCode})`);
}
const uniq = (a) => [...new Set((a || []).map((x) => String(x).trim()).filter(Boolean))];

async function list(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = { ...C.deptFilter(req) };
  if (q.department) { if (!C.seesAllDepts(req) && q.department !== req.user.department) return C.pageOut([], 0, page, limit); f.department = String(q.department); }
  if (q.status) f.employmentStatus = String(q.status); if (q.role && C.isId(q.role)) f.role = q.role;
  if (q.linked === 'yes') f.user = { $ne: null }; if (q.linked === 'no') f.user = null;
  if (q.q) { const r = new RegExp(escapeRegex(String(q.q).slice(0, 60)), 'i'); f.$or = [{ fullName: r }, { employeeCode: r }, { phone: r }, { email: r }, { designation: r }]; }
  const [rows, total] = await Promise.all([
    Employee.find(f).select('-history -address -emergencyContact -notes -biometricIds').populate('role', 'name key').populate('user', 'email active').sort({ fullName: 1 }).skip(skip).limit(limit).lean(),
    Employee.countDocuments(f)]);
  return C.pageOut(rows, total, page, limit);
}
async function summary(req) {                                           // directory header counts: by status and by department (own scope)
  const m = { ...C.deptFilter(req) };
  const [byStatus, byDept] = await Promise.all([
    Employee.aggregate([{ $match: m }, { $group: { _id: '$employmentStatus', n: { $sum: 1 } } }]),
    Employee.aggregate([{ $match: { ...m, employmentStatus: 'Active' } }, { $group: { _id: '$department', n: { $sum: 1 } } }, { $sort: { _id: 1 } }])]);
  const st = Object.fromEntries(byStatus.map((x) => [x._id, x.n]));
  return { total: Object.values(st).reduce((a, b) => a + b, 0), active: st.Active || 0, inactive: st.Inactive || 0, left: st.Left || 0, byDepartment: byDept.map((x) => ({ department: x._id, count: x.n })) };
}
async function get(req, id) {
  const emp = await C.loadEmployee(req, id, { perm: 'staff.employee.view', selfOk: true });
  const own = await C.isOwn(req, emp); const managerView = C.has(req, 'staff.employee.view') && C.inScope(req, emp);
  const o = await Employee.findById(emp._id).populate('role', 'name key').populate('user', 'email active department lastLoginAt').lean(); delete o.__v;
  if (!managerView) { delete o.history; delete o.notes; }                // a person seeing only their own record does not get internal notes / change history
  return { ...o, isSelf: own };
}

/** Create a login for the employee (Phase 1 account, same rules as POST /users). */
async function createLogin(req, emp, { email, password, role }) {
  if (!C.has(req, 'users.create')) throw forbidden('Creating a login needs the "Create users" permission');
  const r = await assertRoleGrant(req, role);
  const user = await User.create({ name: emp.fullName, email, phone: emp.phone, password: await bcrypt.hash(password, 10), role: r._id, department: emp.department });
  await audit(req, { action: 'create', module: 'Users', entity: 'User', entityId: user._id, entityLabel: user.email, newValue: user, note: `Created from employee ${emp.employeeCode}` });
  return user;
}
async function linkUser(req, emp, userId) {
  if (!C.has(req, 'users.edit')) throw forbidden('Linking a login needs the "Edit users" permission');
  C.needId(userId, 'User'); const u = await User.findById(userId).populate('role'); if (!u) throw bad('That login was not found');
  const other = await Employee.findOne({ user: u._id, _id: { $ne: emp._id } }).select('fullName'); if (other) throw conflict(`That login already belongs to ${other.fullName}`);
  emp.user = u._id; emp.department = u.department; emp.role = u.role._id;              // the login is the source of truth: linking can never widen anyone's access
  return u;
}

async function create(req, b) {
  const dupBio = uniq(b.biometricIds); await assertBiometricFree(dupBio);
  let roleRef; if (b.role) { await assertRoleGrant(req, b.role); roleRef = b.role; }
  const emp = new Employee({ ...C.pick(b, FIELDS), biometricIds: dupBio, role: roleRef, dateOfBirth: toDay(b.dateOfBirth), dateOfJoining: toDay(b.dateOfJoining),
    employeeCode: await Counter.next('EMP', 4), createdBy: req.user._id, updatedBy: req.user._id, history: [C.entry(req, 'created')] });
  if (b.userId) await linkUser(req, emp, b.userId);
  else if (b.login) { const u = await createLogin(req, emp, b.login); emp.user = u._id; emp.role = u.role; }
  try { await emp.save(); } catch (e) { if (e.code === 11000 && b.login) await User.deleteOne({ _id: emp.user }); throw e; }
  await audit(req, { action: 'create', module: 'Staff', entity: 'Employee', entityId: emp._id, entityLabel: `${emp.employeeCode} ${emp.fullName}`, newValue: present(emp) });
  return present(emp);
}

async function update(req, id, b) {
  const emp = await C.loadEmployee(req, id, { perm: 'staff.employee.edit' });
  const before = emp.toObject(); const patch = { ...b };
  if (patch.biometricIds) { patch.biometricIds = uniq(patch.biometricIds); await assertBiometricFree(patch.biometricIds, emp._id); }
  if (patch.dateOfBirth !== undefined) patch.dateOfBirth = toDay(patch.dateOfBirth); if (patch.dateOfJoining !== undefined) patch.dateOfJoining = toDay(patch.dateOfJoining);
  const deptChange = patch.department && patch.department !== emp.department; const roleChange = patch.role && String(patch.role) !== String(emp.role || '');
  if (!C.seesAllDepts(req) && deptChange) throw forbidden('Moving an employee to another department needs access to all departments');
  let user = null;
  if (emp.user && (deptChange || roleChange)) {                         // changing what a LOGIN may do/see is Phase 1 territory: needs users.edit and the grant rule
    if (!C.has(req, 'users.edit')) throw forbidden('Changing the department or role of an employee who has a login needs the "Edit users" permission');
    user = await User.findById(emp.user); if (!user) throw bad('The linked login no longer exists');
    if (String(user._id) === String(req.user._id)) throw forbidden('You cannot change the department or role of your own login');
  }
  if (roleChange) await assertRoleGrant(req, patch.role);
  Object.assign(emp, C.pick(patch, FIELDS)); emp.updatedBy = req.user._id;
  const changes = C.diff(before, emp.toObject(), FIELDS); if (!Object.keys(changes).length) return present(emp);
  emp.history.push(C.entry(req, 'updated', { changes }));
  if (user) {
    const ub = user.toObject(); if (deptChange) user.department = patch.department; if (roleChange) user.role = patch.role; await user.save();
    await audit(req, { action: 'update', module: 'Users', entity: 'User', entityId: user._id, entityLabel: user.email, oldValue: ub, newValue: user, note: `Changed via employee ${emp.employeeCode}` });
  }
  await emp.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'Employee', entityId: emp._id, entityLabel: `${emp.employeeCode} ${emp.fullName}`, oldValue: C.pick(before, Object.keys(changes)), newValue: C.pick(emp.toObject(), Object.keys(changes)), note: (deptChange || roleChange) ? 'Department / role change' : undefined });
  return present(emp);
}

/** Employment status is an explicit action. It never touches the login unless deactivateLogin is requested AND the caller holds users.delete. */
async function setStatus(req, id, { status, note, leftOn, deactivateLogin }) {
  const emp = await C.loadEmployee(req, id, { perm: 'staff.employee.status' });
  if (emp.employmentStatus === status && !deactivateLogin) return present(emp);
  const before = { employmentStatus: emp.employmentStatus, leftOn: emp.leftOn };
  emp.employmentStatus = status; emp.updatedBy = req.user._id;
  if (status === 'Left') { emp.leftOn = toDay(leftOn) || toDay(C.todayYmd()); emp.exitNote = note; } else { emp.leftOn = undefined; }
  let loginDeactivated = false;
  if (deactivateLogin) {
    if (!emp.user) throw bad('This employee has no login to deactivate');
    if (!C.has(req, 'users.delete')) throw forbidden('Deactivating a login needs the "Deactivate users" permission');
    const u = await User.findById(emp.user); if (u && String(u._id) === String(req.user._id)) throw bad('You cannot deactivate your own account');
    if (u && u.active) { const ub = u.toObject(); u.active = false; await u.save(); loginDeactivated = true;
      await audit(req, { action: 'delete', module: 'Users', entity: 'User', entityId: u._id, entityLabel: u.email, oldValue: ub, newValue: { active: false }, note: `Login deactivated with employee status ${status}` }); }
  }
  emp.history.push(C.entry(req, 'status', { note, changes: { employmentStatus: { from: before.employmentStatus, to: status }, loginDeactivated } }));
  await emp.save();
  await audit(req, { action: 'status', module: 'Staff', entity: 'Employee', entityId: emp._id, entityLabel: `${emp.employeeCode} ${emp.fullName}`, oldValue: before, newValue: { employmentStatus: status, loginDeactivated }, note });
  return present(emp);
}

/** Read-only pointers into Phase 5 / 10 so the profile shows the person's operational load. Those workflows are not touched. */
async function operational(req, id) {
  const emp = await C.loadEmployee(req, id, { perm: 'staff.employee.view', selfOk: true });
  if (!emp.user) return { linked: false };
  const [hk, mnt] = await Promise.all([
    HousekeepingTask.countDocuments({ assignedTo: emp.user, status: { $in: HousekeepingTask.OPEN } }),
    MaintenanceIssue.countDocuments({ assignedTo: emp.user, status: { $in: ['Assigned', 'In Progress', 'Awaiting Verification', 'Reopened'] } })]);
  return { linked: true, openHousekeepingTasks: hk, openMaintenanceRepairs: mnt };
}
/** Active logins not yet linked to any employee record (for the "link existing login" picker). */
async function unlinkedUsers(req) {
  const linked = await Employee.find({ user: { $ne: null } }).distinct('user');
  return User.find({ _id: { $nin: linked }, active: true }).select('name email department').populate('role', 'name key').sort({ name: 1 }).lean();
}
/** Optional one-off backfill: create employee records for existing logins (idempotent; never overwrites). Used by the migration and a manager action. */
async function backfillFromUsers(req) {
  let n = 0; const linked = new Set((await Employee.find({ user: { $ne: null } }).distinct('user')).map(String));
  for (const u of await User.find().populate('role')) {
    if (linked.has(String(u._id))) continue;
    await Employee.create({ employeeCode: await Counter.next('EMP', 4), user: u._id, fullName: u.name, email: u.email, phone: u.phone, department: u.department, role: u.role?._id,
      designation: u.role?.name, employmentStatus: u.active ? 'Active' : 'Inactive', history: [{ at: new Date(), byName: req?.user?.name || 'System', action: 'created', note: 'Created from existing login' }] }); n += 1;
  }
  return n;
}
module.exports = { list, summary, get, create, update, setStatus, operational, unlinkedUsers, backfillFromUsers, DEPARTMENTS };
