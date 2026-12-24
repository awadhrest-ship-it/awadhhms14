/**
 * Phase 10 - Maintenance.
 *
 * Conventions (same as Phases 4-9):
 *  - Money = INTEGER PAISE in fields ending `Minor`; the API accepts / returns rupees.
 *  - Stock is NEVER stored here: spare parts are Phase 4 'Consumption' movements (MaintenancePartUse only links to them).
 *  - Room status is NEVER stored here: the issue only remembers *what it asked of the room* (`roomImpact`); the status itself stays on Room.
 *  - Nothing is hard-deleted: issues are cancelled, equipment / schedules are deactivated. Every change appends to `history`.
 *  - Nothing in this file is a hotel policy the PDF leaves "to be confirmed" (what is urgent, who is notified, who verifies, equipment list,
 *    frequencies): priorities, urgency criteria and recipients live in Property.settings.maintenance; equipment and schedules are user data.
 */
const { Schema, model } = require('mongoose');
const { MAINTENANCE_CATEGORIES } = require('../config/permissions');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const minor = { type: Number, min: 0, validate: { validator: Number.isInteger, message: 'Amounts are whole paise' } };
const hist = { _id: false, at: { type: Date, default: Date.now }, by: ref('User'), byName: String, action: String, from: String, to: String, note: String };

const ISSUE_STATUSES = ['Reported', 'Assigned', 'In Progress', 'Awaiting Verification', 'Verified', 'Reopened', 'Cancelled'];
const OPEN_STATUSES = ['Reported', 'Assigned', 'In Progress', 'Awaiting Verification', 'Reopened'];
const FREQUENCY_UNITS = ['day', 'week', 'month', 'year'];
const ROOM_IMPACT_STATUSES = ['Out of Order', 'Maintenance Required'];

/* ------------------------------------------------------------------ Equipment register (10.4) */
const MaintenanceEquipment = model('MaintenanceEquipment', new Schema({
  assetCode: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 30 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  category: { type: String, enum: MAINTENANCE_CATEGORIES, required: true, index: true },
  department: { type: String, trim: true, index: true },
  location: { type: String, trim: true, maxlength: 120 },                 // free text: "Lobby", "Banquet hall store", ...
  room: ref('Room'), roomNumber: String,                                   // optional: the equipment is located in a room
  description: { type: String, maxlength: 1000 },
  manufacturer: { type: String, trim: true, maxlength: 80 }, model: { type: String, trim: true, maxlength: 80 }, serialNumber: { type: String, trim: true, maxlength: 80 },
  installedOn: Date, notes: { type: String, maxlength: 1000 },
  active: { type: Boolean, default: true, index: true }, deactivatedReason: String, deactivatedAt: Date,
  createdBy: ref('User'), createdByName: String, updatedBy: ref('User'),
  history: { type: [hist], default: [] },
}, { timestamps: true }));

/* ------------------------------------------------------------------ Issues (10.1 - 10.3) */
const roomImpactSchema = new Schema({
  status: { type: String, enum: ROOM_IMPACT_STATUSES },                    // what this issue asked of the room
  state: { type: String, enum: ['Active', 'Released'], default: 'Active' }, // Active = this issue still blocks the room; Released = it no longer does
  reason: String,
  previousStatus: String,                                                  // the room's status before maintenance changed it (restored through the housekeeping-safe path)
  changedRoom: { type: Boolean, default: false },                          // true only when THIS request actually changed the room's status (otherwise it shared an existing hold and never releases it)
  appliedAt: Date, appliedBy: ref('User'), appliedByName: String,
  releasedAt: Date, releasedBy: ref('User'), releasedByName: String, releaseKind: { type: String, enum: ['Verified', 'Manual', 'Cancelled'] }, releaseNote: String,
  roomReleasedAt: Date, roomRestoredTo: String, roomNote: String,          // set when the room's own status was put back (or deliberately left alone, see roomNote)
}, { _id: false });

