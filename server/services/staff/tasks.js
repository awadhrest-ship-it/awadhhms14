/** Phase 11.5 Task assignment & completion proof. Separate from Phase 5 housekeeping tasks and Phase 10 maintenance repairs (those workflows are untouched; a task may only POINT at one via `link`).
 *  Only holders of staff.task.assign create / assign / review; reach beyond the manager's own department needs staff.task.assignAll or an explicit grant in Staff settings (Q37 is TBC). */
const { EmployeeTask, Employee, User, Attachment, Counter } = require('../../models');
const { TASK_OPEN } = require('../../models/staff');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { notify } = require('../notify');
const storage = require('../storage');
const files = require('./files');
const { bad, forbidden, conflict, notFound } = require('../../utils/ApiError');
const { escapeRegex } = require('../../utils/wrap');
const C = require('./core');

const WORK = 'staff.task.work';
const ACTIVE_WORK = ['Assigned', 'In Progress', 'Reopened'];
const clean = (t) => { const o = t.toObject ? t.toObject() : { ...t }; delete o.__v; return o; };
const isOverdue = (t) => TASK_OPEN.includes(t.status) && t.dueAt && new Date(t.dueAt) < new Date();
const view = (t, { photos } = {}) => ({ ...clean(t), overdue: isOverdue(t), ...(photos ? { proofPhotos: photos } : {}) });

/** Departments this caller may assign into (null = all). */
async function assignableDepartments(req) {
  if (C.has(req, 'staff.task.assignAll')) return null; const s = await staffSettings(); const extra = s.task.departmentGrants?.[req.user.role?.key] || [];
  return [...new Set([req.user.department, ...extra])];
}
const canManage = async (req, task) => { if (!C.has(req, 'staff.task.assign')) return false; const d = await assignableDepartments(req); return d === null || d.includes(task.department); };
async function assertManage(req, task) { if (!(await canManage(req, task))) throw forbidden('You cannot manage tasks for this department'); }
const isAssignee = (req, t) => String(t.assigneeUser) === String(req.user._id);
function assertAssignee(req, t) { if (!isAssignee(req, t)) throw forbidden('Only the employee this task is assigned to can do this'); }
async function canView(req, t) {
  if (isAssignee(req, t) || String(t.assignedBy) === String(req.user._id)) return true;
  if (!C.has(req, 'staff.task.view') && !C.has(req, 'staff.task.assign')) return false;
  if (C.seesAllDepts(req)) return true; const d = await assignableDepartments(req); return d === null || d.includes(t.department) || t.department === req.user.department;
}
async function load(req, id) { const t = await EmployeeTask.findById(C.needId(id, 'Task')); if (!t || !(await canView(req, t))) throw notFound('Task not found'); return t; }   // 404: another department's task is not revealed
const hist = (req, action, extra) => C.entry(req, action, extra);
async function move(t, from, set, push, extra = {}, unset) { const upd = {}; if (set && Object.keys(set).length) upd.$set = set; if (push) upd.$push = push; if (unset?.length) upd.$unset = Object.fromEntries(unset.map((k) => [k, ''])); /* undefined inside $set is silently ignored by Mongoose, so clearing a field must use $unset */ return EmployeeTask.findOneAndUpdate({ _id: t._id, status: { $in: [].concat(from) }, ...extra }, upd, { new: true }); }
const lost = (t) => conflict(`This task is "${t.status}" and cannot do that right now (it may have just changed). Reload and try again.`);

async function assertAssignee_(req, employeeId, department) {
  C.needId(employeeId, 'Employee'); const e = await Employee.findById(employeeId); if (!e || e.employmentStatus !== 'Active') throw bad('That employee is not available');
  if (e.department !== department) throw bad(`${e.fullName} belongs to ${e.department}, not ${department}. Pick an employee of the task's department.`);
  if (!e.user) throw bad(`${e.fullName} has no login, so cannot receive tasks in the app. Link or create a login on their employee record first.`);
  const u = await User.findById(e.user).populate('role'); if (!u || !u.active) throw bad(`${e.fullName}'s login is disabled`);
  if (!u.role?.permissions?.includes(WORK)) throw bad(`${e.fullName}'s role does not hold "${WORK}". Add it to the role in Settings → Roles.`);
  if (String(u._id) === String(req.user._id)) throw bad('You cannot assign a task to yourself');
  return { e, u };
}
const labels = (list) => (list || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 40).map((label) => ({ label: label.slice(0, 200) }));
const link = (t) => `/staff/tasks/${t._id}`;

