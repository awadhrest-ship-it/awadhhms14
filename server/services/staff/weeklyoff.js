/** Phase 11.2 weekly off. Per-employee days (the hotel has NOT said everyone is off on Sunday); each change closes the previous record so history is kept. */
const { WeeklyOff, Employee } = require('../../models');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, conflict } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');
const R = require('./roster');

async function set(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.weeklyoff.manage' }); C.ymd(b.effectiveFrom, 'Effective from');
  const days = [...new Set(b.days)].sort(); if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw bad('Days must be 0 (Sunday) to 6 (Saturday)');
  if (emp.employmentStatus !== 'Active') throw bad('Weekly off can only be set for active employees');
  const cur = await WeeklyOff.findOne({ employee: emp._id, $or: [{ effectiveTo: null }, { effectiveTo: { $exists: false } }] }).sort({ effectiveFrom: -1 });
  if (cur && cur.effectiveFrom >= b.effectiveFrom) throw conflict(`A weekly-off schedule already starts on ${cur.effectiveFrom}. Choose a later date.`);
  // shifts assigned on the new off days (next 90 days from the effective date) -> shown; blocking unless force
  const to = T.addDaysYmd(b.effectiveFrom, 90); const shifts = await R.resolve([emp._id], b.effectiveFrom, to); const clash = [];
  for (const [d, l] of shifts.get(String(emp._id)) || []) if (days.includes(T.dow(d))) clash.push({ date: d, shift: l.map((x) => x.template.name).join(', ') });
  if (clash.length && !b.force) throw conflict(`${clash.length} assigned shift(s) fall on these weekly-off days. Adjust the shifts, or save with force to keep both.`, clash.slice(0, 10));
  if (cur) { cur.effectiveTo = T.addDaysYmd(b.effectiveFrom, -1); cur.history.push(C.entry(req, 'closed', { note: `Replaced from ${b.effectiveFrom}` })); await cur.save(); }
  const w = await WeeklyOff.create({ employee: emp._id, days, effectiveFrom: b.effectiveFrom, note: b.note, createdBy: req.user._id, history: [C.entry(req, 'set', { changes: { days } })] });
  if (emp.user) await notify({ type: 'staff_weeklyoff', title: 'Your weekly off was updated', message: `From ${b.effectiveFrom}`, link: '/staff/my', user: emp.user, dedupeKey: `woff:${w._id}` });
  await audit(req, { action: 'create', module: 'Staff', entity: 'WeeklyOff', entityId: w._id, entityLabel: `${emp.employeeCode} weekly off`, oldValue: cur ? { days: cur.days, effectiveFrom: cur.effectiveFrom } : null, newValue: { days, effectiveFrom: b.effectiveFrom }, note: clash.length ? `Saved with ${clash.length} shift clash(es)` : undefined });
  return { ...w.toObject(), clashes: clash };
}
async function list(req, q) {
  const f = {}; const ids = await C.scopedEmployeeIds(req, 'staff.weeklyoff.view', { includeSelf: true }); Object.assign(f, C.empFilter(ids));
  if (q.current !== 'false') f.$or = [{ effectiveTo: null }, { effectiveTo: { $exists: false } }, { effectiveTo: { $gte: C.todayYmd() } }];
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  let rows = await WeeklyOff.find(f).populate('employee', 'fullName employeeCode department').sort({ effectiveFrom: -1 }).limit(500).lean();
  if (q.department) rows = rows.filter((r) => r.employee?.department === q.department);
  return rows.map((r) => ({ ...r, history: undefined }));
}
async function calendar(req, q) {                      // month grid of weekly-off days with shift-clash flags
  const date = q.month ? `${q.month}-01` : `${C.todayYmd().slice(0, 7)}-01`; const [from, to] = require('./shifts').rangeFor('month', date);
  const f = { employmentStatus: 'Active', ...C.deptFilter(req) }; if (!C.has(req, 'staff.weeklyoff.view')) { const me = await C.myEmployee(req); if (!me) return { from, to, rows: [] }; f._id = me._id; delete f.department; }
  if (q.department && (C.seesAllDepts(req) || q.department === req.user.department)) f.department = q.department;
  const emps = await Employee.find(f).sort({ department: 1, fullName: 1 }); const sc = await R.scheduleFor(emps, from, to);
  return { from, to, rows: sc.map((r) => ({ employee: r.employee, days: r.days.map((d) => ({ date: d.date, off: d.weeklyOff, clash: d.weeklyOff && d.shifts.length > 0 })) })) };
}
module.exports = { set, list, calendar };
