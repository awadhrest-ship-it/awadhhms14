/** Phase 11.2 shift templates (Morning, Evening, Night, Split, Custom, Rotating) and assignments. Timings are ALWAYS entered by the hotel - none are defaulted. */
const { ShiftTemplate, ShiftAssignment, Employee } = require('../../models');
const { SHIFT_TYPES } = require('../../models/staff');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, notFound, conflict } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');
const R = require('./roster');

const MAX_RANGE_DAYS = 366;
const present = (t) => { const o = t.toObject ? t.toObject() : { ...t }; delete o.__v; delete o.history; return { ...o, intervals: T.toClientIntervals(o.intervals) }; };

async function buildTemplate(b, selfId) {
  const base = { name: b.name.trim(), type: b.type, department: b.department || undefined, notes: b.notes };
  if (b.type === 'Rotating') {
    if (!b.rotation?.length) throw bad('A rotating shift needs at least one step (a shift and a number of days, or an off step)');
    const steps = [];
    for (const s of b.rotation) {
      if (s.shift) { C.needId(s.shift, 'Shift'); const t = await ShiftTemplate.findById(s.shift); if (!t || !t.active) throw bad('A rotation step refers to a shift that does not exist or is inactive');
        if (t.type === 'Rotating' || (selfId && String(t._id) === String(selfId))) throw bad('A rotating shift can only be made of non-rotating shifts'); }
      steps.push({ shift: s.shift || null, days: s.days });
    }
    if (!steps.some((s) => s.shift)) throw bad('A rotation must contain at least one working shift');
    return { ...base, intervals: [], rotation: steps, scheduledMinutes: 0, crossesMidnight: false };
  }
  let iv; try { iv = T.normaliseIntervals(b.intervals); } catch (e) { throw bad(e.message); }
  if (b.type === 'Split' && iv.length < 2) throw bad('A split shift needs at least two working intervals');
  if (['Morning', 'Evening', 'Night'].includes(b.type) && iv.length !== 1) throw bad(`A ${b.type} shift has one working interval (use Split or Custom for several)`);
  return { ...base, intervals: iv, rotation: [], scheduledMinutes: T.scheduledMinutes(iv), crossesMidnight: T.crossesMidnight(iv) };
}
async function listTemplates(_req, q) {
  const f = {}; if (q.active !== 'all') f.active = q.active === 'false' ? false : true; if (q.type) f.type = q.type; if (q.department) f.department = q.department;
  return (await ShiftTemplate.find(f).populate('rotation.shift', 'name type').sort({ type: 1, name: 1 }).lean()).map((t) => ({ ...t, intervals: T.toClientIntervals(t.intervals), history: undefined }));
}
async function createTemplate(req, b) {
  const t = await ShiftTemplate.create({ ...(await buildTemplate(b)), createdBy: req.user._id, history: [C.entry(req, 'created')] });
  await audit(req, { action: 'create', module: 'Staff', entity: 'ShiftTemplate', entityId: t._id, entityLabel: `${t.type} - ${t.name}`, newValue: present(t) }); return present(t);
}
async function updateTemplate(req, id, b) {
  const t = await ShiftTemplate.findById(C.needId(id, 'Shift')); if (!t) throw notFound('Shift not found');
  if (b.type && b.type !== t.type) throw bad('The type of an existing shift cannot be changed - create a new shift instead');
  const before = present(t); const next = await buildTemplate({ ...before, ...b, type: t.type, intervals: b.intervals || T.toClientIntervals(t.intervals), rotation: b.rotation || t.rotation }, t._id);
  Object.assign(t, next); t.history.push(C.entry(req, 'updated', { changes: C.diff(before, present(t), ['name', 'intervals', 'rotation', 'department', 'notes']) })); await t.save();
  const affected = await ShiftAssignment.countDocuments({ shift: t._id, status: 'Active' });
  await audit(req, { action: 'update', module: 'Staff', entity: 'ShiftTemplate', entityId: t._id, entityLabel: `${t.type} - ${t.name}`, oldValue: before, newValue: present(t), note: affected ? `${affected} active assignment(s) use this shift` : undefined });
  return { ...present(t), affectedAssignments: affected };
}
async function setTemplateActive(req, id, active) {
  const t = await ShiftTemplate.findById(C.needId(id, 'Shift')); if (!t) throw notFound('Shift not found');
  if (!active && (await ShiftAssignment.exists({ shift: t._id, status: 'Active', $or: [{ toDate: { $gte: C.todayYmd() } }, { toDate: null }] }))) throw conflict('This shift still has current or future assignments. Cancel them first.');
  if (!active && (await ShiftTemplate.exists({ type: 'Rotating', active: true, 'rotation.shift': t._id }))) throw conflict('This shift is used by a rotating shift');
  t.active = active; t.history.push(C.entry(req, active ? 'activated' : 'deactivated')); await t.save();
  await audit(req, { action: 'status', module: 'Staff', entity: 'ShiftTemplate', entityId: t._id, entityLabel: t.name, newValue: { active } }); return present(t);
}

