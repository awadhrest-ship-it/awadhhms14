/** Phase 11 dashboard and reports. Everything is computed from stored records (no sample figures). Scope = the caller's department unless they hold staff.employee.viewAll.
 *  Salary is NEVER included here except in the separately protected 'salary' report (staff.salary.report). */
const { Employee, Attendance, OvertimeRecord, LeaveRequest, EmployeeTask, TrainingRecord, EmployeeWarning, ResignationRecord, PerformanceReview, WeeklyOff, SalaryRecord } = require('../../models');
const { TASK_OPEN } = require('../../models/staff');
const { bad, forbidden } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');
const R = require('./roster');
const tasks = require('./tasks');

async function scopeEmps(req, q = {}) {
  const f = { ...C.deptFilter(req) }; if (q.department) { if (!C.seesAllDepts(req) && q.department !== req.user.department) return []; f.department = q.department; }
  return Employee.find(f).sort({ department: 1, fullName: 1 }).lean();
}
async function dashboard(req, q) {
  const today = q.date ? C.ymd(q.date) : C.todayYmd(); const emps = await scopeEmps(req, q); const ids = emps.map((e) => e._id); const active = emps.filter((e) => e.employmentStatus === 'Active'); const aIds = active.map((e) => e._id);
  const monthFrom = `${today.slice(0, 7)}-01`; const week = T.addDaysYmd(today, 6); const now = new Date();
  const [sched, offs, leaves, recs, ot, pendingLeave, upcomingTraining, recent, todayTasks] = await Promise.all([
    R.resolve(aIds, today, today), R.weeklyOffSet(aIds, today, week), R.leaveMap(aIds, today, today), Attendance.find({ employee: { $in: aIds }, date: today }).lean(),
    OvertimeRecord.find({ employee: { $in: ids }, date: { $gte: monthFrom, $lte: today }, status: { $ne: 'Rejected' } }).lean(), LeaveRequest.countDocuments({ employee: { $in: ids }, status: 'Pending' }),
    TrainingRecord.find({ 'participants.employee': { $in: ids }, status: 'Planned', trainingDate: { $gte: today, $lte: T.addDaysYmd(today, 30) } }).select('title trainingDate trainer participants').sort({ trainingDate: 1 }).limit(8).lean(),
    Employee.aggregate([{ $match: { _id: { $in: ids } } }, { $unwind: '$history' }, { $sort: { 'history.at': -1 } }, { $limit: 10 }, { $project: { fullName: 1, employeeCode: 1, at: '$history.at', action: '$history.action', byName: '$history.byName' } }]),
    tasks.board(req).catch(() => null)]);
  const byEmp = new Map(recs.map((r) => [String(r.employee), r])); const att = { Present: 0, 'Half Day': 0, Absent: 0, 'On Leave': 0, 'Weekly Off': 0, 'Not Marked': 0, late: 0 }; const absent = []; const onLeave = []; let scheduled = 0; const shiftCounts = {};
  for (const e of active) { const r = byEmp.get(String(e._id)); const lv = leaves.get(`${e._id}:${today}`); const off = offs.has(`${e._id}:${today}`); const sh = sched.get(String(e._id))?.get(today) || [];
    if (sh.length) { scheduled += 1; for (const x of sh) shiftCounts[x.template.name] = (shiftCounts[x.template.name] || 0) + 1; }
    const st = r ? r.status : lv ? 'On Leave' : off ? 'Weekly Off' : 'Not Marked'; att[st] += 1; if (r?.late) att.late += 1;
    const brief = { _id: e._id, fullName: e.fullName, employeeCode: e.employeeCode, department: e.department };
    if (st === 'Absent') absent.push(brief); if (st === 'On Leave') onLeave.push({ ...brief, leaveType: lv?.leaveType, until: lv?.endDate }); }
  const upcomingOff = []; for (const d of T.eachDay(T.addDaysYmd(today, 1), week)) upcomingOff.push({ date: d, count: active.filter((e) => offs.has(`${e._id}:${d}`)).length });
  const byDept = {}; for (const e of emps) { byDept[e.department] ||= { department: e.department, active: 0, inactive: 0 }; byDept[e.department][e.employmentStatus === 'Active' ? 'active' : 'inactive'] += 1; }
  return { date: today, scope: C.seesAllDepts(req) ? 'all' : req.user.department,
    employees: { total: emps.length, active: active.length, inactive: emps.filter((e) => e.employmentStatus === 'Inactive').length, left: emps.filter((e) => e.employmentStatus === 'Left').length, byDepartment: Object.values(byDept).sort((a, b) => a.department.localeCompare(b.department)) },
    shiftsToday: { scheduledEmployees: scheduled, byShift: Object.entries(shiftCounts).map(([name, count]) => ({ name, count })) }, attendanceToday: att, absentToday: absent, onLeaveToday: onLeave, upcomingWeeklyOffs: upcomingOff,
    overtime: { month: monthFrom.slice(0, 7), totalMinutes: ot.reduce((s, o) => s + o.overtimeMinutes, 0), records: ot.length, pendingApproval: ot.filter((o) => o.status === 'Pending Approval').length }, pendingLeave,
    tasks: todayTasks ? { ...todayTasks.counts } : null, upcomingTraining: upcomingTraining.map((t) => ({ ...t, participants: t.participants.length })), recentActivity: recent, generatedAt: now };
}

