/** Phase 11.2 leave. No entitlement, quota, paid/unpaid or carry-forward rule exists (PDF gives none): types are configurable labels and a decision is a permission, not an invented hierarchy.
 *  Decisions are held by staff.leave.decide (department-scoped) and recorded with approver + timestamp; they are deliberately NOT routed through the §8 ApprovalRequest list, whose approvers are fixed to GM / Owner. */
const { LeaveRequest, Employee } = require('../../models');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, forbidden, conflict, notFound } = require('../../utils/ApiError');
const T = require('../../utils/staffTime');
const C = require('./core');
const R = require('./roster');

const present = (l) => { const o = l.toObject ? l.toObject() : { ...l }; delete o.__v; return o; };
async function request(req, b) {
  let emp;
  if (b.employeeId && C.has(req, 'staff.leave.decide')) emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.leave.decide' });
  else { emp = await C.myEmployee(req); if (!emp || !C.has(req, 'staff.leave.request')) throw forbidden('You can only request leave for yourself, and your login must be linked to an employee record'); if (b.employeeId && String(b.employeeId) !== String(emp._id)) throw forbidden('You can only request leave for yourself'); }
  if (emp.employmentStatus !== 'Active') throw bad('Leave can only be requested for active employees');
  const s = await staffSettings(); if (!s.leave.types.includes(b.leaveType)) throw bad(`Leave type must be one of: ${s.leave.types.join(', ')}`);
  C.ymd(b.startDate, 'Start date'); C.ymd(b.endDate, 'End date'); if (b.endDate < b.startDate) throw bad('The end date cannot be before the start date'); const days = T.daysBetween(b.startDate, b.endDate) + 1; if (days > 366) throw bad('A leave request can cover at most 366 days');
  const key = b.clientKey ? `${req.user._id}:${b.clientKey}` : undefined; if (key) { const same = await LeaveRequest.findOne({ idempotencyKey: key }); if (same) return present(same); }
  const clash = await LeaveRequest.findOne({ employee: emp._id, status: { $in: ['Pending', 'Approved'] }, startDate: { $lte: b.endDate }, endDate: { $gte: b.startDate } });
  if (clash) throw conflict(`This overlaps an existing ${clash.status.toLowerCase()} leave request (${clash.startDate} to ${clash.endDate})`);
  let l; try { l = await LeaveRequest.create({ employee: emp._id, leaveType: b.leaveType, startDate: b.startDate, endDate: b.endDate, days, reason: b.reason, requestedBy: req.user._id, idempotencyKey: key, history: [C.entry(req, 'submitted')] }); }
  catch (e) { if (e.code === 11000 && key) return present(await LeaveRequest.findOne({ idempotencyKey: key })); throw e; }
  for (const uid of await C.approvers('staff.leave.decide', emp.department)) if (String(uid) !== String(req.user._id)) await notify({ type: 'staff_leave', title: `Leave request: ${emp.fullName}`, message: `${l.leaveType} ${l.startDate} to ${l.endDate} (${days} day${days > 1 ? 's' : ''})`, link: '/staff/leave', severity: 'warning', user: uid, dedupeKey: `leave:${l._id}:submitted:${uid}` });
  await audit(req, { action: 'create', module: 'Staff', entity: 'LeaveRequest', entityId: l._id, entityLabel: `${emp.employeeCode} ${l.leaveType} ${l.startDate}..${l.endDate}`, newValue: C.pick(present(l), ['leaveType', 'startDate', 'endDate', 'days', 'status']) });
  return present(l);
}
async function decide(req, id, approve, note) {
  const l0 = await LeaveRequest.findById(C.needId(id, 'Leave request')); if (!l0) throw notFound('Leave request not found');
  const emp = await C.loadEmployee(req, l0.employee, { perm: 'staff.leave.decide' });
  if (emp.user && String(emp.user) === String(req.user._id)) throw forbidden('You cannot decide your own leave request');
  if (!approve && (!note || note.trim().length < 3)) throw bad('A reason is required to reject a leave request');
  const l = await LeaveRequest.findOneAndUpdate({ _id: l0._id, status: 'Pending' }, { $set: { status: approve ? 'Approved' : 'Rejected', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: note }, $push: { history: C.entry(req, approve ? 'approved' : 'rejected', { note }) } }, { new: true });
  if (!l) throw conflict(`This request was already ${l0.status.toLowerCase()}`);
  if (emp.user) await notify({ type: 'staff_leave', title: `Leave ${l.status.toLowerCase()}`, message: `${l.leaveType} ${l.startDate} to ${l.endDate}${note ? ' - ' + note : ''}`, link: '/staff/my', severity: approve ? 'info' : 'warning', user: emp.user, dedupeKey: `leave:${l._id}:${l.status}` });
  await audit(req, { action: approve ? 'approve' : 'reject', module: 'Staff', entity: 'LeaveRequest', entityId: l._id, entityLabel: `${emp.employeeCode} ${l.leaveType} ${l.startDate}..${l.endDate}`, oldValue: { status: 'Pending' }, newValue: { status: l.status }, note });
  return present(l);
}
async function cancel(req, id, reason) {
  const l0 = await LeaveRequest.findById(C.needId(id, 'Leave request')); if (!l0) throw notFound('Leave request not found');
  const own = await C.myEmployee(req); const mine = own && String(own._id) === String(l0.employee);
  if (!mine) await C.loadEmployee(req, l0.employee, { perm: 'staff.leave.decide' });
  if (mine && l0.status === 'Approved' && l0.startDate <= C.todayYmd()) throw bad('Leave that has already started can only be cancelled by a manager');
  const l = await LeaveRequest.findOneAndUpdate({ _id: l0._id, status: { $in: ['Pending', 'Approved'] } }, { $set: { status: 'Cancelled' }, $push: { history: C.entry(req, 'cancelled', { note: reason }) } }, { new: true }); if (!l) throw conflict('This request can no longer be cancelled');
  await audit(req, { action: 'status', module: 'Staff', entity: 'LeaveRequest', entityId: l._id, entityLabel: `${l.leaveType} ${l.startDate}..${l.endDate}`, oldValue: { status: l0.status }, newValue: { status: 'Cancelled' }, note: reason }); return present(l);
}
async function list(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = {}; const ids = await C.scopedEmployeeIds(req, 'staff.leave.view', { includeSelf: true }); Object.assign(f, C.empFilter(ids));
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.status) f.status = q.status; if (q.from) f.endDate = { $gte: C.ymd(q.from) }; if (q.to) f.startDate = { $lte: C.ymd(q.to) };
  if (q.department) { const d = (await Employee.find({ department: q.department }).distinct('_id')).map(String); f.employee = f.employee?.$in ? { $in: f.employee.$in.filter((x) => d.includes(String(x))) } : f.employee ? (d.includes(String(f.employee)) ? f.employee : { $in: [] }) : { $in: d }; }
  const [rows, total] = await Promise.all([LeaveRequest.find(f).select('-history').populate('employee', 'fullName employeeCode department').sort({ status: 1, startDate: -1 }).skip(skip).limit(limit).lean(), LeaveRequest.countDocuments(f)]);
  return C.pageOut(rows, total, page, limit);
}
/** Leave calendar for a month: every pending / approved request plus, per department, the days on which two or more people are away. */
async function calendar(req, q) {
  const month = q.month || C.todayYmd().slice(0, 7); if (!/^\d{4}-\d{2}$/.test(month)) throw bad('Month must be YYYY-MM'); const [from, to] = require('./shifts').rangeFor('month', `${month}-01`);
  const ids = await C.scopedEmployeeIds(req, 'staff.leave.view', { includeSelf: true }); const f = { status: { $in: ['Pending', 'Approved'] }, startDate: { $lte: to }, endDate: { $gte: from }, ...C.empFilter(ids) };
  let rows = await LeaveRequest.find(f).select('-history').populate('employee', 'fullName employeeCode department').lean(); if (q.department) rows = rows.filter((r) => r.employee?.department === q.department);
  const perDay = {}; for (const r of rows) for (const d of T.eachDay(r.startDate > from ? r.startDate : from, r.endDate < to ? r.endDate : to)) { const k = `${r.employee.department}|${d}`; (perDay[k] ||= []).push(r.employee.fullName); }
  const overlapDays = Object.entries(perDay).filter(([, n]) => n.length > 1).map(([k, n]) => { const [department, date] = k.split('|'); return { department, date, people: n }; }).sort((a, b) => a.date.localeCompare(b.date));
  return { month, from, to, leaves: rows, overlapDays };
}
async function overview(req) {                                                                                        // department-wise leave overview
  const ids = await C.scopedEmployeeIds(req, 'staff.leave.view'); const today = C.todayYmd(); const f = C.empFilter(ids);
  const [pending, current, upcoming] = await Promise.all([LeaveRequest.find({ ...f, status: 'Pending' }).populate('employee', 'department').lean(), LeaveRequest.find({ ...f, status: 'Approved', startDate: { $lte: today }, endDate: { $gte: today } }).populate('employee', 'department').lean(), LeaveRequest.find({ ...f, status: 'Approved', startDate: { $gt: today, $lte: T.addDaysYmd(today, 14) } }).populate('employee', 'department').lean()]);
  const by = {}; const bump = (rows, k) => rows.forEach((r) => { const d = r.employee?.department || '—'; by[d] ||= { department: d, pending: 0, onLeaveToday: 0, upcoming: 0 }; by[d][k] += 1; });
  bump(pending, 'pending'); bump(current, 'onLeaveToday'); bump(upcoming, 'upcoming'); return Object.values(by).sort((a, b) => a.department.localeCompare(b.department));
}
module.exports = { request, decide, cancel, list, calendar, overview };