/* ---- assignments ---- */
function checkRange(from, to) {
  C.ymd(from, 'From date'); C.ymd(to, 'To date'); if (to < from) throw bad('The end date cannot be before the start date'); if (T.daysBetween(from, to) + 1 > MAX_RANGE_DAYS) throw bad(`An assignment can cover at most ${MAX_RANGE_DAYS} days; create another for the following period`);
}
async function targets(req, b) {
  let ids = b.employeeIds || (b.employeeId ? [b.employeeId] : []); const f = { employmentStatus: 'Active', ...C.deptFilter(req) };
  if (b.department) { if (!C.seesAllDepts(req) && b.department !== req.user.department) throw bad('You can only assign shifts to your own department'); f.department = b.department; if (!ids.length) ids = null; }
  else if (!ids.length) throw bad('Choose employees or a department');
  if (ids) { ids.forEach((i) => C.needId(i, 'Employee')); f._id = { $in: ids }; }
  const emps = await Employee.find(f); if (!emps.length) throw bad('No active employees matched'); if (ids && emps.length !== new Set(ids.map(String)).size) throw bad('Some employees were not found, are not active or are outside your department');
  return emps;
}
async function assign(req, b) {
  const shift = await ShiftTemplate.findById(C.needId(b.shiftId, 'Shift')).populate('rotation.shift'); if (!shift || !shift.active) throw bad('That shift does not exist or is inactive');
  checkRange(b.fromDate, b.toDate); const emps = await targets(req, b);
  if (shift.type === 'Rotating' && b.anchorDate) C.ymd(b.anchorDate, 'Rotation start date');
  const cand = { shift: shift.toObject(), fromDate: b.fromDate, toDate: b.toDate, anchorDate: shift.type === 'Rotating' ? (b.anchorDate || b.fromDate) : undefined };
  const clash = []; for (const e of emps) { const c = await R.clashes(e._id, cand); if (c.length) clash.push({ employee: e.fullName, employeeId: e._id, clashes: c.slice(0, 5) }); }
  if (clash.length) throw conflict(`${clash.length} employee(s) already have overlapping shifts in this period. Nothing was assigned.`, clash);
  const created = []; for (const e of emps) {
    const a = await ShiftAssignment.create({ employee: e._id, shift: shift._id, fromDate: b.fromDate, toDate: b.toDate, anchorDate: cand.anchorDate, note: b.note, createdBy: req.user._id, history: [C.entry(req, 'assigned')] });
    created.push(a); await notifyAssigned(req, e, shift, a, 'Shift assigned');
  }
  await audit(req, { action: 'create', module: 'Staff', entity: 'ShiftAssignment', entityId: created[0]._id, entityLabel: `${shift.name} -> ${emps.length} employee(s) ${b.fromDate}..${b.toDate}`, newValue: { shift: shift.name, employees: emps.map((e) => e.employeeCode), fromDate: b.fromDate, toDate: b.toDate } });
  const warnings = await R.conflictsFor(emps, b.fromDate, b.toDate);                // weekly-off / leave clashes: shown, not blocking
  return { created: created.length, assignments: created.map((a) => a._id), warnings };
}
async function notifyAssigned(req, emp, shift, a, title) {
  if (!emp.user || String(emp.user) === String(req.user._id)) return;
  await notify({ type: 'staff_shift', title: `${title}: ${shift.name}`, message: `${a.fromDate} to ${a.toDate}`, link: '/staff/my', user: emp.user, dedupeKey: `shift:${a._id}:${a.history.length}:${title}` });
}
async function loadAssignment(req, id) {
  const a = await ShiftAssignment.findById(C.needId(id, 'Assignment')); if (!a) throw notFound('Assignment not found');
  const emp = await C.loadEmployee(req, a.employee, { perm: 'staff.shift.manage' }); return { a, emp };
}
async function updateAssignment(req, id, b) {
  const { a, emp } = await loadAssignment(req, id); if (a.status !== 'Active') throw bad('A cancelled assignment cannot be changed');
  const before = a.toObject(); const shiftId = b.shiftId || a.shift; const shift = await ShiftTemplate.findById(shiftId).populate('rotation.shift'); if (!shift || !shift.active) throw bad('That shift does not exist or is inactive');
  const fromDate = b.fromDate || a.fromDate; const toDate = b.toDate || a.toDate; checkRange(fromDate, toDate);
  const cand = { shift: shift.toObject(), fromDate, toDate, anchorDate: shift.type === 'Rotating' ? (b.anchorDate || a.anchorDate || fromDate) : undefined };
  const c = await R.clashes(emp._id, cand, a._id); if (c.length) throw conflict('That change overlaps another shift of this employee', c.slice(0, 5));
  Object.assign(a, { shift: shift._id, fromDate, toDate, anchorDate: cand.anchorDate, ...(b.note !== undefined ? { note: b.note } : {}) });
  a.history.push(C.entry(req, 'changed', { changes: C.diff(before, a.toObject(), ['shift', 'fromDate', 'toDate', 'anchorDate', 'note']) })); await a.save();
  await notifyAssigned(req, emp, shift, a, 'Shift changed');
  await audit(req, { action: 'update', module: 'Staff', entity: 'ShiftAssignment', entityId: a._id, entityLabel: `${emp.employeeCode} ${shift.name}`, oldValue: C.pick(before, ['shift', 'fromDate', 'toDate']), newValue: C.pick(a.toObject(), ['shift', 'fromDate', 'toDate']) });
  return a.toObject();
}
async function cancelAssignment(req, id, reason) {
  const { a, emp } = await loadAssignment(req, id); if (!reason || reason.trim().length < 3) throw bad('A reason is required');
  const u = await ShiftAssignment.findOneAndUpdate({ _id: a._id, status: 'Active' }, { $set: { status: 'Cancelled' }, $push: { history: C.entry(req, 'cancelled', { note: reason }) } }, { new: true }); if (!u) throw conflict('Already cancelled');
  const sh = await ShiftTemplate.findById(a.shift); await notifyAssigned(req, emp, sh || { name: 'Shift' }, u, 'Shift cancelled');
  await audit(req, { action: 'delete', module: 'Staff', entity: 'ShiftAssignment', entityId: a._id, entityLabel: `${emp.employeeCode} ${sh?.name}`, note: reason }); return u.toObject();
}
async function listAssignments(req, q) {
  const f = { status: q.status === 'all' ? { $in: ['Active', 'Cancelled'] } : 'Active' };
  const ids = await C.scopedEmployeeIds(req, 'staff.shift.view', { includeSelf: true }); Object.assign(f, C.empFilter(ids));
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.from) f.toDate = { $gte: q.from }; if (q.to) f.fromDate = { $lte: q.to };
  return ShiftAssignment.find(f).populate('employee', 'fullName employeeCode department').populate('shift', 'name type scheduledMinutes').sort({ fromDate: -1 }).limit(500).lean();
}