const MaintenanceIssue = model('MaintenanceIssue', new Schema({
  reference: { type: String, unique: true },                               // MNT-0001
  idempotencyKey: { type: String, unique: true, sparse: true },            // `${userId}:${clientKey}`: a retried submission returns the same issue
  title: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 2000 },
  category: { type: String, enum: MAINTENANCE_CATEGORIES, required: true, index: true },
  priority: { type: String, required: true, trim: true, index: true },     // validated against Property.settings.maintenance.priorities (no SLA is attached)
  urgent: {
    flag: { type: Boolean, default: false, index: true }, auto: { type: Boolean, default: false }, reason: String,
    markedBy: ref('User'), markedByName: String, markedAt: Date,
    notifiedAt: Date,                                                      // atomic claim: set exactly once per marking, so a retry can never notify twice
    notifications: { type: [{ _id: false, at: Date, recipients: Number, mode: String }], default: [] },
  },
  scope: { type: String, enum: ['Room', 'Equipment', 'General'], default: 'General', index: true },
  department: { type: String, index: true },                               // department the fault belongs to / was reported for
  location: { type: String, trim: true, maxlength: 120 },
  room: { ...ref('Room'), index: true }, roomNumber: String,
  equipment: { ...ref('MaintenanceEquipment'), index: true }, equipmentCode: String, equipmentName: String,
  reportedBy: { ...ref('User'), index: true }, reportedByName: String, reportedByDepartment: String, reportedAt: { type: Date, default: Date.now, index: true },
  status: { type: String, enum: ISSUE_STATUSES, default: 'Reported', index: true },
  assignedTo: { ...ref('User'), index: true }, assignedToName: String, assignedAt: Date, assignedBy: ref('User'),
  assignments: { type: [{ _id: false, at: Date, by: ref('User'), byName: String, from: ref('User'), fromName: String, to: ref('User'), toName: String, note: String }], default: [] },
  source: { type: String, enum: ['Manual', 'Housekeeping Report', 'Preventive'], default: 'Manual', index: true },
  housekeepingReport: ref('HousekeepingReport'),
  preventive: { _id: false, schedule: ref('PreventiveSchedule'), occurrence: ref('PreventiveOccurrence'), dueDate: Date },
  notes: { type: [{ _id: false, at: { type: Date, default: Date.now }, by: ref('User'), byName: String, text: { type: String, maxlength: 1000 } }], default: [] },
  repair: { _id: false, startedAt: Date, startedBy: ref('User'), completedAt: Date, completedBy: ref('User'), completedByName: String, notes: { type: String, maxlength: 2000 } },
  cost: { _id: false, amountMinor: minor, currency: String, description: { type: String, maxlength: 300 }, recordedBy: ref('User'), recordedByName: String, recordedAt: Date },
  costHistory: { type: [{ _id: false, amountMinor: Number, currency: String, description: String, by: ref('User'), byName: String, at: Date }], default: [] },
  verification: { _id: false, state: { type: String, enum: ['None', 'Pending', 'Verified', 'Rejected'], default: 'None' }, by: ref('User'), byName: String, at: Date, notes: String },
  verifications: { type: [{ _id: false, decision: String, by: ref('User'), byName: String, at: Date, notes: String }], default: [] },
  roomImpact: roomImpactSchema,
  roomImpactHistory: { type: [hist], default: [] },
  reopenCount: { type: Number, default: 0 },
  closedAt: Date,
  history: { type: [hist], default: [] },
}, { timestamps: true }));
MaintenanceIssue.schema.index({ room: 1, 'roomImpact.state': 1 });
MaintenanceIssue.schema.index({ 'preventive.occurrence': 1 });

/* ------------------------------------------------------------------ Spare parts used on an issue: each row is backed by exactly one Phase 4 'Consumption' movement */
const MaintenancePartUse = model('MaintenancePartUse', new Schema({
  clientKey: { type: String, required: true, unique: true },               // `${userId}:${clientKey}`: the same submission can never consume stock twice
  issue: { ...ref('MaintenanceIssue'), required: true, index: true }, issueReference: String,
  item: { ...ref('InventoryItem'), required: true }, sku: String, itemName: String,
  quantity: { type: Number, required: true }, unit: String, baseQty: Number, baseUnit: String,
  department: { type: String, default: 'Maintenance' },
  movement: ref('StockMovement'), movementNumber: String, status: { type: String, enum: ['Pending', 'Posted', 'Failed'], default: 'Pending' },
  notes: String, usedBy: ref('User'), usedByName: String, at: { type: Date, default: Date.now, index: true },
}, { timestamps: true }));

/* ------------------------------------------------------------------ Preventive maintenance (10.4) */
const PreventiveSchedule = model('PreventiveSchedule', new Schema({
  scheduleNumber: { type: String, unique: true },                          // PM-0001
  title: { type: String, required: true, trim: true, maxlength: 120 },
  equipment: { ...ref('MaintenanceEquipment'), required: true, index: true }, equipmentCode: String, equipmentName: String,
  description: { type: String, maxlength: 2000 },                          // the maintenance work to do (entered by the hotel - never pre-filled)
  // frequency is OPTIONAL on purpose: a schedule without a valid frequency or next due date is saved but inert (never generates work).
  frequency: { _id: false, unit: { type: String, enum: FREQUENCY_UNITS }, every: { type: Number, min: 1, max: 365 } },
  basis: { type: String, enum: ['dueDate', 'completionDate'], default: 'dueDate' }, // next due = previous DUE date + interval (fixed rhythm) or COMPLETION date + interval
  firstDueDate: Date, anchorDate: Date, nextDueDate: { type: Date, index: true }, // anchorDate = the series start the next dates are counted from (firstDueDate, or the date a manager last rescheduled to)
  assignedTo: ref('User'), assignedToName: String,
  priority: String,
  active: { type: Boolean, default: true, index: true }, deactivatedReason: String, deactivatedAt: Date,
  notes: { type: String, maxlength: 1000 },
  lastCompletedAt: Date, lastCompletedFor: Date, completedCount: { type: Number, default: 0 },
  createdBy: ref('User'), createdByName: String, updatedBy: ref('User'),
  history: { type: [hist], default: [] },
}, { timestamps: true }));

const PreventiveOccurrence = model('PreventiveOccurrence', new Schema({
  schedule: { ...ref('PreventiveSchedule'), required: true }, scheduleNumber: String,
  dueDate: { type: Date, required: true },                                 // the scheduled date this occurrence is for (hotel date, UTC midnight)
  status: { type: String, enum: ['Open', 'Completed', 'Cancelled', 'Skipped'], default: 'Open', index: true },
  issue: ref('MaintenanceIssue'), issueReference: String, attempts: { type: Number, default: 1 },
  generatedAt: { type: Date, default: Date.now }, generatedBy: ref('User'), generatedByName: String, auto: Boolean,
  completedAt: Date, verifiedBy: ref('User'), verifiedByName: String, completionNotes: String, nextDueAfter: Date,
  skipReason: String, history: { type: [hist], default: [] },
}, { timestamps: true }));
PreventiveOccurrence.schema.index({ schedule: 1, dueDate: 1 }, { unique: true });   // the same scheduled occurrence can never be generated twice

module.exports = { MaintenanceIssue, MaintenanceEquipment, MaintenancePartUse, PreventiveSchedule, PreventiveOccurrence, ISSUE_STATUSES, OPEN_STATUSES, FREQUENCY_UNITS, ROOM_IMPACT_STATUSES };
