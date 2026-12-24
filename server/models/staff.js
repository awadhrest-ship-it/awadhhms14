/** Phase 11 - Employee & Staff Management. Salary lives ONLY in SalaryRecord (never on Employee) so no ordinary query can leak it. Files are Attachment records (bytes in storage, not MongoDB). */
const { Schema, model } = require('mongoose');
const { DEPARTMENTS } = require('../config/permissions');
const ref = (m, extra = {}) => ({ type: Schema.Types.ObjectId, ref: m, ...extra });
const hist = new Schema({ at: { type: Date, default: Date.now }, by: ref('User'), byName: String, action: String, note: String, changes: Schema.Types.Mixed }, { _id: false });

const SHIFT_TYPES = ['Morning', 'Evening', 'Night', 'Split', 'Custom', 'Rotating'];                 // the six types named in PDF 11.2
const EMPLOYMENT_STATUSES = ['Active', 'Inactive', 'Left'];
const ATTENDANCE_STATUSES = ['Present', 'Absent', 'Half Day', 'On Leave', 'Weekly Off'];
const LEAVE_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'];
const TASK_STATUSES = ['Assigned', 'In Progress', 'Submitted', 'Completed', 'Reopened', 'Cancelled'];
const TASK_OPEN = ['Assigned', 'In Progress', 'Submitted', 'Reopened'];
const TASK_PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];

const Employee = model('Employee', new Schema({
  employeeCode: { type: String, unique: true, required: true },
  user: ref('User', { unique: true, sparse: true }),                       // the Phase 1 login, when the employee has one (role & department live there)
  fullName: { type: String, required: true, trim: true, index: true },
  photo: ref('Attachment'),
  phone: { type: String, trim: true }, email: { type: String, trim: true, lowercase: true },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  dateOfBirth: Date, gender: String,
  department: { type: String, enum: DEPARTMENTS, required: true, index: true },
  designation: { type: String, trim: true },
  role: ref('Role'),                                                       // intended / current Phase 1 role (the linked user's role is the source of truth when a login exists)
  dateOfJoining: Date,
  employmentType: { type: String, trim: true },                            // optional, free text (e.g. Full-time) - the hotel has not defined categories
  employmentStatus: { type: String, enum: EMPLOYMENT_STATUSES, default: 'Active', index: true },
  leftOn: Date, exitNote: String,
  emergencyContact: { name: String, relation: String, phone: String },
  biometricIds: { type: [String], default: [] },                           // identifiers this person has on attendance devices (see biometric mapping)
  notes: String,
  history: [hist],
  createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));
Employee.schema.index({ biometricIds: 1 }, { unique: true, partialFilterExpression: { 'biometricIds.0': { $exists: true } } });

const ShiftTemplate = model('ShiftTemplate', new Schema({
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: SHIFT_TYPES, required: true },
  intervals: [{ _id: false, startMin: Number, endMin: Number }],           // empty for Rotating (it is made of other shifts)
  rotation: [{ _id: false, shift: ref('ShiftTemplate'), days: Number }],   // Rotating only: cycle of steps (shift = null is an off step)
  scheduledMinutes: { type: Number, default: 0 }, crossesMidnight: { type: Boolean, default: false },
  department: { type: String, enum: DEPARTMENTS },                         // optional: a shift defined for one department
  notes: String, active: { type: Boolean, default: true },
  history: [hist], createdBy: ref('User'),
}, { timestamps: true }));
ShiftTemplate.schema.index({ name: 1 }, { unique: true });

const ShiftAssignment = model('ShiftAssignment', new Schema({
  employee: ref('Employee', { required: true, index: true }), shift: ref('ShiftTemplate', { required: true }),
  fromDate: { type: String, required: true }, toDate: { type: String },    // hotel dates YYYY-MM-DD (toDate empty = open-ended is NOT allowed: always bounded, max 366 days)
  anchorDate: String, note: String, status: { type: String, enum: ['Active', 'Cancelled'], default: 'Active', index: true },
  history: [hist], createdBy: ref('User'),
}, { timestamps: true }));
ShiftAssignment.schema.index({ employee: 1, fromDate: 1, toDate: 1 });

const WeeklyOff = model('WeeklyOff', new Schema({
  employee: ref('Employee', { required: true, index: true }), days: { type: [Number], default: [] },   // 0=Sunday..6=Saturday; any count (the hotel has not said everyone has Sunday off)
  effectiveFrom: { type: String, required: true }, effectiveTo: String, note: String, history: [hist], createdBy: ref('User'),
}, { timestamps: true }));

