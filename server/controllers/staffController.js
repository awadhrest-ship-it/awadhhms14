/** Phase 11 - Employee & Staff Management controller. Every body is validated with a STRICT zod schema (unknown fields are rejected: no mass assignment); authorization lives in routes + services. */
const { z } = require('zod');
const { DEPARTMENTS, ALL } = require('../config/permissions');
const { SHIFT_TYPES, ATTENDANCE_STATUSES, TASK_PRIORITIES } = require('../models/staff');
const { Property } = require('../models');
const { staffSettings, STAFF_DEFAULTS } = require('../services/settings');
const { audit } = require('../services/audit');
const { wrap, parse } = require('../utils/wrap');
const { bad } = require('../utils/ApiError');
const emps = require('../services/staff/employees'); const files = require('../services/staff/files'); const shifts = require('../services/staff/shifts'); const woff = require('../services/staff/weeklyoff');
const att = require('../services/staff/attendance'); const leave = require('../services/staff/leave'); const ot = require('../services/staff/overtime'); const sal = require('../services/staff/salary');
const hr = require('../services/staff/hr'); const tasks = require('../services/staff/tasks'); const bio = require('../services/staff/biometric'); const rep = require('../services/staff/reports'); const C = require('../services/staff/core');

const ok = (res, data, extra = {}, status = 200) => res.status(status).json({ success: true, data, ...extra });
const page = (res, r) => ok(res, r.data, { total: r.total, page: r.page, pages: r.pages });
const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const t = (n, min = 0) => z.string().trim().min(min).max(n);
const opt = (s) => s.optional().nullable().transform((v) => (v == null ? undefined : v));
const key = (req) => req.headers['idempotency-key'] || req.body?.clientKey;

