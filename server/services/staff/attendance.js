/** Phase 11.2 attendance. One record per employee per hotel date (unique index). An overnight shift belongs to the date it STARTS on. Every create / correction keeps who, when and before/after. */
const { Attendance, Employee, OvertimeRecord } = require('../../models');
const { ATTENDANCE_STATUSES } = require('../../models/staff');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, conflict, notFound } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');
const R = require('./roster');

const TIMED = ['Present', 'Half Day'];
const asDate = (v, label) => { if (v == null || v === '') return null; const d = new Date(v); if (Number.isNaN(d.getTime())) throw bad(`${label} is not a valid date and time`); return d; };
const dayKey = (d) => T.hotelYmd(d);

/** Combine a hotel date with "HH:MM" (+ optional next-day flag) into an instant, so the UI can send plain times. */
function atTime(date, hm, nextDay = false, label = 'Time') { const m = T.parseHm(hm); if (m == null) throw bad(`${label} must be HH:MM`); return T.instant(date, m + (nextDay ? 1440 : 0)); }

function normaliseSessions(b, date) {
  let s = b.sessions;
  if (!s) { const i = b.checkIn ?? (b.checkInTime ? atTime(date, b.checkInTime, false, 'Check-in') : null); const o = b.checkOut ?? (b.checkOutTime ? atTime(date, b.checkOutTime, !!b.checkOutNextDay, 'Check-out') : null); s = (i || o) ? [{ in: i, out: o }] : []; }
  const out = s.map((x, n) => ({ in: asDate(x.in, `Session ${n + 1} check-in`), out: asDate(x.out, `Session ${n + 1} check-out`) }));
  for (const [n, x] of out.entries()) {
    if (x.in && x.out) { if (x.out <= x.in) throw bad(`Session ${n + 1}: check-out must be after check-in${'' } (use the next-day option for shifts that end after midnight)`); if ((x.out - x.in) > 24 * 3600000) throw bad(`Session ${n + 1}: a single session cannot be longer than 24 hours`); }
    if (x.in && Math.abs(T.daysBetween(date, dayKey(x.in))) > 1) throw bad(`Session ${n + 1}: check-in is not near ${date}`);
  }
  out.sort((a, b) => (a.in || a.out) - (b.in || b.out));
  for (let i = 1; i < out.length; i += 1) if (out[i - 1].out && out[i].in && out[i].in < out[i - 1].out) throw bad('Sessions overlap');
  return out;
}
/** Everything derived from the sessions + the scheduled shift. */
async function derive(empId, date, status, sessions, settings) {
  const sch = await R.scheduledFor(empId, date); const timed = TIMED.includes(status);
  const first = sessions.find((s) => s.in)?.in || null; const lastOut = [...sessions].reverse().find((s) => s.out)?.out || null;
  const le = timed ? T.lateEarly({ firstIn: first, lastOut: sessions.every((s) => s.out) ? lastOut : null, periods: sch?.periods, lateGrace: settings.attendance.lateGraceMinutes, earlyGrace: settings.attendance.earlyGraceMinutes }) : { late: false, lateMinutes: 0, early: false, earlyMinutes: 0 };
  return {
    sessions, checkIn: first, checkOut: lastOut, workedMinutes: timed ? T.workedMinutes(sessions) : 0,
    shift: sch ? { template: sch.template, name: sch.name, shiftType: sch.type, scheduledMinutes: sch.scheduledMinutes, scheduledStart: sch.periods[0].start, scheduledEnd: sch.periods[sch.periods.length - 1].end } : undefined,
    late: le.late, lateMinutes: le.lateMinutes, earlyDeparture: le.early, earlyMinutes: le.earlyMinutes,
    missingCheckIn: timed && sessions.some((s) => !s.in && s.out) || (timed && !sessions.length), missingCheckOut: timed && sessions.some((s) => s.in && !s.out),
  };
}
const present = (a) => { const o = a.toObject ? a.toObject() : { ...a }; delete o.__v; return o; };