const Attendance = model('Attendance', new Schema({
  employee: ref('Employee', { required: true }), date: { type: String, required: true },                 // hotel date the shift STARTS on (an overnight shift belongs to its start date)
  status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
  sessions: [{ _id: false, in: Date, out: Date }],                                                       // one or more punches (split shifts / biometric); an open session has no `out`
  checkIn: Date, checkOut: Date, workedMinutes: { type: Number, default: 0 },
  shift: { _id: false, template: ref('ShiftTemplate'), name: String, shiftType: String, scheduledMinutes: Number, scheduledStart: Date, scheduledEnd: Date },   // snapshot: later edits to the shift never rewrite history
  late: { type: Boolean, default: false }, lateMinutes: { type: Number, default: 0 }, earlyDeparture: { type: Boolean, default: false }, earlyMinutes: { type: Number, default: 0 },
  missingCheckIn: { type: Boolean, default: false }, missingCheckOut: { type: Boolean, default: false },
  source: { type: String, enum: ['Manual', 'Biometric'], default: 'Manual' }, remarks: String,
  history: [hist], createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));
Attendance.schema.index({ employee: 1, date: 1 }, { unique: true });          // one record per employee per day = no accidental duplicates
Attendance.schema.index({ date: 1, status: 1 });

const LeaveRequest = model('LeaveRequest', new Schema({
  employee: ref('Employee', { required: true, index: true }), leaveType: { type: String, required: true, trim: true },
  startDate: { type: String, required: true }, endDate: { type: String, required: true }, days: Number, reason: String,
  status: { type: String, enum: LEAVE_STATUSES, default: 'Pending', index: true },
  requestedBy: ref('User'), decidedBy: ref('User'), decidedByName: String, decidedAt: Date, decisionNote: String,
  idempotencyKey: { type: String, unique: true, sparse: true }, history: [hist],
}, { timestamps: true }));

const OvertimeRecord = model('OvertimeRecord', new Schema({
  employee: ref('Employee', { required: true, index: true }), date: { type: String, required: true }, attendance: ref('Attendance'),
  shiftName: String, scheduledMinutes: Number, actualMinutes: Number, overtimeMinutes: Number, reason: String,
  status: { type: String, enum: ['Recorded', 'Pending Approval', 'Approved', 'Rejected'], default: 'Recorded' },
  recordedBy: ref('User'), decidedBy: ref('User'), decidedAt: Date, decisionNote: String, history: [hist],
}, { timestamps: true }));
OvertimeRecord.schema.index({ employee: 1, date: 1 }, { unique: true });

/** Salary INFORMATION only (PDF 11.3). Money in integer paise. Each revision is its own record; edits keep before/after in history (visible only with staff.salary.history). */
const SalaryRecord = model('SalaryRecord', new Schema({
  employee: ref('Employee', { required: true, index: true }), salaryType: { type: String, required: true, trim: true },
  amountMinor: { type: Number, required: true, min: 0 }, currency: { type: String, default: 'INR' },
  components: [{ _id: false, label: String, amountMinor: Number }], effectiveFrom: { type: String, required: true }, notes: String,
  history: [hist], createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));
SalaryRecord.schema.index({ employee: 1, effectiveFrom: -1 });

const PerformanceReview = model('PerformanceReview', new Schema({
  employee: ref('Employee', { required: true, index: true }), department: String, reviewDate: { type: String, required: true },
  periodLabel: String, periodFrom: String, periodTo: String, reviewer: ref('User'), reviewerName: String,
  notes: String, strengths: String, improvements: String, goals: [{ _id: false, text: String, done: { type: Boolean, default: false } }],
  rating: Number, status: { type: String, enum: ['Draft', 'Completed'], default: 'Draft', index: true }, history: [hist], createdBy: ref('User'),
}, { timestamps: true }));

const EmployeeWarning = model('EmployeeWarning', new Schema({
  employee: ref('Employee', { required: true, index: true }), department: String, warningDate: { type: String, required: true }, category: { type: String, required: true },
  description: { type: String, required: true }, reason: String, issuedBy: ref('User'), issuedByName: String,
  status: { type: String, enum: ['Issued', 'Withdrawn'], default: 'Issued' },
  acknowledgement: { _id: false, status: { type: String, enum: ['Pending', 'Acknowledged', 'Refused'], default: 'Pending' }, at: Date, recordedBy: ref('User'), note: String },
  employeeResponse: String, employeeResponseAt: Date, history: [hist],
}, { timestamps: true }));

const TrainingRecord = model('TrainingRecord', new Schema({
  title: { type: String, required: true, trim: true }, description: String, category: String, trainer: String,
  trainingDate: { type: String, required: true }, endDate: String, notes: String,
  status: { type: String, enum: ['Planned', 'Completed', 'Cancelled'], default: 'Planned', index: true },
  participants: [{ employee: ref('Employee'), status: { type: String, enum: ['Enrolled', 'Completed', 'Not Completed'], default: 'Enrolled' }, completedOn: String, notes: String }],
  history: [hist], createdBy: ref('User'),
}, { timestamps: true }));
TrainingRecord.schema.index({ 'participants.employee': 1 });

const ResignationRecord = model('ResignationRecord', new Schema({
  employee: ref('Employee', { required: true }), submittedOn: { type: String, required: true }, proposedLastWorkingDate: String, reason: String,
  status: { type: String, enum: ['Submitted', 'Acknowledged', 'Accepted', 'Declined', 'Withdrawn', 'Relieved'], default: 'Submitted', index: true },
  actualRelievingDate: String, recordedBy: ref('User'), decisions: [hist], history: [hist],
}, { timestamps: true }));
ResignationRecord.schema.index({ employee: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['Submitted', 'Acknowledged', 'Accepted'] } } });   // one live resignation per employee

