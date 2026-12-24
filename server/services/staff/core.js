/** Phase 11 shared helpers: department scoping, "my employee", history entries, guarded transitions. Authorization is enforced HERE and in the routes, never only in the UI. */
const mongoose = require('mongoose');
const { Employee } = require('../../models');
const { notFound, forbidden, bad } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');

const has = (req, p) => !!req.permissions?.has(p);
const isId = (v) => mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(String(v));
const needId = (v, label = 'Record') => { if (!isId(v)) throw notFound(`${label} not found`); return String(v); };
const entry = (req, action, extra = {}) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name || 'System', action, ...extra });
const todayYmd = () => T.hotelYmd(new Date());
const ymd = (v, label = 'Date') => { if (!T.isYmd(v)) throw bad(`${label} must be a valid date (YYYY-MM-DD)`); return v; };

/** People holding staff.employee.viewAll work across every department; everyone else is limited to their own department (PDF 1.3 "staff normally restricted to their own department"). */
const seesAllDepts = (req) => has(req, 'staff.employee.viewAll');
const deptFilter = (req) => (seesAllDepts(req) ? {} : { department: req.user.department });
const inScope = (req, emp) => seesAllDepts(req) || emp.department === req.user.department;

async function myEmployee(req) {
  if (req._myEmp === undefined) req._myEmp = await Employee.findOne({ user: req.user._id });
  return req._myEmp;
}
const isOwn = async (req, emp) => { const me = await myEmployee(req); return !!me && String(me._id) === String(emp._id); };

/**
 * Load an employee the caller may act on. `perm` is the permission that grants access to OTHER people's records of this kind;
 * `selfOk` additionally lets an employee read their own record (needs staff.self.view). Out-of-scope = 404 so existence is not revealed.
 */
async function loadEmployee(req, id, { perm, selfOk = false, select } = {}) {
  needId(id, 'Employee');
  const q = Employee.findById(id); if (select) q.select(select);
  const emp = await q; if (!emp) throw notFound('Employee not found');
  if (perm && has(req, perm) && inScope(req, emp)) return emp;
  if (selfOk && has(req, 'staff.self.view') && (await isOwn(req, emp))) return emp;
  throw notFound('Employee not found');
}
/** Ids of the employees the caller may see for permission `perm` (null = everyone). Used to scope list queries of child records. */
async function scopedEmployeeIds(req, perm, { includeSelf = false } = {}) {
  const ids = [];
  if (perm && has(req, perm)) { if (seesAllDepts(req)) return null; ids.push(...(await Employee.find({ department: req.user.department }).distinct('_id'))); }
  if (includeSelf && has(req, 'staff.self.view')) { const me = await myEmployee(req); if (me) ids.push(me._id); }
  return [...new Set(ids.map(String))];
}
const empFilter = (ids, field = 'employee') => (ids === null ? {} : { [field]: { $in: ids } });
const assertWrite = (req, emp, perm) => { if (!has(req, perm) || !inScope(req, emp)) throw forbidden('You cannot do this for this employee'); };

function pageArgs(q, def = 25) { const page = Math.max(1, parseInt(q.page, 10) || 1); const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || def)); return { page, limit, skip: (page - 1) * limit }; }
const pageOut = (data, total, page, limit) => ({ data, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
const lostRace = (what = 'This record') => Object.assign(new Error(`${what} was changed by someone else just now. Reload and try again.`), { status: 409 });
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
function diff(before, after, keys) {
  const ch = {}; for (const k of keys) { const a = JSON.stringify(before[k] ?? null); const b = JSON.stringify(after[k] ?? null); if (a !== b) ch[k] = { from: before[k] ?? null, to: after[k] ?? null }; } return ch;
}
const minorToRupees = (m) => (m == null ? null : Math.round(m) / 100);
const toMinor = (v, label = 'Amount') => { const n = Number(v); if (v === '' || v == null || !Number.isFinite(n)) throw bad(`${label} must be a number`); if (n < 0) throw bad(`${label} cannot be negative`); const m = Math.round(n * 100); if (Math.abs(n * 100 - m) > 1e-6) throw bad(`${label} can have at most 2 decimal places`); if (m > 1e11) throw bad(`${label} is too large`); return m; };

/** Active users who hold `perm` and may act on `department` (everyone with viewAll, or the same department). Used to notify the right approvers rather than broadcasting. */
async function approvers(perm, department) {
  const { User, Role } = require('../../models');
  const roles = await Role.find({ permissions: perm }).select('permissions crossDepartment').lean(); if (!roles.length) return [];
  const all = new Set(roles.filter((r) => r.permissions.includes('staff.employee.viewAll')).map(String));
  const users = await User.find({ role: { $in: roles.map((r) => r._id) }, active: true }).select('department role').lean();
  const allIds = new Set(roles.filter((r) => r.permissions.includes('staff.employee.viewAll')).map((r) => String(r._id)));
  return users.filter((u) => allIds.has(String(u.role)) || u.department === department).map((u) => u._id);
}
module.exports = { approvers, has, isId, needId, entry, todayYmd, ymd, seesAllDepts, deptFilter, inScope, myEmployee, isOwn, loadEmployee, scopedEmployeeIds, empFilter, assertWrite, pageArgs, pageOut, lostRace, pick, diff, toMinor, minorToRupees };
