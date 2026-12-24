/** Phase 11.4 Performance, Warnings, Training, Resignation. Practical RECORD keeping only: no rating formula, disciplinary procedure, mandatory training or notice-period rule is invented. */
const { PerformanceReview, EmployeeWarning, TrainingRecord, ResignationRecord, Employee, User } = require('../../models');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { bad, forbidden, conflict, notFound } = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/wrap');
const files = require('./files');
const C = require('./core');

const clean = (o) => { const x = o.toObject ? o.toObject() : { ...o }; delete x.__v; return x; };
const deptIds = async (department) => (await Employee.find({ department }).distinct('_id')).map(String);
async function empScope(req, perm, q, { includeSelf = true } = {}) {
  const f = {}; const ids = await C.scopedEmployeeIds(req, perm, { includeSelf }); Object.assign(f, C.empFilter(ids));
  if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f.employee = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.department) { const d = await deptIds(q.department); f.employee = f.employee?.$in ? { $in: f.employee.$in.filter((x) => d.includes(String(x))) } : f.employee ? (d.includes(String(f.employee)) ? f.employee : { $in: [] }) : { $in: d }; }
  return f;
}
const dateRange = (q, field) => (q.from || q.to ? { [field]: { ...(q.from ? { $gte: C.ymd(q.from) } : {}), ...(q.to ? { $lte: C.ymd(q.to) } : {}) } } : {});
const notifyEmp = (emp, o) => (emp.user ? notify({ link: '/staff/my', ...o, user: emp.user }) : null);

/* ================= Performance ================= */
async function checkRating(rating) {
  if (rating == null) return undefined; const s = (await staffSettings()).performance.ratingScale;
  if (!s.enabled) throw bad('No rating scale has been configured yet. Set one under Staff settings, or leave the rating empty.');
  if (typeof rating !== 'number' || rating < s.min || rating > s.max) throw bad(`Rating must be between ${s.min} and ${s.max}`); return rating;
}
const perfFields = ['reviewDate', 'periodLabel', 'periodFrom', 'periodTo', 'notes', 'strengths', 'improvements', 'goals', 'rating', 'status'];
async function perfCreate(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.performance.manage' }); C.ymd(b.reviewDate, 'Review date'); if (b.periodFrom) C.ymd(b.periodFrom); if (b.periodTo) C.ymd(b.periodTo); if (b.periodFrom && b.periodTo && b.periodTo < b.periodFrom) throw bad('Period end is before its start');
  const r = await PerformanceReview.create({ ...C.pick(b, perfFields), rating: await checkRating(b.rating), employee: emp._id, department: emp.department, reviewer: req.user._id, reviewerName: req.user.name, createdBy: req.user._id, history: [C.entry(req, 'created')] });
  await audit(req, { action: 'create', module: 'Staff', entity: 'PerformanceReview', entityId: r._id, entityLabel: `${emp.employeeCode} review ${r.reviewDate}`, newValue: C.pick(clean(r), ['reviewDate', 'periodLabel', 'status', 'rating']) }); return clean(r);
}
async function perfUpdate(req, id, b) {
  const r = await PerformanceReview.findById(C.needId(id, 'Review')); if (!r) throw notFound('Review not found'); const emp = await C.loadEmployee(req, r.employee, { perm: 'staff.performance.manage' });
  const before = clean(r); const p = C.pick(b, perfFields); if (p.rating !== undefined) p.rating = await checkRating(p.rating); if (p.reviewDate) C.ymd(p.reviewDate);
  Object.assign(r, p); const ch = C.diff(before, clean(r), perfFields); if (!Object.keys(ch).length) return clean(r); r.history.push(C.entry(req, 'updated', { changes: ch })); await r.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'PerformanceReview', entityId: r._id, entityLabel: `${emp.employeeCode} review ${r.reviewDate}`, oldValue: C.pick(before, Object.keys(ch)), newValue: C.pick(clean(r), Object.keys(ch)) }); return clean(r);
}
async function perfList(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = await empScope(req, 'staff.performance.view', q, { includeSelf: false }); Object.assign(f, dateRange(q, 'reviewDate')); if (q.status) f.status = q.status;
  if (q.q) { const re = new RegExp(escapeRegex(String(q.q).slice(0, 60)), 'i'); f.$or = [{ notes: re }, { strengths: re }, { improvements: re }, { periodLabel: re }, { reviewerName: re }]; }
  if (!C.has(req, 'staff.performance.view')) return C.pageOut([], 0, page, limit);
  const [rows, total] = await Promise.all([PerformanceReview.find(f).select('-history').populate('employee', 'fullName employeeCode department').sort({ reviewDate: -1 }).skip(skip).limit(limit).lean(), PerformanceReview.countDocuments(f)]); return C.pageOut(rows, total, page, limit);
}
async function perfOverview(req) {                       // department-wise overview
  if (!C.has(req, 'staff.performance.view')) throw forbidden(); const ids = await C.scopedEmployeeIds(req, 'staff.performance.view'); const s = (await staffSettings()).performance.ratingScale;
  const rows = await PerformanceReview.aggregate([{ $match: C.empFilter(ids) }, { $group: { _id: '$department', reviews: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ['$status', 'Completed'] }, 1, 0] } }, avgRating: { $avg: '$rating' }, lastReview: { $max: '$reviewDate' } } }, { $sort: { _id: 1 } }]);
  return { ratingScaleEnabled: s.enabled, departments: rows.map((r) => ({ department: r._id, reviews: r.reviews, completed: r.completed, avgRating: s.enabled && r.avgRating != null ? Math.round(r.avgRating * 100) / 100 : null, lastReview: r.lastReview })) };
}