const col = (key, label, type) => ({ key, label, ...(type ? { type } : {}) });
const hm = (m) => (m == null ? '' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);
const REPORTS = {
  directory: { title: 'Employee directory', perm: 'staff.employee.view' },
  departments: { title: 'Department-wise employees', perm: 'staff.employee.view' },
  attendance: { title: 'Attendance', perm: 'staff.attendance.view' }, shifts: { title: 'Shift schedules', perm: 'staff.shift.view' }, leave: { title: 'Leave', perm: 'staff.leave.view' },
  weeklyoff: { title: 'Weekly offs', perm: 'staff.weeklyoff.view' }, overtime: { title: 'Overtime', perm: 'staff.overtime.view' }, tasks: { title: 'Task assignment & completion', perm: 'staff.task.view' },
  performance: { title: 'Performance', perm: 'staff.performance.view' }, training: { title: 'Training', perm: 'staff.training.view' }, warnings: { title: 'Warnings', perm: 'staff.warning.view' },
  resignations: { title: 'Resignations', perm: 'staff.resignation.view' }, salary: { title: 'Salary information', perm: 'staff.salary.report' },
};
const types = (req) => Object.entries(REPORTS).filter(([k, r]) => (k === 'salary' ? C.has(req, 'staff.salary.report') : C.has(req, 'staff.reports.view') && (C.has(req, r.perm) || true))).map(([key, r]) => ({ key, title: r.title }));
async function run(req, type, q) {
  const def = REPORTS[type]; if (!def) throw bad('Unknown report');
  if (type === 'salary') { if (!C.has(req, 'staff.salary.report')) throw forbidden('Salary reports need the "View salary reports" permission'); } else if (!C.has(req, 'staff.reports.view')) throw forbidden('You cannot view staff reports');
  const emps = await scopeEmps(req, q); const ids = emps.map((e) => e._id); const eById = new Map(emps.map((e) => [String(e._id), e])); const today = C.todayYmd(); const from = q.from ? C.ymd(q.from) : `${today.slice(0, 7)}-01`; const to = q.to ? C.ymd(q.to) : today;
  if (T.daysBetween(from, to) > 366) throw bad('Choose a range of at most one year'); const nm = (id) => eById.get(String(id)); let columns; let rows; let summary;
  switch (type) {
    case 'directory': { const list = emps.filter((e) => !q.status || e.employmentStatus === q.status);
      columns = [col('employeeCode', 'Code'), col('fullName', 'Name'), col('department', 'Department'), col('designation', 'Designation'), col('phone', 'Phone'), col('email', 'Email'), col('dateOfJoining', 'Joined', 'date'), col('employmentStatus', 'Status')];
      rows = list.map((e) => ({ ...C.pick(e, ['employeeCode', 'fullName', 'department', 'designation', 'phone', 'email', 'employmentStatus']), dateOfJoining: e.dateOfJoining ? e.dateOfJoining.toISOString().slice(0, 10) : '' })); break; }
    case 'departments': { const by = {}; for (const e of emps) { by[e.department] ||= { department: e.department, active: 0, inactive: 0, left: 0, total: 0 }; by[e.department][e.employmentStatus.toLowerCase()] += 1; by[e.department].total += 1; }
      columns = [col('department', 'Department'), col('active', 'Active'), col('inactive', 'Inactive'), col('left', 'Left'), col('total', 'Total')]; rows = Object.values(by); break; }
    case 'attendance': { const recs = await Attendance.find({ employee: { $in: ids }, date: { $gte: from, $lte: to }, ...(q.status ? { status: q.status } : {}) }).sort({ date: 1 }).lean();
      columns = [col('date', 'Date', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('status', 'Status'), col('shift', 'Shift'), col('checkIn', 'In', 'time'), col('checkOut', 'Out', 'time'), col('worked', 'Worked'), col('late', 'Late (min)'), col('early', 'Early (min)')];
      rows = recs.map((r) => ({ date: r.date, employee: nm(r.employee)?.fullName, department: nm(r.employee)?.department, status: r.status, shift: r.shift?.name || '', checkIn: r.checkIn, checkOut: r.checkOut, worked: hm(r.workedMinutes), late: r.lateMinutes || 0, early: r.earlyMinutes || 0 }));
      summary = { records: rows.length, late: recs.filter((r) => r.late).length, earlyDepartures: recs.filter((r) => r.earlyDeparture).length }; break; }
    case 'shifts': { if (T.daysBetween(from, to) > 62) throw bad('Shift schedule reports cover at most 62 days'); const sc = await R.scheduleFor(emps.filter((e) => e.employmentStatus === 'Active'), from, to); columns = [col('date', 'Date', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('shift', 'Shift'), col('timing', 'Timing'), col('scheduled', 'Scheduled')];
      rows = sc.flatMap((r) => r.days.flatMap((d) => (d.shifts.length ? d.shifts.map((s) => ({ date: d.date, employee: r.employee.fullName, department: r.employee.department, shift: `${s.name} (${s.type})`, timing: s.intervals.map((i) => `${i.start}-${i.end}${i.nextDay ? '+1' : ''}`).join(', '), scheduled: hm(s.scheduledMinutes) })) : []))).sort((a, b) => a.date.localeCompare(b.date)); break; }
    case 'leave': { const l = await LeaveRequest.find({ employee: { $in: ids }, startDate: { $lte: to }, endDate: { $gte: from }, ...(q.status ? { status: q.status } : {}) }).sort({ startDate: 1 }).lean();
      columns = [col('employee', 'Employee'), col('department', 'Department'), col('leaveType', 'Type'), col('startDate', 'From', 'date'), col('endDate', 'To', 'date'), col('days', 'Days'), col('status', 'Status'), col('decidedByName', 'Decided by')];
      rows = l.map((x) => ({ employee: nm(x.employee)?.fullName, department: nm(x.employee)?.department, leaveType: x.leaveType, startDate: x.startDate, endDate: x.endDate, days: x.days, status: x.status, decidedByName: x.decidedByName || '' })); break; }
    case 'weeklyoff': { const w = await R.weeklyOffRecords(ids, today, today); const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; columns = [col('employee', 'Employee'), col('department', 'Department'), col('days', 'Weekly-off days'), col('effectiveFrom', 'Effective from', 'date')];
      rows = w.map((x) => ({ employee: nm(x.employee)?.fullName, department: nm(x.employee)?.department, days: x.days.map((d) => names[d]).join(', '), effectiveFrom: x.effectiveFrom })); break; }
    case 'overtime': { const o = await OvertimeRecord.find({ employee: { $in: ids }, date: { $gte: from, $lte: to }, ...(q.status ? { status: q.status } : {}) }).sort({ date: 1 }).lean();
      columns = [col('date', 'Date', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('shiftName', 'Shift'), col('scheduled', 'Scheduled'), col('actual', 'Actual'), col('overtime', 'Overtime'), col('status', 'Status'), col('reason', 'Reason')];
      rows = o.map((x) => ({ date: x.date, employee: nm(x.employee)?.fullName, department: nm(x.employee)?.department, shiftName: x.shiftName, scheduled: hm(x.scheduledMinutes), actual: hm(x.actualMinutes), overtime: hm(x.overtimeMinutes), status: x.status, reason: x.reason || '' }));
      summary = { totalOvertime: hm(o.filter((x) => x.status !== 'Rejected').reduce((s, x) => s + x.overtimeMinutes, 0)) }; break; }
    case 'tasks': { const t = await EmployeeTask.find({ assignee: { $in: ids }, createdAt: { $gte: new Date(`${from}T00:00:00Z`), $lte: new Date(`${to}T23:59:59Z`) }, ...(q.status ? { status: q.status } : {}) }).sort({ createdAt: -1 }).lean();
      columns = [col('taskNumber', 'Task'), col('title', 'Title'), col('employee', 'Assigned to'), col('department', 'Department'), col('priority', 'Priority'), col('dueAt', 'Due', 'time'), col('status', 'Status'), col('completedAt', 'Completed', 'time'), col('overdue', 'Overdue')];
      rows = t.map((x) => ({ taskNumber: x.taskNumber, title: x.title, employee: nm(x.assignee)?.fullName, department: x.department, priority: x.priority, dueAt: x.dueAt, status: x.status, completedAt: x.completedAt, overdue: TASK_OPEN.includes(x.status) && x.dueAt && x.dueAt < new Date() ? 'Yes' : '' }));
      summary = { total: rows.length, completed: t.filter((x) => x.status === 'Completed').length, overdue: rows.filter((r) => r.overdue).length }; break; }
    case 'performance': { const p = await PerformanceReview.find({ employee: { $in: ids }, reviewDate: { $gte: from, $lte: to }, ...(q.status ? { status: q.status } : {}) }).sort({ reviewDate: -1 }).lean();
      columns = [col('reviewDate', 'Date', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('periodLabel', 'Period'), col('reviewerName', 'Reviewer'), col('rating', 'Rating'), col('status', 'Status')];
      rows = p.map((x) => ({ reviewDate: x.reviewDate, employee: nm(x.employee)?.fullName, department: x.department, periodLabel: x.periodLabel || '', reviewerName: x.reviewerName, rating: x.rating ?? '', status: x.status })); break; }
    case 'training': { const t = await TrainingRecord.find({ 'participants.employee': { $in: ids }, trainingDate: { $gte: from, $lte: to } }).sort({ trainingDate: 1 }).lean(); const set = new Set(ids.map(String));
      columns = [col('trainingDate', 'Date', 'date'), col('title', 'Training'), col('category', 'Category'), col('trainer', 'Trainer'), col('employee', 'Participant'), col('department', 'Department'), col('participation', 'Participation'), col('status', 'Training status')];
      rows = t.flatMap((x) => x.participants.filter((p) => set.has(String(p.employee))).map((p) => ({ trainingDate: x.trainingDate, title: x.title, category: x.category || '', trainer: x.trainer || '', employee: nm(p.employee)?.fullName, department: nm(p.employee)?.department, participation: p.status, status: x.status }))); break; }
    case 'warnings': { const w = await EmployeeWarning.find({ employee: { $in: ids }, warningDate: { $gte: from, $lte: to } }).sort({ warningDate: -1 }).lean();
      columns = [col('warningDate', 'Date', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('category', 'Category'), col('issuedByName', 'Issued by'), col('status', 'Status'), col('ack', 'Acknowledgement')];
      rows = w.map((x) => ({ warningDate: x.warningDate, employee: nm(x.employee)?.fullName, department: x.department, category: x.category, issuedByName: x.issuedByName, status: x.status, ack: x.acknowledgement?.status })); break; }
    case 'resignations': { const r = await ResignationRecord.find({ employee: { $in: ids }, submittedOn: { $gte: from, $lte: to } }).sort({ submittedOn: -1 }).lean();
      columns = [col('submittedOn', 'Submitted', 'date'), col('employee', 'Employee'), col('department', 'Department'), col('proposed', 'Proposed last day', 'date'), col('relieved', 'Relieved on', 'date'), col('status', 'Status')];
      rows = r.map((x) => ({ submittedOn: x.submittedOn, employee: nm(x.employee)?.fullName, department: nm(x.employee)?.department, proposed: x.proposedLastWorkingDate || '', relieved: x.actualRelievingDate || '', status: x.status })); break; }
    case 'salary': { const recs = await SalaryRecord.find({ employee: { $in: ids }, effectiveFrom: { $lte: today } }).sort({ effectiveFrom: -1 }).lean(); const cur = new Map(); for (const r of recs) if (!cur.has(String(r.employee))) cur.set(String(r.employee), r);
      columns = [col('employeeCode', 'Code'), col('employee', 'Employee'), col('department', 'Department'), col('salaryType', 'Type'), col('amount', 'Amount (INR)', 'money'), col('effectiveFrom', 'Effective from', 'date')];
      rows = emps.filter((e) => e.employmentStatus === 'Active').map((e) => { const s = cur.get(String(e._id)); return { employeeCode: e.employeeCode, employee: e.fullName, department: e.department, salaryType: s?.salaryType || '—', amount: s ? C.minorToRupees(s.amountMinor) : null, effectiveFrom: s?.effectiveFrom || '' }; }); break; }
    default: throw bad('Unknown report');
  }
  return { type, title: def.title, from, to, columns, rows, summary: { rows: rows.length, ...(summary || {}) } };
}
module.exports = { dashboard, run, types, REPORTS };