async function mark(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.attendance.mark' }); C.ymd(b.date, 'Date');
  if (b.date > C.todayYmd()) throw bad('Attendance cannot be marked for a future date');
  if (emp.employmentStatus !== 'Active') throw bad('Attendance can only be marked for active employees');
  if (!ATTENDANCE_STATUSES.includes(b.status)) throw bad('Unknown attendance status');
  const dup = await Attendance.findOne({ employee: emp._id, date: b.date }).select('_id status'); if (dup) throw conflict(`Attendance for ${emp.fullName} on ${b.date} already exists (${dup.status}). Use a correction to change it.`, { existingId: dup._id });
  const sessions = TIMED.includes(b.status) ? normaliseSessions(b, b.date) : []; if (!TIMED.includes(b.status) && (b.checkIn || b.checkOut || b.checkInTime || b.checkOutTime || b.sessions?.length)) throw bad(`Times cannot be recorded for status "${b.status}"`);
  const settings = await staffSettings(); const d = await derive(emp._id, b.date, b.status, sessions, settings);
  try {
    const a = await Attendance.create({ employee: emp._id, date: b.date, status: b.status, ...d, source: 'Manual', remarks: b.remarks, createdBy: req.user._id, updatedBy: req.user._id, history: [C.entry(req, 'marked', { changes: { status: b.status } })] });
    await audit(req, { action: 'create', module: 'Staff', entity: 'Attendance', entityId: a._id, entityLabel: `${emp.employeeCode} ${b.date} ${b.status}`, newValue: C.pick(present(a), ['status', 'checkIn', 'checkOut', 'workedMinutes', 'late']) });
    return present(a);
  } catch (e) { if (e.code === 11000) throw conflict('Attendance for this employee and date was just recorded by someone else'); throw e; }
}
async function correct(req, id, b) {
  const a = await Attendance.findById(C.needId(id, 'Attendance')); if (!a) throw notFound('Attendance not found');
  const emp = await C.loadEmployee(req, a.employee, { perm: 'staff.attendance.correct' });
  if (!b.reason || b.reason.trim().length < 3) throw bad('A reason is required for a correction');
  const before = present(a); const status = b.status || a.status; if (!ATTENDANCE_STATUSES.includes(status)) throw bad('Unknown attendance status');
  const wantsTimes = b.sessions || b.checkIn !== undefined || b.checkOut !== undefined || b.checkInTime || b.checkOutTime;
  if (!TIMED.includes(status) && wantsTimes) throw bad(`Times cannot be recorded for status "${status}"`);
  const existing = (a.sessions || []).map((s) => ({ in: s.in, out: s.out }));
  let sessions = [];
  if (TIMED.includes(status)) {
    if (!wantsTimes) sessions = existing;
    else if (b.sessions) sessions = normaliseSessions(b, a.date);
    else {                                                   // partial edit (e.g. only the check-out): keep whatever the correction does not mention
      if (existing.length > 1) throw bad('This day has several sessions - send the full list of sessions to correct it');
      const base = existing[0] || { in: null, out: null };
      const inV = b.checkIn !== undefined ? b.checkIn : b.checkInTime ? atTime(a.date, b.checkInTime, false, 'Check-in') : base.in;
      const outV = b.checkOut !== undefined ? b.checkOut : b.checkOutTime ? atTime(a.date, b.checkOutTime, !!b.checkOutNextDay, 'Check-out') : base.out;
      sessions = normaliseSessions({ sessions: (inV || outV) ? [{ in: inV, out: outV }] : [] }, a.date);
    }
  }
  const d = await derive(a.employee, a.date, status, sessions, await staffSettings());
  const upd = await Attendance.findOneAndUpdate({ _id: a._id, updatedAt: a.updatedAt }, { $set: { status, ...d, ...(b.remarks !== undefined ? { remarks: b.remarks } : {}), updatedBy: req.user._id }, $push: { history: C.entry(req, 'corrected', { note: b.reason.trim(), changes: C.diff(before, { status, ...d }, ['status', 'checkIn', 'checkOut', 'workedMinutes']) }) } }, { new: true });
  if (!upd) throw C.lostRace('This attendance entry');
  await refreshOvertime(req, upd);
  if (emp.user && String(emp.user) !== String(req.user._id)) await notify({ type: 'staff_attendance', title: 'Your attendance was corrected', message: `${a.date}: ${b.reason.trim()}`, link: '/staff/my', user: emp.user, dedupeKey: `att:${a._id}:${upd.history.length}` });
  await audit(req, { action: 'update', module: 'Staff', entity: 'Attendance', entityId: a._id, entityLabel: `${emp.employeeCode} ${a.date} correction`, oldValue: C.pick(before, ['status', 'checkIn', 'checkOut', 'workedMinutes']), newValue: C.pick(present(upd), ['status', 'checkIn', 'checkOut', 'workedMinutes']), note: b.reason.trim() });
  return present(upd);
}