/* ---- schemas ---- */
const empBase = z.object({
  fullName: t(120, 2), phone: opt(t(30)), email: opt(z.string().trim().email().max(120)), address: opt(z.object({ line1: t(120).optional(), line2: t(120).optional(), city: t(60).optional(), state: t(60).optional(), pincode: t(12).optional() }).strict()),
  dateOfBirth: opt(ymd), gender: opt(t(20)), department: z.enum(DEPARTMENTS), designation: opt(t(80)), role: opt(oid), dateOfJoining: opt(ymd), employmentType: opt(t(40)),
  emergencyContact: opt(z.object({ name: t(80).optional(), relation: t(40).optional(), phone: t(30).optional() }).strict()), biometricIds: z.array(t(64, 1)).max(5).optional(), notes: opt(t(2000)),
}).strict();
const empCreate = empBase.extend({ userId: oid.optional(), login: z.object({ email: z.string().trim().email(), password: z.string().min(8, 'Password must be at least 8 characters'), role: oid }).strict().optional() }).refine((b) => !(b.userId && b.login), 'Choose either an existing login or a new login, not both');
const empUpdate = empBase.partial().strict();
const empStatus = z.object({ status: z.enum(['Active', 'Inactive', 'Left']), note: opt(t(300)), leftOn: opt(ymd), deactivateLogin: z.boolean().optional() }).strict();
const tplSchema = z.object({ name: t(60, 2), type: z.enum(SHIFT_TYPES), intervals: z.array(z.object({ start: t(5, 4), end: t(5, 4) }).strict()).max(6).optional(), rotation: z.array(z.object({ shift: opt(oid), days: z.number().int().min(1).max(60) }).strict()).max(30).optional(), department: opt(z.enum(DEPARTMENTS)), notes: opt(t(300)) }).strict();
const assignSchema = z.object({ shiftId: oid, employeeId: oid.optional(), employeeIds: z.array(oid).max(200).optional(), department: z.enum(DEPARTMENTS).optional(), fromDate: ymd, toDate: ymd, anchorDate: ymd.optional(), note: opt(t(300)) }).strict();
const reason = z.object({ reason: t(300, 3) }).strict();
const times = { checkIn: opt(z.string().datetime({ offset: true })), checkOut: opt(z.string().datetime({ offset: true })), checkInTime: opt(t(5, 4)), checkOutTime: opt(t(5, 4)), checkOutNextDay: z.boolean().optional(), sessions: z.array(z.object({ in: opt(z.string().datetime({ offset: true })), out: opt(z.string().datetime({ offset: true })) }).strict()).max(6).optional() };
const markSchema = z.object({ employeeId: oid, date: ymd, status: z.enum(ATTENDANCE_STATUSES), remarks: opt(t(300)), ...times }).strict();
const correctSchema = z.object({ status: z.enum(ATTENDANCE_STATUSES).optional(), remarks: opt(t(300)), reason: t(300, 3), ...times }).strict();
const punchSchema = z.object({ employeeId: oid, direction: z.enum(['IN', 'OUT']).optional(), at: z.string().datetime({ offset: true }).optional() }).strict();
const leaveSchema = z.object({ employeeId: oid.optional(), leaveType: t(40, 2), startDate: ymd, endDate: ymd, reason: opt(t(500)), clientKey: t(100, 8).optional() }).strict();
const note = z.object({ note: opt(t(300)) }).strict(); const noteReq = z.object({ note: t(300, 3) }).strict();
const woSchema = z.object({ employeeId: oid, days: z.array(z.number().int().min(0).max(6)).max(7), effectiveFrom: ymd, note: opt(t(300)), force: z.boolean().optional() }).strict();
const otCreate = z.object({ attendanceId: oid, reason: opt(t(300)) }).strict();
const salBase = z.object({ salaryType: t(40, 2), amount: z.union([z.number(), z.string().regex(/^\d+(\.\d{1,2})?$/)]), effectiveFrom: ymd, components: z.array(z.object({ label: t(60, 1), amount: z.union([z.number(), z.string().regex(/^\d+(\.\d{1,2})?$/)]) }).strict()).max(20).optional(), notes: opt(t(500)) }).strict();
const perfSchema = z.object({ employeeId: oid, reviewDate: ymd, periodLabel: opt(t(60)), periodFrom: opt(ymd), periodTo: opt(ymd), notes: opt(t(3000)), strengths: opt(t(2000)), improvements: opt(t(2000)), goals: z.array(z.object({ text: t(300, 1), done: z.boolean().optional() }).strict()).max(20).optional(), rating: z.number().nullable().optional(), status: z.enum(['Draft', 'Completed']).optional() }).strict();
const warnSchema = z.object({ employeeId: oid, warningDate: ymd, category: t(40, 2), description: t(2000, 3), reason: opt(t(1000)) }).strict();
const trainSchema = z.object({ title: t(120, 2), description: opt(t(1000)), category: opt(t(60)), trainer: opt(t(100)), trainingDate: ymd, endDate: opt(ymd), notes: opt(t(1000)), employeeIds: z.array(oid).max(200).optional() }).strict();
const resSchema = z.object({ employeeId: oid, submittedOn: ymd, proposedLastWorkingDate: opt(ymd), reason: opt(t(1000)) }).strict();
const taskSchema = z.object({ title: t(120, 3), description: opt(t(3000)), instructions: opt(t(3000)), department: z.enum(DEPARTMENTS), assigneeId: oid, priority: z.enum(TASK_PRIORITIES).optional(), dueAt: opt(z.string().datetime({ offset: true })), checklist: z.array(t(200, 1)).max(40).optional(), requiresReview: z.boolean().optional(), proofRequired: z.boolean().optional(),
  link: z.object({ type: z.enum(['HousekeepingTask', 'MaintenanceIssue']), id: oid, label: t(120).optional() }).strict().optional(), clientKey: t(100, 8).optional() }).strict();