const EmployeeTask = model('EmployeeTask', new Schema({
  taskNumber: { type: String, unique: true }, idempotencyKey: { type: String, unique: true, sparse: true },
  title: { type: String, required: true, trim: true }, description: String, instructions: String,
  department: { type: String, enum: DEPARTMENTS, required: true, index: true },
  assignee: ref('Employee', { required: true, index: true }), assigneeUser: ref('User', { required: true, index: true }),
  assignedBy: ref('User'), assignedByName: String, priority: { type: String, enum: TASK_PRIORITIES, default: 'Normal' }, dueAt: Date,
  status: { type: String, enum: TASK_STATUSES, default: 'Assigned', index: true },
  requiresReview: { type: Boolean, default: true }, proofRequired: { type: Boolean, default: true },
  checklist: [{ label: { type: String, required: true }, done: { type: Boolean, default: false }, doneAt: Date, doneBy: ref('User') }],
  progress: { type: Number, min: 0, max: 100, default: 0 }, progressNote: String,
  proof: { _id: false, note: String, photos: [ref('Attachment')], checklist: [{ _id: false, label: String, done: Boolean }], submittedAt: Date, submittedBy: ref('User'), submittedByName: String },
  startedAt: Date, completedAt: Date, completedBy: ref('User'), reopenReason: String, cancelReason: String, cancelledAt: Date,
  link: { _id: false, type: { type: String, enum: ['HousekeepingTask', 'MaintenanceIssue', 'BanquetBooking', 'HotelEvent'] }, id: Schema.Types.ObjectId, label: String },   // optional pointer to a Phase 5 / 10 record; those workflows are untouched
  dueSoonNotifiedAt: Date, overdueNotifiedAt: Date, history: [hist], reassignments: [hist],
}, { timestamps: true }));
EmployeeTask.schema.index({ status: 1, dueAt: 1 });

/** Attendance device / provider. NOTHING here assumes a vendor: provider and protocol are free text the hotel supplies. The device key is stored only as a SHA-256 hash. */
const BiometricDevice = model('BiometricDevice', new Schema({
  name: { type: String, required: true }, deviceCode: { type: String, required: true, unique: true }, provider: String, location: String, notes: String,
  keyHash: { type: String, select: false }, keyPrefix: String, active: { type: Boolean, default: true }, lastSeenAt: Date, createdBy: ref('User'),
}, { timestamps: true }));

const BiometricEvent = model('BiometricEvent', new Schema({
  device: ref('BiometricDevice', { index: true }), batch: ref('BiometricImport', { index: true }), externalId: { type: String, required: true }, at: { type: Date, required: true },
  direction: { type: String, enum: ['IN', 'OUT', null] }, eventKey: { type: String, required: true, unique: true },                 // sha-256(device|externalId|timestamp|direction) = duplicate prevention
  status: { type: String, enum: ['Applied', 'Unmatched', 'Invalid', 'Ignored'], default: 'Unmatched', index: true }, error: String,
  employee: ref('Employee'), attendance: ref('Attendance'), raw: Schema.Types.Mixed, resolvedBy: ref('User'), resolvedAt: Date,
}, { timestamps: true }));

const BiometricImport = model('BiometricImport', new Schema({
  device: ref('BiometricDevice'), source: { type: String, enum: ['device-push', 'file', 'manual'], required: true }, adapter: String, fileName: String,
  counts: { received: Number, applied: Number, duplicates: Number, unmatched: Number, invalid: Number }, rowErrors: [{ _id: false, row: Number, message: String }], importedBy: ref('User'),
}, { timestamps: true }));

module.exports = { SHIFT_TYPES, EMPLOYMENT_STATUSES, ATTENDANCE_STATUSES, LEAVE_STATUSES, TASK_STATUSES, TASK_OPEN, TASK_PRIORITIES,
  Employee, ShiftTemplate, ShiftAssignment, WeeklyOff, Attendance, LeaveRequest, OvertimeRecord, SalaryRecord, PerformanceReview, EmployeeWarning, TrainingRecord, ResignationRecord, EmployeeTask,
  BiometricDevice, BiometricEvent, BiometricImport };