/* ================= Warnings ================= */
async function warnCreate(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.warning.manage' }); const s = await staffSettings(); if (!s.warnings.categories.includes(b.category)) throw bad(`Category must be one of: ${s.warnings.categories.join(', ')}`);
  C.ymd(b.warningDate, 'Warning date'); if (b.warningDate > C.todayYmd()) throw bad('The warning date cannot be in the future');
  const w = await EmployeeWarning.create({ employee: emp._id, department: emp.department, warningDate: b.warningDate, category: b.category, description: b.description, reason: b.reason, issuedBy: req.user._id, issuedByName: req.user.name, history: [C.entry(req, 'issued')] });
  await notifyEmp(emp, { type: 'staff_warning', title: 'A warning was recorded on your file', message: `${w.category} - ${w.warningDate}`, severity: 'warning', dedupeKey: `warn:${w._id}:issued` });
  await audit(req, { action: 'create', module: 'Staff', entity: 'EmployeeWarning', entityId: w._id, entityLabel: `${emp.employeeCode} warning ${w.warningDate}`, newValue: { category: w.category, warningDate: w.warningDate } }); return clean(w);
}
async function warnUpdate(req, id, b) {
  const w = await EmployeeWarning.findById(C.needId(id, 'Warning')); if (!w) throw notFound('Warning not found'); const emp = await C.loadEmployee(req, w.employee, { perm: 'staff.warning.manage' }); if (w.status === 'Withdrawn') throw bad('A withdrawn warning cannot be edited');
  const s = await staffSettings(); if (b.category && !s.warnings.categories.includes(b.category)) throw bad('Unknown category'); const before = clean(w); Object.assign(w, C.pick(b, ['category', 'description', 'reason']));
  const ch = C.diff(before, clean(w), ['category', 'description', 'reason']); if (!Object.keys(ch).length) return clean(w); w.history.push(C.entry(req, 'edited', { changes: ch })); await w.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'EmployeeWarning', entityId: w._id, entityLabel: `${emp.employeeCode} warning ${w.warningDate}`, oldValue: C.pick(before, Object.keys(ch)), newValue: C.pick(clean(w), Object.keys(ch)) }); return clean(w);
}
async function warnWithdraw(req, id, reason) {
  const w0 = await EmployeeWarning.findById(C.needId(id, 'Warning')); if (!w0) throw notFound('Warning not found'); const emp = await C.loadEmployee(req, w0.employee, { perm: 'staff.warning.manage' }); if (!reason || reason.trim().length < 3) throw bad('A reason is required to withdraw a warning');
  const w = await EmployeeWarning.findOneAndUpdate({ _id: w0._id, status: 'Issued' }, { $set: { status: 'Withdrawn' }, $push: { history: C.entry(req, 'withdrawn', { note: reason }) } }, { new: true }); if (!w) throw conflict('Already withdrawn');
  await audit(req, { action: 'status', module: 'Staff', entity: 'EmployeeWarning', entityId: w._id, entityLabel: `${emp.employeeCode} warning ${w.warningDate}`, newValue: { status: 'Withdrawn' }, note: reason }); return clean(w);
}
/** Acknowledgement: a manager records it, or the employee acknowledges / refuses and adds a response on their own warning. */
async function warnAcknowledge(req, id, b) {
  const w0 = await EmployeeWarning.findById(C.needId(id, 'Warning')); if (!w0) throw notFound('Warning not found');
  const emp = await C.loadEmployee(req, w0.employee, { perm: 'staff.warning.manage', selfOk: true }); const own = await C.isOwn(req, emp);
  if (w0.status === 'Withdrawn') throw bad('This warning was withdrawn');
  const set = { 'acknowledgement.status': b.status, 'acknowledgement.at': new Date(), 'acknowledgement.recordedBy': req.user._id, 'acknowledgement.note': b.note }; if (b.response) { set.employeeResponse = b.response; set.employeeResponseAt = new Date(); }
  const w = await EmployeeWarning.findOneAndUpdate({ _id: w0._id, 'acknowledgement.status': 'Pending' }, { $set: set, $push: { history: C.entry(req, `acknowledgement ${b.status.toLowerCase()}`, { note: own ? 'by employee' : 'recorded by manager' }) } }, { new: true });
  if (!w) throw conflict('This warning has already been acknowledged');
  await audit(req, { action: 'update', module: 'Staff', entity: 'EmployeeWarning', entityId: w._id, entityLabel: `${emp.employeeCode} warning ${w.warningDate}`, newValue: { acknowledgement: b.status, by: own ? 'employee' : 'manager' } }); return clean(w);
}
async function warnList(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = await empScope(req, 'staff.warning.view', q); Object.assign(f, dateRange(q, 'warningDate')); if (q.status) f.status = q.status; if (q.category) f.category = q.category;
  const [rows, total] = await Promise.all([EmployeeWarning.find(f).select('-history').populate('employee', 'fullName employeeCode department').sort({ warningDate: -1 }).skip(skip).limit(limit).lean(), EmployeeWarning.countDocuments(f)]); return C.pageOut(rows, total, page, limit);
}
async function warnGet(req, id) {
  const w = await EmployeeWarning.findById(C.needId(id, 'Warning')); if (!w) throw notFound('Warning not found');
  const emp = await C.loadEmployee(req, w.employee, { perm: 'staff.warning.view', selfOk: true }); const mgr = C.has(req, 'staff.warning.view') && C.inScope(req, emp);
  const o = clean(w); if (!mgr) delete o.history; return { ...o, employee: { _id: emp._id, fullName: emp.fullName, employeeCode: emp.employeeCode }, files: await files.listFor('EmployeeWarning', w._id) };
}