const deviceSchema = z.object({ name: t(80, 2), deviceCode: t(30, 2).regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, - and _ only'), provider: opt(t(100)), location: opt(t(100)), notes: opt(t(300)) }).strict();
const settingsSchema = z.object({
  leave: z.object({ types: z.array(t(40, 2)).min(1).max(20) }).strict().optional(), attendance: z.object({ lateGraceMinutes: z.number().int().min(0).max(600).nullable(), earlyGraceMinutes: z.number().int().min(0).max(600).nullable() }).strict().optional(),
  overtime: z.object({ requireApproval: z.boolean(), thresholdMinutes: z.number().int().min(0).max(600) }).strict().optional(),
  performance: z.object({ ratingScale: z.object({ enabled: z.boolean(), min: z.number().min(0).max(100), max: z.number().min(1).max(100), labels: z.array(t(40)).max(20) }).strict().refine((s) => s.max > s.min, 'Maximum must be above minimum') }).strict().optional(),
  warnings: z.object({ categories: z.array(t(40, 2)).min(1).max(30) }).strict().optional(), training: z.object({ categories: z.array(t(40, 2)).max(30) }).strict().optional(), documents: z.object({ types: z.array(t(40, 2)).min(1).max(30) }).strict().optional(), salary: z.object({ types: z.array(t(40, 2)).min(1).max(20) }).strict().optional(),
  task: z.object({ requireProof: z.boolean(), reviewByDefault: z.boolean(), dueSoonMinutes: z.number().int().min(0).max(10080), departmentGrants: z.record(z.array(z.enum(DEPARTMENTS))) }).strict().optional(),
}).strict();

/* ---- handlers ---- */
const H = {};
H.meta = wrap(async (req, res) => ok(res, { departments: DEPARTMENTS, shiftTypes: SHIFT_TYPES, attendanceStatuses: ATTENDANCE_STATUSES, taskPriorities: TASK_PRIORITIES, settings: await staffSettings(), weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], today: C.todayYmd() }));
H.dashboard = wrap(async (req, res) => ok(res, await rep.dashboard(req, req.query)));
H.me = wrap(async (req, res) => {
  const me = await C.myEmployee(req); if (!me) return ok(res, { linked: false });
  const q = { employeeId: String(me._id) }; const today = C.todayYmd(); const back = require('../utils/staffTime').addDaysYmd(today, -14);
  const [employee, schedule, attendance, leaves, weeklyOff, warnings, training] = await Promise.all([emps.get(req, me._id), shifts.schedule(req, { ...q, view: 'week', date: today }), att.history(req, { ...q, from: back, limit: 20 }), leave.list(req, { ...q, limit: 20 }), woff.list(req, q), hr.warnList(req, { ...q, limit: 20 }), hr.trainList(req, { ...q, limit: 20 })]);
  ok(res, { linked: true, employee, schedule, attendance: attendance.data, leaves: leaves.data, weeklyOff, warnings: warnings.data, training: training.data });
});
H.settingsGet = wrap(async (req, res) => ok(res, await staffSettings()));
H.settingsSave = wrap(async (req, res) => {
  const b = parse(settingsSchema, req.body); const before = await staffSettings(); const p = await Property.findOne(); const cur = p.settings?.staff || {}; const next = { ...cur }; for (const [k, v] of Object.entries(b)) next[k] = v;
  p.set('settings.staff', next); p.markModified('settings'); await p.save(); const after = await staffSettings();
  await audit(req, { action: 'update', module: 'Staff', entity: 'Property', entityId: p._id, entityLabel: 'Staff settings', oldValue: before, newValue: after }); ok(res, after);
});
/* employees */
H.empList = wrap(async (req, res) => page(res, await emps.list(req, req.query))); H.empSummary = wrap(async (req, res) => ok(res, await emps.summary(req)));
H.empGet = wrap(async (req, res) => ok(res, await emps.get(req, req.params.id))); H.empCreate = wrap(async (req, res) => ok(res, await emps.create(req, parse(empCreate, req.body)), {}, 201));
H.empUpdate = wrap(async (req, res) => ok(res, await emps.update(req, req.params.id, parse(empUpdate, req.body)))); H.empStatus = wrap(async (req, res) => ok(res, await emps.setStatus(req, req.params.id, parse(empStatus, req.body))));
H.empOperational = wrap(async (req, res) => ok(res, await emps.operational(req, req.params.id))); H.unlinkedUsers = wrap(async (req, res) => ok(res, await emps.unlinkedUsers(req)));
H.backfill = wrap(async (req, res) => { const n = await emps.backfillFromUsers(req); await audit(req, { action: 'create', module: 'Staff', entity: 'Employee', entityLabel: 'Backfill from logins', newValue: { created: n } }); ok(res, { created: n }); });
H.docList = wrap(async (req, res) => ok(res, await files.listDocuments(req, req.params.id, { archived: req.query.archived === 'true' }))); H.docUpload = wrap(async (req, res) => ok(res, await files.uploadDocument(req, req.params.id), {}, 201));
H.docArchive = wrap(async (req, res) => ok(res, await files.archiveDocument(req, req.params.id, req.params.docId, parse(reason, req.body).reason))); H.photo = wrap(async (req, res) => ok(res, await files.setPhoto(req, req.params.id), {}, 201));
/* shifts */
H.tplList = wrap(async (req, res) => ok(res, await shifts.listTemplates(req, req.query))); H.tplCreate = wrap(async (req, res) => ok(res, await shifts.createTemplate(req, parse(tplSchema, req.body)), {}, 201));
H.tplUpdate = wrap(async (req, res) => ok(res, await shifts.updateTemplate(req, req.params.id, parse(tplSchema.partial().strict(), req.body)))); H.tplActive = (a) => wrap(async (req, res) => ok(res, await shifts.setTemplateActive(req, req.params.id, a)));
H.assign = wrap(async (req, res) => ok(res, await shifts.assign(req, parse(assignSchema, req.body)), {}, 201)); H.assignList = wrap(async (req, res) => ok(res, await shifts.listAssignments(req, req.query)));
H.assignUpdate = wrap(async (req, res) => ok(res, await shifts.updateAssignment(req, req.params.id, parse(assignSchema.pick({ shiftId: true, fromDate: true, toDate: true, anchorDate: true, note: true }).partial().strict(), req.body))));
H.assignCancel = wrap(async (req, res) => ok(res, await shifts.cancelAssignment(req, req.params.id, parse(reason, req.body).reason))); H.schedule = wrap(async (req, res) => ok(res, await shifts.schedule(req, req.query))); H.conflicts = wrap(async (req, res) => ok(res, await shifts.conflicts(req, req.query)));
H.woList = wrap(async (req, res) => ok(res, await woff.list(req, req.query))); H.woSet = wrap(async (req, res) => ok(res, await woff.set(req, parse(woSchema, req.body)), {}, 201)); H.woCalendar = wrap(async (req, res) => ok(res, await woff.calendar(req, req.query)));
/* attendance */
H.attRegister = wrap(async (req, res) => ok(res, await att.register(req, req.query))); H.attHistory = wrap(async (req, res) => page(res, await att.history(req, req.query))); H.attMonthly = wrap(async (req, res) => ok(res, await att.monthly(req, req.query)));
H.attGet = wrap(async (req, res) => ok(res, await att.getOne(req, req.params.id))); H.attMark = wrap(async (req, res) => ok(res, await att.mark(req, parse(markSchema, req.body)), {}, 201));
H.attCorrect = wrap(async (req, res) => ok(res, await att.correct(req, req.params.id, parse(correctSchema, req.body)))); H.attPunch = wrap(async (req, res) => ok(res, await att.punch(req, parse(punchSchema, req.body))));
/* leave / overtime */
H.leaveList = wrap(async (req, res) => page(res, await leave.list(req, req.query))); H.leaveRequest = wrap(async (req, res) => { const b = parse(leaveSchema, req.body); if (!b.clientKey && req.headers['idempotency-key']) b.clientKey = String(req.headers['idempotency-key']); ok(res, await leave.request(req, b), {}, 201); });
H.leaveApprove = wrap(async (req, res) => ok(res, await leave.decide(req, req.params.id, true, parse(note, req.body).note))); H.leaveReject = wrap(async (req, res) => ok(res, await leave.decide(req, req.params.id, false, parse(noteReq, req.body).note)));
H.leaveCancel = wrap(async (req, res) => ok(res, await leave.cancel(req, req.params.id, parse(note, req.body).note))); H.leaveCalendar = wrap(async (req, res) => ok(res, await leave.calendar(req, req.query))); H.leaveOverview = wrap(async (req, res) => ok(res, await leave.overview(req)));
H.otList = wrap(async (req, res) => page(res, await ot.list(req, req.query))); H.otCandidates = wrap(async (req, res) => ok(res, await ot.candidates(req, req.query))); H.otCreate = wrap(async (req, res) => ok(res, await ot.create(req, parse(otCreate, req.body)), {}, 201));
H.otUpdate = wrap(async (req, res) => ok(res, await ot.update(req, req.params.id, parse(z.object({ reason: t(300, 1) }).strict(), req.body)))); H.otApprove = wrap(async (req, res) => ok(res, await ot.decide(req, req.params.id, true, parse(note, req.body).note))); H.otReject = wrap(async (req, res) => ok(res, await ot.decide(req, req.params.id, false, parse(noteReq, req.body).note)));
/* salary */
H.salEmployee = wrap(async (req, res) => ok(res, await sal.forEmployee(req, req.params.id))); H.salList = wrap(async (req, res) => ok(res, await sal.listCurrent(req, req.query)));
H.salCreate = wrap(async (req, res) => ok(res, await sal.create(req, req.params.id, parse(salBase, req.body)), {}, 201)); H.salUpdate = wrap(async (req, res) => ok(res, await sal.update(req, req.params.id, parse(salBase.partial().strict(), req.body))));
/* HR */
H.perfList = wrap(async (req, res) => page(res, await hr.perfList(req, req.query))); H.perfOverview = wrap(async (req, res) => ok(res, await hr.perfOverview(req))); H.perfCreate = wrap(async (req, res) => ok(res, await hr.perfCreate(req, parse(perfSchema, req.body)), {}, 201));
H.perfUpdate = wrap(async (req, res) => ok(res, await hr.perfUpdate(req, req.params.id, parse(perfSchema.omit({ employeeId: true }).partial().strict(), req.body))));
H.warnList = wrap(async (req, res) => page(res, await hr.warnList(req, req.query))); H.warnGet = wrap(async (req, res) => ok(res, await hr.warnGet(req, req.params.id))); H.warnCreate = wrap(async (req, res) => ok(res, await hr.warnCreate(req, parse(warnSchema, req.body)), {}, 201));
H.warnUpdate = wrap(async (req, res) => ok(res, await hr.warnUpdate(req, req.params.id, parse(warnSchema.pick({ category: true, description: true, reason: true }).partial().strict(), req.body)))); H.warnWithdraw = wrap(async (req, res) => ok(res, await hr.warnWithdraw(req, req.params.id, parse(reason, req.body).reason)));
H.warnAck = wrap(async (req, res) => ok(res, await hr.warnAcknowledge(req, req.params.id, parse(z.object({ status: z.enum(['Acknowledged', 'Refused']), note: opt(t(300)), response: opt(t(1500)) }).strict(), req.body))));
H.warnFile = wrap(async (req, res) => { const w = await require('../models').EmployeeWarning.findById(C.needId(req.params.id, 'Warning')); if (!w) throw bad('Warning not found'); await C.loadEmployee(req, w.employee, { perm: 'staff.warning.manage' }); ok(res, files.view(await files.attach(req, 'EmployeeWarning', w._id, w.employee)), {}, 201); });
H.trainList = wrap(async (req, res) => page(res, await hr.trainList(req, req.query))); H.trainGet = wrap(async (req, res) => ok(res, await hr.trainGet(req, req.params.id))); H.trainCreate = wrap(async (req, res) => ok(res, await hr.trainCreate(req, parse(trainSchema, req.body)), {}, 201));
H.trainUpdate = wrap(async (req, res) => ok(res, await hr.trainUpdate(req, req.params.id, parse(trainSchema.omit({ employeeIds: true }).partial().extend({ status: z.enum(['Planned', 'Completed', 'Cancelled']).optional(), addEmployeeIds: z.array(oid).max(200).optional(), removeEmployeeIds: z.array(oid).max(200).optional() }).strict(), req.body))));
H.trainParticipant = wrap(async (req, res) => ok(res, await hr.trainParticipant(req, req.params.id, req.params.empId, parse(z.object({ status: z.enum(['Enrolled', 'Completed', 'Not Completed']), completedOn: opt(ymd), notes: opt(t(300)) }).strict(), req.body))));
H.trainFile = wrap(async (req, res) => { const tr = await require('../models').TrainingRecord.findById(C.needId(req.params.id, 'Training')); if (!tr) throw bad('Training not found'); const eid = req.query.employeeId; const emp = await C.loadEmployee(req, eid, { perm: 'staff.training.manage' }); if (!tr.participants.some((p) => String(p.employee) === String(emp._id))) throw bad('Not a participant'); ok(res, files.view(await files.attach(req, 'TrainingRecord', tr._id, emp._id)), {}, 201); });
H.resList = wrap(async (req, res) => page(res, await hr.resList(req, req.query))); H.resGet = wrap(async (req, res) => ok(res, await hr.resGet(req, req.params.id))); H.resCreate = wrap(async (req, res) => ok(res, await hr.resCreate(req, parse(resSchema, req.body)), {}, 201));
H.resMove = (fn) => wrap(async (req, res) => ok(res, await hr[fn](req, req.params.id, parse(z.object({ note: opt(t(500)) }).strict(), req.body))));
H.resRelieve = wrap(async (req, res) => ok(res, await hr.resRelieve(req, req.params.id, parse(z.object({ actualRelievingDate: ymd, note: opt(t(500)), deactivateLogin: z.boolean().optional() }).strict(), req.body))));
H.resFile = wrap(async (req, res) => { const r = await require('../models').ResignationRecord.findById(C.needId(req.params.id, 'Resignation')); if (!r) throw bad('Resignation not found'); await C.loadEmployee(req, r.employee, { perm: 'staff.resignation.manage' }); ok(res, files.view(await files.attach(req, 'ResignationRecord', r._id, r.employee)), {}, 201); });
/* tasks */
H.taskAssignees = wrap(async (req, res) => ok(res, await tasks.assignees(req, req.query))); H.taskBoard = wrap(async (req, res) => ok(res, await tasks.board(req))); H.taskMine = wrap(async (req, res) => ok(res, await tasks.mine(req, req.query)));
H.taskList = wrap(async (req, res) => page(res, await tasks.list(req, req.query))); H.taskGet = wrap(async (req, res) => ok(res, await tasks.get(req, req.params.id))); H.taskCreate = wrap(async (req, res) => { const b = parse(taskSchema, req.body); if (!b.clientKey && req.headers['idempotency-key']) b.clientKey = String(req.headers['idempotency-key']); ok(res, await tasks.create(req, b), {}, 201); });
H.taskUpdate = wrap(async (req, res) => ok(res, await tasks.update(req, req.params.id, parse(taskSchema.pick({ title: true, description: true, instructions: true, priority: true, dueAt: true, checklist: true, requiresReview: true, proofRequired: true }).partial().strict(), req.body))));
H.taskReassign = wrap(async (req, res) => ok(res, await tasks.reassign(req, req.params.id, parse(z.object({ assigneeId: oid, note: opt(t(300)) }).strict(), req.body)))); H.taskCancel = wrap(async (req, res) => ok(res, await tasks.cancel(req, req.params.id, parse(reason, req.body).reason)));
H.taskStart = wrap(async (req, res) => ok(res, await tasks.start(req, req.params.id))); H.taskProgress = wrap(async (req, res) => ok(res, await tasks.progress(req, req.params.id, parse(z.object({ progress: z.number().int().min(0).max(99), note: opt(t(300)) }).strict(), req.body))));
H.taskChecklist = wrap(async (req, res) => ok(res, await tasks.toggleChecklist(req, req.params.id, req.params.itemId, parse(z.object({ done: z.boolean() }).strict(), req.body).done)));
H.taskPhoto = wrap(async (req, res) => ok(res, await tasks.addPhoto(req, req.params.id), {}, 201)); H.taskPhotoDel = wrap(async (req, res) => ok(res, await tasks.removePhoto(req, req.params.id, req.params.attId)));
H.taskSubmit = wrap(async (req, res) => ok(res, await tasks.submit(req, req.params.id, parse(z.object({ note: opt(t(1000)) }).strict(), req.body)))); H.taskApprove = wrap(async (req, res) => ok(res, await tasks.approve(req, req.params.id, parse(note, req.body).note)));
H.taskReopen = wrap(async (req, res) => ok(res, await tasks.reopen(req, req.params.id, parse(reason, req.body).reason))); H.taskSupport = wrap(async (req, res) => ok(res, await tasks.attachSupport(req, req.params.id), {}, 201));
/* biometric */
H.bioInfo = wrap(async (req, res) => ok(res, bio.info())); H.devList = wrap(async (req, res) => ok(res, await bio.listDevices())); H.devCreate = wrap(async (req, res) => ok(res, await bio.createDevice(req, parse(deviceSchema, req.body)), {}, 201));
H.devRotate = wrap(async (req, res) => ok(res, await bio.rotateKey(req, req.params.id))); H.devActive = (a) => wrap(async (req, res) => ok(res, await bio.setDeviceActive(req, req.params.id, a)));
H.bioIngest = wrap(async (req, res) => ok(res, await bio.ingest(req.headers['x-device-key'], req.body)));
H.bioImport = wrap(async (req, res) => ok(res, await bio.importFile(req, parse(z.object({ text: z.string().min(1).max(900_000), format: z.enum(['csv', 'json']), deviceId: oid.optional(), adapter: t(30).optional(), fileName: t(120).optional() }).strict(), req.body)), {}, 201));
H.bioEvents = wrap(async (req, res) => page(res, await bio.listEvents(req, req.query))); H.bioImports = wrap(async (req, res) => page(res, await bio.listImports(req, req.query)));
H.bioResolve = wrap(async (req, res) => ok(res, await bio.resolve(req, req.params.id, parse(z.object({ action: z.enum(['assign', 'ignore']), employeeId: oid.optional(), mapId: z.boolean().optional(), note: opt(t(300)) }).strict().refine((b) => b.action === 'ignore' || b.employeeId, 'Choose an employee'), req.body)))); H.bioReprocess = wrap(async (req, res) => ok(res, await bio.reprocess(req)));
/* reports */
H.reportTypes = wrap(async (req, res) => ok(res, rep.types(req)));
H.report = wrap(async (req, res) => {
  const r = await rep.run(req, req.params.type, req.query);
  if (req.query.format === 'csv') { const esc = (v) => { let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; /* neutralise spreadsheet formulas FIRST, then quote */ return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [r.columns.map((c) => esc(c.label)).join(','), ...r.rows.map((row) => r.columns.map((c) => esc(row[c.key])).join(','))].join('\n'); res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="staff-${r.type}.csv"` }); return res.send(csv); }
  ok(res, r);
});
module.exports = H;