/* ---- schedules ---- */
function rangeFor(view, date) {
  C.ymd(date, 'Date');
  if (view === 'day') return [date, date];
  if (view === 'week') { const k = (T.dow(date) + 6) % 7; const mon = T.addDaysYmd(date, -k); return [mon, T.addDaysYmd(mon, 6)]; }        // hotel week: Monday - Sunday
  const first = `${date.slice(0, 7)}-01`; const next = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 1)); return [first, T.addDaysYmd(T.utcToYmd(next), -1)];
}
async function schedule(req, q) {
  const view = ['day', 'week', 'month'].includes(q.view) ? q.view : 'week'; const [from, to] = rangeFor(view, q.date || C.todayYmd());
  const f = { employmentStatus: 'Active' };
  if (q.employeeId) { const emp = await C.loadEmployee(req, q.employeeId, { perm: 'staff.shift.view', selfOk: true }); f._id = emp._id; }
  else { if (!C.has(req, 'staff.shift.view')) throw bad('Choose an employee (you can only see your own schedule)'); Object.assign(f, C.deptFilter(req)); if (q.department) { if (!C.seesAllDepts(req) && q.department !== req.user.department) return { view, from, to, rows: [] }; f.department = q.department; } }
  const emps = await Employee.find(f).sort({ department: 1, fullName: 1 }).limit(300);
  return { view, from, to, rows: await R.scheduleFor(emps, from, to) };
}
async function conflicts(req, q) {
  const from = C.ymd(q.from || C.todayYmd(), 'From'); const to = C.ymd(q.to || T.addDaysYmd(from, 30), 'To'); if (T.daysBetween(from, to) > 92) throw bad('Check at most 93 days at a time');
  const f = { employmentStatus: 'Active', ...C.deptFilter(req) }; if (q.department && (C.seesAllDepts(req) || q.department === req.user.department)) f.department = q.department;
  return { from, to, conflicts: await R.conflictsFor(await Employee.find(f), from, to) };
}
module.exports = { SHIFT_TYPES, listTemplates, createTemplate, updateTemplate, setTemplateActive, assign, updateAssignment, cancelAssignment, listAssignments, schedule, conflicts, rangeFor, present };
