/** Phase 11.2 overtime. Always derived on the server from the attendance record and the scheduled shift. NO pay rate, multiplier or salary link exists (not confirmed in the PDF). */
const { OvertimeRecord, Attendance, Employee } = require('../../models');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, conflict, notFound } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');

const present = (o) => { const x = o.toObject ? o.toObject() : { ...o }; delete x.__v; return x; };
async function create(req, b) {
  const a = await Attendance.findById(C.needId(b.attendanceId, 'Attendance')); if (!a) throw notFound('Attendance not found');
  const emp = await C.loadEmployee(req, a.employee, { perm: 'staff.overtime.record' }); const s = await staffSettings();
  if (!['Present', 'Half Day'].includes(a.status)) throw bad('Overtime can only be recorded for a day the employee worked');
  if (a.sessions?.some((x) => x.in && !x.out)) throw bad('Complete the check-out before recording overtime');
  const scheduled = a.shift?.scheduledMinutes || 0; const mins = T.overtimeMinutes(a.workedMinutes, scheduled, s.overtime.thresholdMinutes);
  if (!mins) throw bad(`No overtime on ${a.date}: worked ${a.workedMinutes} min against ${scheduled} min scheduled${s.overtime.thresholdMinutes ? ` (cut-off ${s.overtime.thresholdMinutes} min)` : ''}`);
  const status = s.overtime.requireApproval ? 'Pending Approval' : 'Recorded';
  try {
    const o = await OvertimeRecord.create({ employee: emp._id, date: a.date, attendance: a._id, shiftName: a.shift?.name || 'No scheduled shift', scheduledMinutes: scheduled, actualMinutes: a.workedMinutes, overtimeMinutes: mins, reason: b.reason, status, recordedBy: req.user._id, history: [C.entry(req, 'recorded')] });
    if (status === 'Pending Approval') await notify({ type: 'staff_overtime', title: `Overtime awaiting approval: ${emp.fullName}`, message: `${a.date} - ${mins} min`, link: '/staff/overtime', severity: 'warning', permission: 'staff.overtime.approve', dedupeKey: `ot:${o._id}:pending` });
    await audit(req, { action: 'create', module: 'Staff', entity: 'OvertimeRecord', entityId: o._id, entityLabel: `${emp.employeeCode} ${a.date} +${mins}min`, newValue: C.pick(present(o), ['date', 'scheduledMinutes', 'actualMinutes', 'overtimeMinutes', 'status']) });
    return present(o);
  } catch (e) { if (e.code === 11000) throw conflict('Overtime for this employee and date is already recorded'); throw e; }
}
async function update(req, id, b) {
  const o = await OvertimeRecord.findById(C.needId(id, 'Overtime')); if (!o) throw notFound('Overtime record not found'); const emp = await C.loadEmployee(req, o.employee, { perm: 'staff.overtime.record' });
  if (o.status === 'Approved') throw bad('An approved overtime record cannot be edited'); const before = present(o); o.reason = b.reason; o.history.push(C.entry(req, 'updated', { changes: { reason: { from: before.reason, to: b.reason } } })); await o.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'OvertimeRecord', entityId: o._id, entityLabel: `${emp.employeeCode} ${o.date}`, oldValue: { reason: before.reason }, newValue: { reason: b.reason } }); return present(o);
}
async function decide(req, id, approve, note) {
  const o0 = await OvertimeRecord.findById(C.needId(id, 'Overtime')); if (!o0) throw notFound('Overtime record not found'); const emp = await C.loadEmployee(req, o0.employee, { perm: 'staff.overtime.approve' });
  if (!approve && (!note || note.trim().length < 3)) throw bad('A reason is required to reject');
  const o = await OvertimeRecord.findOneAndUpdate({ _id: o0._id, status: { $in: ['Pending Approval', 'Recorded'] } }, { $set: { status: approve ? 'Approved' : 'Rejected', decidedBy: req.user._id, decidedAt: new Date(), decisionNote: note }, $push: { history: C.entry(req, approve ? 'approved' : 'rejected', { note }) } }, { new: true });
  if (!o) throw conflict('This overtime record has already been decided');
  if (emp.user && String(emp.user) !== String(req.user._id)) await notify({ type: 'staff_overtime', title: `Overtime ${o.status.toLowerCase()}`, message: `${o.date}${note ? ' - ' + note : ''}`, link: '/staff/my', user: emp.user, dedupeKey: `ot:${o._id}:${o.status}` });
  await audit(req, { action: approve ? 'approve' : 'reject', module: 'Staff', entity: 'OvertimeRecord', entityId: o._id, entityLabel: `${emp.employeeCode} ${o.date}`, oldValue: { status: o0.status }, newValue: { status: o.status }, note }); return present(o);
}
async function list(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = {}; const ids = await C.scopedEmployeeIds(req, 'staff.overtime.view', { includeSelf: true }); Object.assign(f, C.empFilter(ids));
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.from || q.to) f.date = { ...(q.from ? { $gte: C.ymd(q.from) } : {}), ...(q.to ? { $lte: C.ymd(q.to) } : {}) }; if (q.status) f.status = q.status;
  if (q.department) { const d = (await Employee.find({ department: q.department }).distinct('_id')).map(String); f.employee = f.employee?.$in ? { $in: f.employee.$in.filter((x) => d.includes(String(x))) } : f.employee ? (d.includes(String(f.employee)) ? f.employee : { $in: [] }) : { $in: d }; }
  const [rows, total] = await Promise.all([OvertimeRecord.find(f).select('-history').populate('employee', 'fullName employeeCode department').sort({ date: -1 }).skip(skip).limit(limit).lean(), OvertimeRecord.countDocuments(f)]);
  return C.pageOut(rows, total, page, limit);
}
/** Attendance days that worked beyond the schedule but have no overtime record yet (a worklist, computed - nothing is saved). */
async function candidates(req, q) {
  const from = C.ymd(q.from || T.addDaysYmd(C.todayYmd(), -14)); const to = C.ymd(q.to || C.todayYmd()); const s = await staffSettings();
  const ids = await C.scopedEmployeeIds(req, 'staff.overtime.record'); if (ids && !ids.length) return [];
  const recs = await Attendance.find({ ...C.empFilter(ids), date: { $gte: from, $lte: to }, status: { $in: ['Present', 'Half Day'] } }).populate('employee', 'fullName employeeCode department').lean();
  const have = new Set((await OvertimeRecord.find({ date: { $gte: from, $lte: to } }).select('employee date').lean()).map((o) => `${o.employee}:${o.date}`));
  return recs.map((a) => ({ attendanceId: a._id, employee: a.employee, date: a.date, shiftName: a.shift?.name || 'No scheduled shift', scheduledMinutes: a.shift?.scheduledMinutes || 0, actualMinutes: a.workedMinutes, overtimeMinutes: T.overtimeMinutes(a.workedMinutes, a.shift?.scheduledMinutes || 0, s.overtime.thresholdMinutes), open: a.sessions?.some((x) => x.in && !x.out) }))
    .filter((r) => r.overtimeMinutes > 0 && !r.open && !have.has(`${r.employee._id}:${r.date}`));
}
module.exports = { create, update, decide, list, candidates };