/* ================= Training ================= */
async function trainParticipants(req, ids) {
  const out = []; for (const id of [...new Set(ids || [])]) { const e = await C.loadEmployee(req, id, { perm: 'staff.training.manage' }); out.push({ employee: e._id, status: 'Enrolled' }); } return out;
}
async function trainCreate(req, b) {
  C.ymd(b.trainingDate, 'Training date'); if (b.endDate && b.endDate < b.trainingDate) throw bad('The end date is before the start');
  const t = await TrainingRecord.create({ ...C.pick(b, ['title', 'description', 'category', 'trainer', 'trainingDate', 'endDate', 'notes']), participants: await trainParticipants(req, b.employeeIds), createdBy: req.user._id, history: [C.entry(req, 'created')] });
  for (const p of t.participants) { const e = await Employee.findById(p.employee).select('user'); await notifyEmp(e, { type: 'staff_training', title: `Training scheduled: ${t.title}`, message: t.trainingDate, dedupeKey: `train:${t._id}:${p.employee}:enrolled` }); }
  await audit(req, { action: 'create', module: 'Staff', entity: 'TrainingRecord', entityId: t._id, entityLabel: t.title, newValue: { title: t.title, trainingDate: t.trainingDate, participants: t.participants.length } }); return clean(t);
}
async function trainUpdate(req, id, b) {
  const t = await TrainingRecord.findById(C.needId(id, 'Training')); if (!t) throw notFound('Training not found'); if (!C.has(req, 'staff.training.manage')) throw forbidden();
  if (!C.seesAllDepts(req)) { const mine = await deptIds(req.user.department); if (t.participants.length && !t.participants.every((p) => mine.includes(String(p.employee)))) throw forbidden('This training includes employees of other departments'); }
  const before = clean(t); Object.assign(t, C.pick(b, ['title', 'description', 'category', 'trainer', 'trainingDate', 'endDate', 'notes', 'status']));
  if (b.addEmployeeIds) for (const p of await trainParticipants(req, b.addEmployeeIds)) if (!t.participants.some((x) => String(x.employee) === String(p.employee))) t.participants.push(p);
  if (b.removeEmployeeIds) t.participants = t.participants.filter((p) => !b.removeEmployeeIds.includes(String(p.employee)));
  const ch = C.diff(before, clean(t), ['title', 'description', 'category', 'trainer', 'trainingDate', 'endDate', 'notes', 'status']); t.history.push(C.entry(req, 'updated', { changes: ch })); await t.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'TrainingRecord', entityId: t._id, entityLabel: t.title, oldValue: C.pick(before, Object.keys(ch)), newValue: C.pick(clean(t), Object.keys(ch)) }); return clean(t);
}
async function trainParticipant(req, id, empId, b) {
  const t = await TrainingRecord.findById(C.needId(id, 'Training')); if (!t) throw notFound('Training not found'); const emp = await C.loadEmployee(req, empId, { perm: 'staff.training.manage' });
  const p = t.participants.find((x) => String(x.employee) === String(emp._id)); if (!p) throw notFound('That employee is not a participant'); const was = p.status;
  p.status = b.status; p.completedOn = b.status === 'Completed' ? (b.completedOn || C.todayYmd()) : undefined; if (b.notes !== undefined) p.notes = b.notes; t.history.push(C.entry(req, 'participant', { note: `${emp.fullName}: ${was} -> ${b.status}` })); await t.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'TrainingRecord', entityId: t._id, entityLabel: `${t.title} - ${emp.employeeCode}`, oldValue: { status: was }, newValue: { status: b.status } }); return clean(t);
}
async function trainList(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = {}; const ids = await C.scopedEmployeeIds(req, 'staff.training.view', { includeSelf: true });
  if (ids !== null) f['participants.employee'] = { $in: ids }; if (q.employeeId) { C.needId(q.employeeId, 'Employee'); f['participants.employee'] = ids === null || ids.includes(String(q.employeeId)) ? q.employeeId : { $in: [] }; }
  if (q.department) { const d = await deptIds(q.department); f['participants.employee'] = { $in: d }; } Object.assign(f, dateRange(q, 'trainingDate')); if (q.status) f.status = q.status; if (q.upcoming === 'true') { f.trainingDate = { $gte: C.todayYmd() }; f.status = 'Planned'; }
  const [rows, total] = await Promise.all([TrainingRecord.find(f).select('-history').populate('participants.employee', 'fullName employeeCode department').sort({ trainingDate: -1 }).skip(skip).limit(limit).lean(), TrainingRecord.countDocuments(f)]);
  const allow = ids === null ? null : new Set(ids); rows.forEach((r) => { if (allow) r.participants = r.participants.filter((p) => allow.has(String(p.employee?._id))); }); return C.pageOut(rows, total, page, limit);
}
async function trainGet(req, id) {
  const t = await TrainingRecord.findById(C.needId(id, 'Training')).populate('participants.employee', 'fullName employeeCode department'); if (!t) throw notFound('Training not found');
  const ids = await C.scopedEmployeeIds(req, 'staff.training.view', { includeSelf: true }); const o = clean(t); if (ids !== null) { const a = new Set(ids); o.participants = o.participants.filter((p) => a.has(String(p.employee?._id))); if (!o.participants.length) throw notFound('Training not found'); }
  return { ...o, files: await files.listFor('TrainingRecord', t._id) };
}