/** Apply one clock event (manual "now" button or a matched biometric event). direction IN | OUT | undefined (= toggle). Handles overnight shifts and a missing check-in / check-out. */
async function applyPunch(emp, at, direction, { source = 'Manual', req } = {}) {
  const settings = await staffSettings(); const day = dayKey(at);
  const open = await Attendance.findOne({ employee: emp._id, date: { $in: [day, T.addDaysYmd(day, -1)] }, 'sessions.out': null, 'sessions.in': { $ne: null } }).sort({ date: -1 });
  const openSession = open && open.sessions.find((s) => s.in && !s.out && (at - s.in) < 24 * 3600000 && at > s.in);
  const dir = direction || (openSession ? 'OUT' : 'IN');
  if (dir === 'OUT' && openSession) { openSession.out = at; const d = await derive(emp._id, open.date, open.status, open.sessions.map((s) => ({ in: s.in, out: s.out })), settings);
    Object.assign(open, d, { updatedBy: req?.user?._id }); open.history.push(C.entry(req, 'check-out', { note: source })); await open.save(); await refreshOvertime(req, open); return { attendance: present(open), action: 'check-out' }; }
  if (dir === 'IN' && openSession) throw conflict('Already checked in. Check out first.');
  let a = await Attendance.findOne({ employee: emp._id, date: day });
  if (!a) { const s = dir === 'IN' ? [{ in: at, out: null }] : [{ in: null, out: at }]; const d = await derive(emp._id, day, 'Present', s, settings);
    try { a = await Attendance.create({ employee: emp._id, date: day, status: 'Present', ...d, source, createdBy: req?.user?._id, updatedBy: req?.user?._id, history: [C.entry(req, dir === 'IN' ? 'check-in' : 'check-out (no check-in)', { note: source })] }); }
    catch (e) { if (e.code === 11000) return applyPunch(emp, at, direction, { source, req }); throw e; }
    return { attendance: present(a), action: dir === 'IN' ? 'check-in' : 'check-out' }; }
  if (!TIMED.includes(a.status)) throw conflict(`This day is already recorded as "${a.status}". Correct it first.`);
  a.sessions.push(dir === 'IN' ? { in: at, out: null } : { in: null, out: at });
  const d = await derive(emp._id, day, a.status, a.sessions.map((s) => ({ in: s.in, out: s.out })), settings); Object.assign(a, d, { updatedBy: req?.user?._id });
  a.history.push(C.entry(req, dir === 'IN' ? 'check-in' : 'check-out', { note: source })); await a.save(); await refreshOvertime(req, a);
  return { attendance: present(a), action: dir === 'IN' ? 'check-in' : 'check-out' };
}
async function punch(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.attendance.mark' }); if (emp.employmentStatus !== 'Active') throw bad('Attendance can only be marked for active employees');
  const at = b.at ? asDate(b.at, 'Time') : new Date(); if (at > new Date(Date.now() + 5 * 60000)) throw bad('The time cannot be in the future');
  const r = await applyPunch(emp, at, b.direction, { source: 'Manual', req });
  await audit(req, { action: 'create', module: 'Staff', entity: 'Attendance', entityId: r.attendance._id, entityLabel: `${emp.employeeCode} ${r.action} ${r.attendance.date}`, newValue: { at } }); return r;
}