async function create(req, b) {
  const depts = await assignableDepartments(req); if (depts && !depts.includes(b.department)) throw forbidden(`You can only assign tasks to: ${depts.join(', ')}. Cross-department assignment needs the "Assign tasks to other departments" permission or a grant in Staff settings.`);
  const { e } = await assertAssignee_(req, b.assigneeId, b.department); const s = await staffSettings();
  let dueAt = null; if (b.dueAt) { dueAt = new Date(b.dueAt); if (Number.isNaN(dueAt.getTime())) throw bad('Due date is not valid'); if (dueAt < new Date(Date.now() - 60000)) throw bad('The due date and time cannot be in the past'); }
  const key = b.clientKey ? `${req.user._id}:${b.clientKey}` : undefined; if (key) { const same = await EmployeeTask.findOne({ idempotencyKey: key }); if (same) return view(same); }
  let t; try {
    t = await EmployeeTask.create({ taskNumber: await Counter.next('TSK', 5), idempotencyKey: key, title: b.title, description: b.description, instructions: b.instructions, department: b.department, assignee: e._id, assigneeUser: e.user,
      assignedBy: req.user._id, assignedByName: req.user.name, priority: b.priority || 'Normal', dueAt, checklist: labels(b.checklist), requiresReview: b.requiresReview ?? s.task.reviewByDefault, proofRequired: b.proofRequired ?? s.task.requireProof, link: b.link,
      history: [hist(req, 'assigned', { note: `to ${e.fullName}` })] });
  } catch (x) { if (x.code === 11000 && key) return view(await EmployeeTask.findOne({ idempotencyKey: key })); throw x; }
  await notify({ type: 'staff_task', title: `New task: ${t.title}`, message: `${t.priority} priority${t.dueAt ? ' - due ' + t.dueAt.toISOString() : ''} - from ${req.user.name}`, link: link(t), severity: t.priority === 'Urgent' ? 'urgent' : 'info', user: t.assigneeUser, dedupeKey: `task:${t._id}:assigned:0` });
  await audit(req, { action: 'create', module: 'Staff', entity: 'EmployeeTask', entityId: t._id, entityLabel: `${t.taskNumber} ${t.title} -> ${e.employeeCode}`, newValue: C.pick(clean(t), ['title', 'department', 'priority', 'dueAt', 'status']) }); return view(t);
}
async function update(req, id, b) {
  const t = await load(req, id); await assertManage(req, t); if (!TASK_OPEN.includes(t.status)) throw bad('A finished task cannot be edited');
  const before = clean(t); const p = C.pick(b, ['title', 'description', 'instructions', 'priority', 'dueAt', 'proofRequired', 'requiresReview']); if (p.dueAt) { p.dueAt = new Date(p.dueAt); if (Number.isNaN(p.dueAt.getTime())) throw bad('Due date is not valid'); }
  if (b.checklist) { const old = new Map(t.checklist.map((c) => [c.label, c])); p.checklist = labels(b.checklist).map((c) => (old.get(c.label) ? old.get(c.label).toObject() : c)); }
  const ch = C.diff(before, { ...before, ...p }, Object.keys(p)); if (!Object.keys(ch).length) return view(t);
  const u = await move(t, TASK_OPEN, p, { history: hist(req, 'edited', { changes: ch }) }, {}, p.dueAt ? ['overdueNotifiedAt', 'dueSoonNotifiedAt'] : undefined); if (!u) throw lost(t);
  if (u.assigneeUser && String(u.assigneeUser) !== String(req.user._id)) await notify({ type: 'staff_task', title: `Task updated: ${u.title}`, message: Object.keys(ch).join(', ') + ' changed', link: link(u), user: u.assigneeUser, dedupeKey: `task:${u._id}:edited:${u.history.length}` });
  await audit(req, { action: 'update', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: C.pick(before, Object.keys(ch)), newValue: C.pick(clean(u), Object.keys(ch)) }); return view(u);
}
async function reassign(req, id, b) {
  const t = await load(req, id); await assertManage(req, t); if (!['Assigned', 'In Progress', 'Reopened', 'Submitted'].includes(t.status)) throw bad('Only an open task can be reassigned');
  const { e } = await assertAssignee_(req, b.assigneeId, t.department); if (String(e._id) === String(t.assignee)) throw bad('The task is already assigned to that employee');
  const old = t.assigneeUser; const entry = hist(req, 'reassigned', { note: b.note, changes: { from: String(t.assignee), to: String(e._id) } });
  const u = await move(t, ['Assigned', 'In Progress', 'Reopened', 'Submitted'], { assignee: e._id, assigneeUser: e.user, status: 'Assigned', progress: 0 }, { history: entry, reassignments: entry }, {}, ['startedAt']); if (!u) throw lost(t);
  const n = u.reassignments.length;
  await notify({ type: 'staff_task', title: `Task reassigned to you: ${u.title}`, message: `From ${req.user.name}`, link: link(u), user: u.assigneeUser, dedupeKey: `task:${u._id}:reassigned:${n}:new` });
  if (old && String(old) !== String(req.user._id)) await notify({ type: 'staff_task', title: `Task reassigned away from you: ${u.title}`, message: b.note || '', link: link(u), user: old, dedupeKey: `task:${u._id}:reassigned:${n}:old` });
  await audit(req, { action: 'update', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} reassigned -> ${e.employeeCode}`, oldValue: { assigneeUser: String(old) }, newValue: { assigneeUser: String(u.assigneeUser) }, note: b.note }); return view(u);
}
async function cancel(req, id, reason) {
  const t = await load(req, id); await assertManage(req, t); if (!reason || reason.trim().length < 3) throw bad('A reason is required to cancel a task');
  const u = await move(t, TASK_OPEN, { status: 'Cancelled', cancelReason: reason.trim(), cancelledAt: new Date() }, { history: hist(req, 'cancelled', { note: reason }) }); if (!u) throw lost(t);
  if (String(u.assigneeUser) !== String(req.user._id)) await notify({ type: 'staff_task', title: `Task cancelled: ${u.title}`, message: reason, link: link(u), severity: 'warning', user: u.assigneeUser, dedupeKey: `task:${u._id}:cancelled` });
  await audit(req, { action: 'status', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: { status: t.status }, newValue: { status: 'Cancelled' }, note: reason }); return view(u);
}

/* ---- employee side ---- */
async function start(req, id) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status === 'In Progress') return view(t);
  const u = await move(t, ['Assigned', 'Reopened'], { status: 'In Progress', startedAt: t.startedAt || new Date() }, { history: hist(req, 'started') }); if (!u) throw lost(t);
  await audit(req, { action: 'status', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: { status: t.status }, newValue: { status: 'In Progress' } }); return view(u);
}
async function progress(req, id, b) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status !== 'In Progress') throw bad('Start the task before updating its progress');
  const u = await move(t, 'In Progress', { progress: b.progress, ...(b.note !== undefined ? { progressNote: b.note } : {}) }, { history: hist(req, 'progress', { note: `${b.progress}%${b.note ? ' - ' + b.note : ''}` }) }); if (!u) throw lost(t); return view(u);
}
async function toggleChecklist(req, id, itemId, done) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status !== 'In Progress') throw bad('Start the task before ticking checklist items');
  const u = await EmployeeTask.findOneAndUpdate({ _id: t._id, status: 'In Progress', 'checklist._id': C.needId(itemId, 'Checklist item') }, { $set: { 'checklist.$.done': !!done, 'checklist.$.doneAt': done ? new Date() : null, 'checklist.$.doneBy': done ? req.user._id : null } }, { new: true });
  if (!u) throw notFound('Checklist item not found'); return view(u);
}
async function addPhoto(req, id) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status !== 'In Progress') throw bad('Start the task before adding photos');
  if ((t.proof?.photos || []).length >= 10) throw bad('A task can hold up to 10 proof photos');
  req.query.type = 'proof'; const att = await files.attach(req, 'EmployeeTask', t._id, t.assignee, { images: true });
  const u = await move(t, 'In Progress', {}, { 'proof.photos': att._id, history: hist(req, 'photo-added') }); if (!u) { await storage.remove(att.storageKey); await Attachment.deleteOne({ _id: att._id }); throw lost(t); } return { attachment: att._id, ...view(u) };
}
async function removePhoto(req, id, attId) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status !== 'In Progress') throw bad('Photos can only be removed while the task is in progress');
  C.needId(attId, 'Photo'); if (!(t.proof?.photos || []).some((p) => String(p) === String(attId))) throw notFound('Photo not found');
  await EmployeeTask.updateOne({ _id: t._id, status: 'In Progress' }, { $pull: { 'proof.photos': attId }, $push: { history: hist(req, 'photo-removed') } });
  const a = await Attachment.findById(attId); if (a) { await storage.remove(a.storageKey); await Attachment.deleteOne({ _id: a._id }); } return view(await EmployeeTask.findById(t._id));
}
/** Explicit completion. Proof (photo / note / checklist) is validated here; merely opening or starting a task can never complete it. */
async function submit(req, id, b) {
  const t = await load(req, id); assertAssignee(req, t); if (t.status !== 'In Progress') throw bad(t.status === 'Assigned' || t.status === 'Reopened' ? 'Start the task first' : `This task is already ${t.status.toLowerCase()}`);
  const note = (b.note || '').trim(); const photos = t.proof?.photos?.length || 0; const hasList = t.checklist.length > 0; const allDone = hasList && t.checklist.every((c) => c.done);
  if (hasList && !allDone) throw bad(`Tick every checklist item before submitting (${t.checklist.filter((c) => !c.done).length} left)`);
  if (t.proofRequired && !(note.length >= 3 || photos > 0 || allDone)) throw bad('Completion proof is required: add a note, at least one photo, or complete the checklist');
  const next = t.requiresReview ? 'Submitted' : 'Completed'; const now = new Date();
  const set = { status: next, progress: 100, 'proof.note': note || undefined, 'proof.checklist': t.checklist.map((c) => ({ label: c.label, done: c.done })), 'proof.submittedAt': now, 'proof.submittedBy': req.user._id, 'proof.submittedByName': req.user.name, ...(next === 'Completed' ? { completedAt: now, completedBy: req.user._id } : {}) };
  const u = await move(t, 'In Progress', set, { history: hist(req, 'submitted', { note }) }); if (!u) throw lost(t);
  if (u.assignedBy && String(u.assignedBy) !== String(req.user._id)) await notify({ type: 'staff_task', title: next === 'Submitted' ? `Task submitted for review: ${u.title}` : `Task completed: ${u.title}`, message: `By ${req.user.name}`, link: link(u), user: u.assignedBy, dedupeKey: `task:${u._id}:submitted:${u.history.length}` });
  await audit(req, { action: 'status', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: { status: 'In Progress' }, newValue: { status: next, proof: { note: !!note, photos, checklist: hasList } } }); return view(u);
}
async function mine(req, q) {
  const f = { assigneeUser: req.user._id }; if (q.status === 'open') f.status = { $in: TASK_OPEN }; else if (q.status === 'history') f.status = { $in: ['Completed', 'Cancelled'] }; else if (q.status) f.status = q.status;
  const rows = await EmployeeTask.find(f).select('-history -reassignments').sort(q.status === 'history' ? { updatedAt: -1 } : { dueAt: 1, createdAt: -1 }).limit(200).lean(); return rows.map((t) => ({ ...t, overdue: isOverdue(t) }));
}

/* ---- manager side ---- */
async function approve(req, id, note) {
  const t = await load(req, id); await assertManage(req, t); if (isAssignee(req, t)) throw forbidden('You cannot review your own task');
  const u = await move(t, 'Submitted', { status: 'Completed', completedAt: new Date(), completedBy: req.user._id }, { history: hist(req, 'approved', { note }) }); if (!u) throw lost(t);
  await notify({ type: 'staff_task', title: `Task approved: ${u.title}`, message: note || '', link: link(u), user: u.assigneeUser, dedupeKey: `task:${u._id}:approved:${u.history.length}` });
  await audit(req, { action: 'approve', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: { status: 'Submitted' }, newValue: { status: 'Completed' }, note }); return view(u);
}
async function reopen(req, id, reason) {
  const t = await load(req, id); await assertManage(req, t); if (isAssignee(req, t)) throw forbidden('You cannot reopen your own task'); if (!reason || reason.trim().length < 3) throw bad('A reason is required to reopen a task');
  const u = await move(t, ['Submitted', 'Completed'], { status: 'Reopened', reopenReason: reason.trim(), progress: 0 }, { history: hist(req, 'reopened', { note: reason }) }, {}, ['completedAt', 'completedBy']); if (!u) throw lost(t);
  await notify({ type: 'staff_task', title: `Task reopened: ${u.title}`, message: reason, link: link(u), severity: 'warning', user: u.assigneeUser, dedupeKey: `task:${u._id}:reopened:${u.history.length}` });
  await audit(req, { action: 'status', module: 'Staff', entity: 'EmployeeTask', entityId: u._id, entityLabel: `${u.taskNumber} ${u.title}`, oldValue: { status: t.status }, newValue: { status: 'Reopened' }, note: reason }); return view(u);
}
async function attachSupport(req, id) {
  const t = await load(req, id); await assertManage(req, t); if (!TASK_OPEN.includes(t.status)) throw bad('Files can only be attached to an open task'); req.query.type = 'support';
  const att = await files.attach(req, 'EmployeeTask', t._id, t.assignee); return files.view(att);
}
async function list(req, q) {
  const { page, limit, skip } = C.pageArgs(q); const depts = await assignableDepartments(req); const seeAll = C.seesAllDepts(req) || depts === null; const vis = seeAll ? null : [...new Set([req.user.department, ...(depts || [])])];
  const f = { $and: [{ $or: [{ assigneeUser: req.user._id }, { assignedBy: req.user._id }, ...((C.has(req, 'staff.task.view') || C.has(req, 'staff.task.assign')) ? [vis ? { department: { $in: vis } } : {}] : [])] }] };
  if (q.department) f.$and.push({ department: q.department }); if (q.status) f.$and.push({ status: q.status }); if (q.priority) f.$and.push({ priority: q.priority });
  if (q.assigneeId) f.$and.push({ assignee: C.needId(q.assigneeId, 'Employee') }); if (q.overdue === 'true') f.$and.push({ status: { $in: TASK_OPEN }, dueAt: { $lt: new Date() } });
  if (q.open === 'true') f.$and.push({ status: { $in: TASK_OPEN } }); if (q.from) f.$and.push({ dueAt: { $gte: new Date(q.from) } }); if (q.to) f.$and.push({ dueAt: { $lte: new Date(q.to) } });
  if (q.q) { const re = new RegExp(escapeRegex(String(q.q).slice(0, 60)), 'i'); f.$and.push({ $or: [{ title: re }, { taskNumber: re }, { description: re }] }); }
  const [rows, total] = await Promise.all([EmployeeTask.find(f).select('-history -reassignments -proof').populate('assignee', 'fullName employeeCode').sort({ dueAt: 1, createdAt: -1 }).skip(skip).limit(limit).lean(), EmployeeTask.countDocuments(f)]);
  return C.pageOut(rows.map((t) => ({ ...t, overdue: isOverdue(t) })), total, page, limit);
}
async function get(req, id) {
  const t = await load(req, id); const ids = [...(t.proof?.photos || [])]; const proofPhotos = ids.length ? (await Attachment.find({ _id: { $in: ids } }).lean()).map((a) => ({ _id: a._id, mimeType: a.mimeType, createdAt: a.createdAt })) : [];
  const support = (await Attachment.find({ entityType: 'EmployeeTask', entityId: t._id, kind: 'support' }).lean()).map(files.view);
  const mgr = (await canManage(req, t)) || String(t.assignedBy) === String(req.user._id); const o = view(t, { photos: proofPhotos }); if (!mgr && !isAssignee(req, t)) delete o.history; await Employee.populate(o, { path: 'assignee', select: 'fullName employeeCode' });
  return { ...o, supportFiles: support, canManage: await canManage(req, t) && !isAssignee(req, t), isAssignee: isAssignee(req, t) };
}
async function board(req) {                                                // counts for the manager overview
  const depts = await assignableDepartments(req); const seeAll = C.seesAllDepts(req) || depts === null; const m = seeAll ? {} : { department: { $in: [...new Set([req.user.department, ...(depts || [])])] } }; const now = new Date();
  const [byStatus, overdue, byDept, byEmp] = await Promise.all([EmployeeTask.aggregate([{ $match: m }, { $group: { _id: '$status', n: { $sum: 1 } } }]), EmployeeTask.countDocuments({ ...m, status: { $in: TASK_OPEN }, dueAt: { $lt: now } }),
    EmployeeTask.aggregate([{ $match: m }, { $group: { _id: { d: '$department', s: '$status' }, n: { $sum: 1 } } }]), EmployeeTask.aggregate([{ $match: m }, { $group: { _id: { e: '$assignee', s: '$status' }, n: { $sum: 1 } } }])]);
  const st = Object.fromEntries(byStatus.map((x) => [x._id, x.n])); const emps = new Map((await Employee.find({ _id: { $in: [...new Set(byEmp.map((x) => String(x._id.e)))] } }).select('fullName employeeCode').lean()).map((e) => [String(e._id), e]));
  const fold = (rows, key, label) => { const o = {}; for (const r of rows) { const k = String(r._id[key]); o[k] ||= { ...label(k), Assigned: 0, 'In Progress': 0, Submitted: 0, Completed: 0, Reopened: 0, Cancelled: 0 }; o[k][r._id.s] = r.n; } return Object.values(o); };
  return { counts: { pending: st.Assigned || 0, inProgress: st['In Progress'] || 0, submitted: st.Submitted || 0, completed: st.Completed || 0, reopened: st.Reopened || 0, cancelled: st.Cancelled || 0, overdue }, byDepartment: fold(byDept, 'd', (k) => ({ department: k })).sort((a, b) => a.department.localeCompare(b.department)), byEmployee: fold(byEmp, 'e', (k) => ({ employee: emps.get(k) || { fullName: 'Unknown' } })) };
}
/** Due-soon and overdue reminders. Each fires once per task (guarded by a timestamp AND a dedupeKey), so repeated sweeps never notify twice. */
async function sweep() {
  const s = await staffSettings(); const now = new Date(); const soon = new Date(now.getTime() + (s.task.dueSoonMinutes || 0) * 60000); let n = 0;
  if (s.task.dueSoonMinutes > 0) for (const t of await EmployeeTask.find({ status: { $in: ACTIVE_WORK }, dueAt: { $gte: now, $lte: soon }, dueSoonNotifiedAt: null })) {
    const u = await EmployeeTask.findOneAndUpdate({ _id: t._id, dueSoonNotifiedAt: null }, { $set: { dueSoonNotifiedAt: now } }); if (!u) continue;
    await notify({ type: 'staff_task', title: `Task due soon: ${t.title}`, message: `Due ${t.dueAt.toISOString()}`, link: link(t), severity: 'warning', user: t.assigneeUser, dedupeKey: `task:${t._id}:duesoon:${t.dueAt.getTime()}` }); n += 1; }
  for (const t of await EmployeeTask.find({ status: { $in: ACTIVE_WORK }, dueAt: { $lt: now }, overdueNotifiedAt: null })) {
    const u = await EmployeeTask.findOneAndUpdate({ _id: t._id, overdueNotifiedAt: null }, { $set: { overdueNotifiedAt: now } }); if (!u) continue;
    await notify({ type: 'staff_task', title: `Task overdue: ${t.title}`, message: `Was due ${t.dueAt.toISOString()}`, link: link(t), severity: 'urgent', user: t.assigneeUser, dedupeKey: `task:${t._id}:overdue:${t.dueAt.getTime()}:assignee` });
    if (t.assignedBy) await notify({ type: 'staff_task', title: `Task overdue: ${t.title}`, message: `Assigned to an employee; was due ${t.dueAt.toISOString()}`, link: link(t), severity: 'warning', user: t.assignedBy, dedupeKey: `task:${t._id}:overdue:${t.dueAt.getTime()}:manager` }); n += 1; }
  return n;
}
/** Employees a manager may assign to in a department (active, with a login that can work tasks). */
async function assignees(req, q) {
  const depts = await assignableDepartments(req); const dept = q.department || req.user.department; if (depts && !depts.includes(dept)) throw forbidden('You cannot assign tasks to that department');
  const emps = await Employee.find({ department: dept, employmentStatus: 'Active', user: { $ne: null }, _id: { $ne: (await C.myEmployee(req))?._id } }).select('fullName employeeCode designation user').sort({ fullName: 1 }).populate({ path: 'user', select: 'active role', populate: { path: 'role', select: 'permissions' } }).lean();
  return { departments: depts || undefined, assignees: emps.filter((e) => e.user?.active && e.user.role?.permissions?.includes(WORK)).map((e) => ({ _id: e._id, fullName: e.fullName, employeeCode: e.employeeCode, designation: e.designation })) };
}
module.exports = { create, update, reassign, cancel, start, progress, toggleChecklist, addPhoto, removePhoto, submit, mine, approve, reopen, attachSupport, list, get, board, sweep, assignees, assignableDepartments };