/* ================= Resignation ================= */
const OPEN_RES = ['Submitted', 'Acknowledged', 'Accepted'];
async function resCreate(req, b) {
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.resignation.manage' }); C.ymd(b.submittedOn, 'Submission date'); if (b.proposedLastWorkingDate) { C.ymd(b.proposedLastWorkingDate, 'Proposed last working date'); if (b.proposedLastWorkingDate < b.submittedOn) throw bad('The proposed last working date is before the submission date'); }
  if (emp.employmentStatus === 'Left') throw bad('This employee has already left');
  try {
    const r = await ResignationRecord.create({ employee: emp._id, submittedOn: b.submittedOn, proposedLastWorkingDate: b.proposedLastWorkingDate, reason: b.reason, recordedBy: req.user._id, history: [C.entry(req, 'recorded')] });
    await audit(req, { action: 'create', module: 'Staff', entity: 'ResignationRecord', entityId: r._id, entityLabel: `${emp.employeeCode} resignation`, newValue: C.pick(clean(r), ['submittedOn', 'proposedLastWorkingDate', 'status']), note: 'Recording a resignation does not change the employee\'s status or login' }); return clean(r);
  } catch (e) { if (e.code === 11000) throw conflict('This employee already has a resignation in progress'); throw e; }
}
async function resMove(req, id, { from, to, note, require: needNote = false, set = {}, perm = 'staff.resignation.manage' }) {
  const r0 = await ResignationRecord.findById(C.needId(id, 'Resignation')); if (!r0) throw notFound('Resignation not found'); const emp = await C.loadEmployee(req, r0.employee, { perm });
  if (needNote && (!note || note.trim().length < 3)) throw bad('A note / reason is required');
  const r = await ResignationRecord.findOneAndUpdate({ _id: r0._id, status: { $in: from } }, { $set: { status: to, ...set }, $push: { history: C.entry(req, to.toLowerCase(), { note }), decisions: C.entry(req, to, { note }) } }, { new: true });
  if (!r) throw conflict(`This resignation is "${r0.status}" and cannot move to "${to}"`);
  await audit(req, { action: 'status', module: 'Staff', entity: 'ResignationRecord', entityId: r._id, entityLabel: `${emp.employeeCode} resignation`, oldValue: { status: r0.status }, newValue: { status: to }, note }); return { r, emp };
}
const resAck = async (req, id, b) => clean((await resMove(req, id, { from: ['Submitted'], to: 'Acknowledged', note: b.note })).r);
const resAccept = async (req, id, b) => clean((await resMove(req, id, { from: ['Submitted', 'Acknowledged'], to: 'Accepted', note: b.note })).r);
const resDecline = async (req, id, b) => clean((await resMove(req, id, { from: ['Submitted', 'Acknowledged'], to: 'Declined', note: b.note, require: true })).r);
const resWithdraw = async (req, id, b) => clean((await resMove(req, id, { from: OPEN_RES, to: 'Withdrawn', note: b.note })).r);
/** The ONLY step that marks the person as having left. Needs its own permission; the login stays active unless deactivateLogin is requested by someone who also holds users.delete. */
async function resRelieve(req, id, b) {
  const r0 = await ResignationRecord.findById(C.needId(id, 'Resignation')); if (!r0) throw notFound('Resignation not found'); C.ymd(b.actualRelievingDate, 'Relieving date'); if (b.actualRelievingDate < r0.submittedOn) throw bad('The relieving date is before the resignation was submitted');
  if (b.deactivateLogin && !C.has(req, 'users.delete')) throw forbidden('Deactivating the login needs the "Deactivate users" permission');
  const { r, emp } = await resMove(req, id, { from: ['Accepted'], to: 'Relieved', note: b.note, set: { actualRelievingDate: b.actualRelievingDate }, perm: 'staff.resignation.relieve' });
  const before = { employmentStatus: emp.employmentStatus }; emp.employmentStatus = 'Left'; emp.leftOn = new Date(`${b.actualRelievingDate}T00:00:00.000Z`); emp.exitNote = b.note; emp.history.push(C.entry(req, 'relieved', { note: b.note, changes: { employmentStatus: { from: before.employmentStatus, to: 'Left' } } })); await emp.save();
  let loginDeactivated = false;
  if (b.deactivateLogin && emp.user) { const u = await User.findById(emp.user); if (u && String(u._id) === String(req.user._id)) throw bad('You cannot deactivate your own account'); if (u?.active) { const ub = u.toObject(); u.active = false; await u.save(); loginDeactivated = true; await audit(req, { action: 'delete', module: 'Users', entity: 'User', entityId: u._id, entityLabel: u.email, oldValue: ub, newValue: { active: false }, note: 'Employee relieved' }); } }
  await audit(req, { action: 'status', module: 'Staff', entity: 'Employee', entityId: emp._id, entityLabel: `${emp.employeeCode} ${emp.fullName}`, oldValue: before, newValue: { employmentStatus: 'Left', loginDeactivated }, note: `Relieved ${b.actualRelievingDate}` });
  return { ...clean(r), loginDeactivated };
}
async function resList(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const f = await empScope(req, 'staff.resignation.view', q); Object.assign(f, dateRange(q, 'submittedOn')); if (q.status) f.status = q.status;
  const [rows, total] = await Promise.all([ResignationRecord.find(f).select('-history -decisions').populate('employee', 'fullName employeeCode department employmentStatus').sort({ submittedOn: -1 }).skip(skip).limit(limit).lean(), ResignationRecord.countDocuments(f)]); return C.pageOut(rows, total, page, limit);
}
async function resGet(req, id) {
  const r = await ResignationRecord.findById(C.needId(id, 'Resignation')); if (!r) throw notFound('Resignation not found'); const emp = await C.loadEmployee(req, r.employee, { perm: 'staff.resignation.view', selfOk: true });
  const mgr = C.has(req, 'staff.resignation.view') && C.inScope(req, emp); const o = clean(r); if (!mgr) { delete o.history; delete o.decisions; } return { ...o, employee: { _id: emp._id, fullName: emp.fullName, employeeCode: emp.employeeCode, department: emp.department }, files: await files.listFor('ResignationRecord', r._id) };
}
module.exports = { perfCreate, perfUpdate, perfList, perfOverview, warnCreate, warnUpdate, warnWithdraw, warnAcknowledge, warnList, warnGet, trainCreate, trainUpdate, trainParticipant, trainList, trainGet,
  resCreate, resAck, resAccept, resDecline, resWithdraw, resRelieve, resList, resGet, OPEN_RES };