/** Overtime follows attendance: if a recorded (not yet approved) overtime row exists, re-derive it from the corrected attendance; approved ones go back for re-approval when approval is required. */
async function refreshOvertime(req, a) {
  const ot = await OvertimeRecord.findOne({ employee: a.employee, date: a.date }); if (!ot) return;
  const s = await staffSettings(); const scheduled = a.shift?.scheduledMinutes || 0; const mins = T.overtimeMinutes(a.workedMinutes, scheduled, s.overtime.thresholdMinutes);
  if (mins === ot.overtimeMinutes && a.workedMinutes === ot.actualMinutes) return;
  const was = { actualMinutes: ot.actualMinutes, overtimeMinutes: ot.overtimeMinutes, status: ot.status };
  ot.actualMinutes = a.workedMinutes; ot.scheduledMinutes = scheduled; ot.overtimeMinutes = mins;
  if (ot.status === 'Approved' && s.overtime.requireApproval) { ot.status = 'Pending Approval'; ot.decidedBy = undefined; ot.decidedAt = undefined; }
  ot.history.push(C.entry(req, 'recalculated', { note: 'Attendance changed', changes: { from: was, to: { actualMinutes: ot.actualMinutes, overtimeMinutes: mins, status: ot.status } } })); await ot.save();
}

