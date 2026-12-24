/**
 * Phase 13 - Night Audit & Daily Closing models (see README "Phase 13").
 *
 * Design rules:
 *  - Night Audit COORDINATES existing records. It never owns money: room charges go onto the existing Phase 3 Folio (Folio.charges[]), payments / refunds / cashier
 *    shifts / restaurant & bar closings stay owned by their modules and are only READ here.
 *  - `NightAudit.businessDate` is unique (one audit per hotel business date, YYYY-MM-DD).
 *  - `NightAuditRoomCharge` is the idempotency guard: unique (reservation, businessDate). The folio charge itself carries a stable sourceRef as well.
 *  - Verifications and reports are append-only snapshots: a completed audit is never rewritten when source data changes later.
 *  - Money here is integer paise (`*Minor`), the same convention as Phase 12.
 */
const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const hist = new Schema({ at: { type: Date, default: Date.now }, by: ref('User'), byName: String, action: String, note: String, data: Schema.Types.Mixed }, { _id: false });
const step = { _id: false, runAt: Date, by: ref('User'), byName: String, discrepancies: Number, verification: ref('NightAuditVerification') };

const NightAudit = model('NightAudit', new Schema({
  businessDate: { type: String, required: true, unique: true },            // hotel business date, YYYY-MM-DD (never derived from server-local time)
  status: { type: String, enum: ['In Progress', 'Completed', 'Completed with Discrepancies'], default: 'In Progress', index: true },
  timezone: String,                                                         // the property timezone the audit was run under (frozen at start)
  startedBy: ref('User'), startedByName: String, startedAt: { type: Date, default: Date.now },
  completedBy: ref('User'), completedByName: String, completedAt: Date,
  steps: { _id: false, roomCharges: { _id: false, runAt: Date, by: ref('User'), byName: String, posted: Number, alreadyOnFolio: Number, failed: Number, unresolvable: Number },
    occupancy: step, cashier: step, payments: step, closings: step },
  settingsSnapshot: Schema.Types.Mixed,                                     // the configuration in force when the audit started / completed (traceability)
  lock: { _id: false, token: String, by: ref('User'), byName: String, op: String, until: Date },   // short lease: serialises mutating operations; expires by itself after a crash
  finalReport: ref('NightAuditReport'),
  completion: { _id: false, openDiscrepancies: Number, acknowledgedDiscrepancies: Number, note: String },
  history: [hist],
}, { timestamps: true }));

const NightAuditRoomCharge = model('NightAuditRoomCharge', new Schema({
  audit: { ...ref('NightAudit'), index: true },
  businessDate: { type: String, required: true },
  reservation: { ...ref('Reservation'), required: true }, reservationNumber: String,
  folio: ref('Folio'), folioNumber: String, room: ref('Room'), roomNumber: String, guest: ref('Guest'), guestName: String,
  chargeRef: { type: String, required: true },                              // na:<reservationId>:<businessDate>  (folio charges carry :room / :extra-bed / :tax suffixes)
  status: { type: String, enum: ['Pending', 'Posting', 'Posted', 'AlreadyOnFolio', 'Failed', 'Unresolvable'], default: 'Pending', index: true },
  roomMinor: { type: Number, default: 0 }, extraBedMinor: { type: Number, default: 0 }, taxMinor: { type: Number, default: 0 }, totalMinor: { type: Number, default: 0 },
  existing: { _id: false, chargeId: Schema.Types.ObjectId, source: String, ref: String, amountMinor: Number, note: String },   // set when the night was already charged (e.g. prepaid at check-in)
  reason: String, error: String, attempts: { type: Number, default: 0 },
  leaseUntil: Date, postedAt: Date, postedBy: ref('User'), postedByName: String,
  history: [hist],
}, { timestamps: true }).index({ reservation: 1, businessDate: 1 }, { unique: true }).index({ chargeRef: 1 }, { unique: true }));

const NightAuditVerification = model('NightAuditVerification', new Schema({
  audit: { ...ref('NightAudit'), required: true, index: true }, businessDate: String,
  kind: { type: String, enum: ['occupancy', 'cashier', 'payments', 'closings'], required: true },
  runBy: ref('User'), runByName: String, runAt: { type: Date, default: Date.now },
  summary: Schema.Types.Mixed, snapshot: Schema.Types.Mixed, discrepancyCount: Number, final: { type: Boolean, default: false },
}, { timestamps: true }).index({ audit: 1, kind: 1, runAt: -1 }));

const NightAuditDiscrepancy = model('NightAuditDiscrepancy', new Schema({
  audit: { ...ref('NightAudit'), required: true }, businessDate: String,
  kind: { type: String, enum: ['room-charge', 'occupancy', 'cashier', 'payments', 'closings'], required: true },
  code: { type: String, required: true }, severity: { type: String, enum: ['info', 'warning', 'critical'], default: 'warning' },
  fingerprint: { type: String, required: true },                            // kind:code:entity - the same finding is never stored twice for an audit
  message: String, links: { _id: false, reservation: ref('Reservation'), room: ref('Room'), folio: ref('Folio'), payment: ref('Payment'), shift: Schema.Types.ObjectId, refund: ref('Refund') },
  detail: Schema.Types.Mixed,
  status: { type: String, enum: ['Open', 'Acknowledged', 'Cleared'], default: 'Open', index: true },   // Cleared = no longer found by a later verification run (kept for history)
  firstSeenAt: { type: Date, default: Date.now }, lastSeenAt: Date, clearedAt: Date,
  ack: { _id: false, by: ref('User'), byName: String, at: Date, note: String },
}, { timestamps: true }).index({ audit: 1, fingerprint: 1 }, { unique: true }));

const NightAuditReport = model('NightAuditReport', new Schema({
  audit: { ...ref('NightAudit'), required: true }, businessDate: { type: String, index: true }, version: { type: Number, required: true },
  final: { type: Boolean, default: false }, generatedBy: ref('User'), generatedByName: String, generatedAt: { type: Date, default: Date.now },
  data: Schema.Types.Mixed,                                                 // frozen: everything in it was read from persisted records at generation time
}, { timestamps: true }).index({ audit: 1, version: 1 }, { unique: true }));

module.exports = { NightAudit, NightAuditRoomCharge, NightAuditVerification, NightAuditDiscrepancy, NightAuditReport };