/* ---- views ---- */
async function register(req, q) {
  const date = C.ymd(q.date || C.todayYmd(), 'Date'); const f = { employmentStatus: 'Active', ...C.deptFilter(req) };
  if (!C.has(req, 'staff.attendance.view')) throw bad('You can only view your own attendance'); if (q.department) { if (!C.seesAllDepts(req) && q.department !== req.user.department) return { date, rows: [], summary: {} }; f.department = q.department; }
  const emps = await Employee.find(f).sort({ department: 1, fullName: 1 }).limit(500); const ids = emps.map((e) => e._id);
  const [recs, sched, offs, leaves] = await Promise.all([Attendance.find({ date, employee: { $in: ids } }).lean(), R.resolve(ids, date, date), R.weeklyOffSet(ids, date, date), R.leaveMap(ids, date, date)]);
  const byEmp = new Map(recs.map((r) => [String(r.employee), r]));
  let rows = emps.map((e) => { const r = byEmp.get(String(e._id)); const sh = (sched.get(String(e._id))?.get(date) || []).map((x) => R.tplView(x.template));
    const derived = r ? null : (leaves.has(`${e._id}:${date}`) ? 'On Leave' : offs.has(`${e._id}:${date}`) ? 'Weekly Off' : null);
    return { employee: { _id: e._id, employeeCode: e.employeeCode, fullName: e.fullName, department: e.department, designation: e.designation }, shifts: sh, attendance: r ? { ...r, history: undefined } : null, status: r?.status || derived || 'Not Marked', derived: !r && !!derived }; });
  if (q.status) rows = rows.filter((r) => r.status === q.status);
  const summary = {}; for (const r of rows) summary[r.status] = (summary[r.status] || 0) + 1;
  return { date, rows, summary: { ...summary, total: rows.length, late: rows.filter((r) => r.attendance?.late).length } };
}
async function history(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = {};
  const ids = await C.scopedEmployeeIds(req, 'staff.attendance.view', { includeSelf: true }); Object.assign(f, C.empFilter(ids));
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.from || q.to) f.date = { ...(q.from ? { $gte: C.ymd(q.from) } : {}), ...(q.to ? { $lte: C.ymd(q.to) } : {}) }; if (q.status) f.status = q.status;
  if (q.department) { const dIds = (await Employee.find({ department: q.department }).distinct('_id')).map(String); f.employee = f.employee?.$in ? { $in: f.employee.$in.filter((x) => dIds.includes(String(x))) } : f.employee ? (dIds.includes(String(f.employee)) ? f.employee : { $in: [] }) : { $in: dIds }; }
  const [rows, total] = await Promise.all([Attendance.find(f).select('-history').populate('employee', 'fullName employeeCode department').sort({ date: -1 }).skip(skip).limit(limit).lean(), Attendance.countDocuments(f)]);
  return C.pageOut(rows, total, page, limit);
}
async function getOne(req, id) {
  const a = await Attendance.findById(C.needId(id, 'Attendance')); if (!a) throw notFound('Attendance not found');
  await C.loadEmployee(req, a.employee, { perm: 'staff.attendance.view', selfOk: true }); return present(a);
}
async function monthly(req, q) {
  const month = q.month || C.todayYmd().slice(0, 7); if (!/^\d{4}-\d{2}$/.test(month)) throw bad('Month must be YYYY-MM');
  const [from, to] = require('./shifts').rangeFor('month', `${month}-01`); const f = { ...C.deptFilter(req) };
  if (q.employeeId) { const e = await C.loadEmployee(req, q.employeeId, { perm: 'staff.attendance.view', selfOk: true }); f._id = e._id; delete f.department; }
  else if (!C.has(req, 'staff.attendance.view')) throw bad('You can only view your own attendance'); if (q.department && !q.employeeId) { if (!C.seesAllDepts(req) && q.department !== req.user.department) return { month, from, to, rows: [] }; f.department = q.department; }
  const emps = await Employee.find({ ...f, $or: [{ employmentStatus: 'Active' }, { leftOn: { $gte: new Date(`${from}T00:00:00Z`) } }] }).sort({ department: 1, fullName: 1 }).limit(500); const ids = emps.map((e) => e._id);
  const [recs, ots, offs, leaves] = await Promise.all([Attendance.find({ employee: { $in: ids }, date: { $gte: from, $lte: to } }).lean(), OvertimeRecord.find({ employee: { $in: ids }, date: { $gte: from, $lte: to }, status: { $ne: 'Rejected' } }).lean(), R.weeklyOffSet(ids, from, to), R.leaveMap(ids, from, to)]);
  const today = C.todayYmd(); const days = [...T.eachDay(from, to)].filter((d) => d <= today);
  const rows = emps.map((e) => { const mine = recs.filter((r) => String(r.employee) === String(e._id)); const have = new Set(mine.map((r) => r.date)); const cnt = (s) => mine.filter((r) => r.status === s).length;
    const derivedLeave = days.filter((d) => !have.has(d) && leaves.has(`${e._id}:${d}`)).length; const derivedOff = days.filter((d) => !have.has(d) && !leaves.has(`${e._id}:${d}`) && offs.has(`${e._id}:${d}`)).length;
    return { employee: { _id: e._id, employeeCode: e.employeeCode, fullName: e.fullName, department: e.department }, present: cnt('Present'), halfDay: cnt('Half Day'), absent: cnt('Absent'), onLeave: cnt('On Leave') + derivedLeave, weeklyOff: cnt('Weekly Off') + derivedOff,
      notMarked: days.filter((d) => !have.has(d) && !leaves.has(`${e._id}:${d}`) && !offs.has(`${e._id}:${d}`)).length, lateCount: mine.filter((r) => r.late).length, earlyCount: mine.filter((r) => r.earlyDeparture).length,
      workedMinutes: mine.reduce((s, r) => s + (r.workedMinutes || 0), 0), overtimeMinutes: ots.filter((o) => String(o.employee) === String(e._id)).reduce((s, o) => s + (o.overtimeMinutes || 0), 0) }; });
  return { month, from, to, rows };
}
module.exports = { mark, correct, punch, applyPunch, register, history, getOne, monthly, refreshOvertime, atTime, ATTENDANCE_STATUSES };
