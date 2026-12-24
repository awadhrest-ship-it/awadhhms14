/**
 * Phase 12 - Accounts & Finance models.
 *
 * Design rules (see docs/PHASE12_FINANCE_MODEL.md):
 *  - Operational money records (Payment, RestaurantPayment, VendorPayment, VendorInvoice, RestaurantBill, Folio ...) stay the single source of truth and are
 *    NEVER written by Phase 12 (the only exception is a corporate / travel-agent settlement, which is recorded as a normal Phase 3 Payment through the same primitives).
 *  - `FinanceTxn` is a READ MODEL: one row per source transaction with a unique `sourceRef`. It can be dropped and rebuilt at any time (services/finance/projection.js).
 *  - Everything Phase 12 owns (refunds, expenses, cash shifts, bank statements, receivable links, ...) is append-only or status-guarded: money is integer paise (`*Minor`).
 */
const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const minor = { type: Number, default: 0, validate: { validator: Number.isSafeInteger, message: 'must be an integer number of paise' } };
const hist = new Schema({ at: { type: Date, default: Date.now }, by: ref('User'), byName: String, action: String, note: String }, { _id: false });

/* ------------------------------------------------------------------ read model: one row per source transaction */
const FinanceTxn = model('FinanceTxn', new Schema({
  sourceRef: { type: String, required: true, unique: true },          // gp:<Payment> | rp:<RestaurantPayment> | vp:<VendorPayment> | vr:<VendorPayment reversal> | rf:<Refund> | ex:<Expense>
  kind: { type: String, required: true, enum: ['guest-receipt', 'restaurant-receipt', 'banquet-receipt', 'vendor-payment', 'vendor-reversal', 'refund', 'expense'], index: true },
  direction: { type: String, required: true, enum: ['in', 'out'] },   // money into / out of the hotel
  amountMinor: { type: Number, required: true },                      // always positive
  department: { type: String, index: true },                          // where the money belongs: 'Front Office' (guest folio), 'Restaurant', or the paying department for outgoing money
  method: String, methodClass: { type: String, default: 'unclassified' }, // cash | bank | other | unclassified (from Finance settings; never guessed silently)
  reference: String, label: String,
  occurredAt: { type: Date, required: true, index: true }, businessDate: { type: String, required: true, index: true },   // IST date
  actor: ref('User'), actorName: String,                              // who recorded / received / paid it (the only attribution the source workflows hold)
  sourceModel: String, sourceId: Schema.Types.ObjectId,
  link: { _id: false, folio: ref('Folio'), reservation: ref('Reservation'), guest: ref('Guest'), bill: ref('RestaurantBill'), invoice: ref('VendorInvoice'), vendor: ref('Vendor'), refundOf: String },
  advance: { type: Boolean, default: false },
  projectedAt: { type: Date, default: Date.now },
}, { timestamps: true }).index({ businessDate: 1, kind: 1 }).index({ methodClass: 1, occurredAt: 1 }).index({ actor: 1, occurredAt: 1 }).index({ 'link.refundOf': 1 }));

const FinanceSync = model('FinanceSync', new Schema({ _id: String, watermark: Date, lastRunAt: Date, lastCount: Number }));

/* ------------------------------------------------------------------ 12.1 refunds */
const Refund = model('Refund', new Schema({
  refundNumber: { type: String, unique: true },
  sourceRef: { type: String, required: true, index: true },           // the ORIGINAL transaction (gp:/rp:); that payment is never edited
  sourceKind: { type: String, enum: ['guest-receipt', 'restaurant-receipt', 'banquet-receipt'], required: true },
  sourceId: Schema.Types.ObjectId,
  original: { _id: false, amountMinor: Number, method: String, reference: String, at: Date, label: String, department: String },
  amountMinor: { type: Number, required: true }, reason: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ['Pending Approval', 'Approved', 'Rejected', 'Executed', 'Cancelled'], default: 'Pending Approval', index: true },
  approval: ref('ApprovalRequest'),
  requestedBy: ref('User'), requestedByName: String, requestedAt: { type: Date, default: Date.now },
  decidedBy: ref('User'), decidedByName: String, decidedAt: Date, decisionNote: String,
  execution: { _id: false, at: Date, by: ref('User'), byName: String, method: String, reference: String, note: String },   // approved != executed: this block exists only after somebody records the payout
  cancelledBy: ref('User'), cancelledAt: Date, cancelReason: String,
  idempotencyKey: { type: String, required: true, unique: true },
  history: [hist],
}, { timestamps: true }));
/** One row per original transaction: `reservedMinor` = refunds that are pending, approved or executed. Guarded by atomic conditional updates (no over-refund, even concurrently). */
const RefundLedger = model('RefundLedger', new Schema({ sourceRef: { type: String, unique: true }, originalMinor: Number, reservedMinor: { type: Number, default: 0 }, executedMinor: { type: Number, default: 0 } }, { timestamps: true }));

/* ------------------------------------------------------------------ 12.2 expenses */
const Expense = model('Expense', new Schema({
  expenseNumber: { type: String, unique: true },
  category: { type: String, trim: true, maxlength: 60 }, department: { type: String, required: true, index: true },
  description: { type: String, required: true, trim: true, maxlength: 500 },
  amountMinor: { type: Number, required: true }, expenseDate: { type: Date, required: true, index: true },
  paymentMethod: String, reference: { type: String, trim: true, maxlength: 80 },
  // Requested -> Approved (recorded as an approved expense; not yet paid) -> Paid (money out recorded). Rejected / Cancelled never count.
  status: { type: String, enum: ['Requested', 'Approved', 'Rejected', 'Paid', 'Cancelled'], default: 'Requested', index: true },
  approval: ref('ApprovalRequest'),
  requestedBy: ref('User'), requestedByName: String,
  decidedBy: ref('User'), decidedByName: String, decidedAt: Date, decisionNote: String,
  payment: { _id: false, at: Date, by: ref('User'), byName: String, method: String, reference: String, amountMinor: Number },
  cancelReason: String, cancelledAt: Date,
  idempotencyKey: { type: String, required: true, unique: true }, history: [hist],
}, { timestamps: true }).index({ status: 1, expenseDate: -1 }));

/** Finance-owned extension of a Phase 9 PurchaseBudget (owner / note). The budget itself (amount, department, period) stays in Phase 9. */
const BudgetMeta = model('BudgetMeta', new Schema({ budget: { ...ref('PurchaseBudget'), unique: true }, ownerUser: ref('User'), ownerName: String, note: String, updatedBy: ref('User'), history: [{ _id: false, at: Date, by: ref('User'), before: Schema.Types.Mixed }] }, { timestamps: true }));

/* ------------------------------------------------------------------ 12.3 cash counters & cashier shifts */
const CashCounter = model('CashCounter', new Schema({
  code: { type: String, required: true, unique: true, trim: true, maxlength: 20 }, name: { type: String, required: true, trim: true, maxlength: 60 },
  kind: { type: String, enum: ['Reception', 'Common', 'Other'], default: 'Other' },
  active: { type: Boolean, default: true },
  coverageNote: { type: String, maxlength: 300 },                       // what the counter covers is TBC (PDF) - free text only
  departments: [String],                                                // configurable assignment; empty = not restricted / not decided
  assignedUsers: [ref('User')],                                         // empty = any user with the open-shift permission
  history: [hist],
}, { timestamps: true }));
const closingSchema = new Schema({
  closedAt: Date, closedBy: ref('User'), closedByName: String,
  countedMinor: Number, expectedMinor: Number, differenceMinor: Number, result: { type: String, enum: ['Balanced', 'Shortage', 'Excess'] },
  snapshot: Schema.Types.Mixed,                                         // frozen: opening, cash in / out lines with source references, approved adjustments
  denominations: Schema.Types.Mixed, note: String, closeKey: String, syncedAt: Date,
}, { _id: false });
const CashierShift = model('CashierShift', new Schema({
  shiftNumber: { type: String, unique: true },
  counter: { ...ref('CashCounter'), required: true, index: true }, counterName: String, counterCode: String,
  cashier: { ...ref('User'), required: true }, cashierName: String,
  label: { type: String, maxlength: 40 },                               // free text only - shift names / timings are TBC
  openedAt: { type: Date, required: true, index: true }, businessDate: { type: String, index: true }, openingMinor: { type: Number, required: true }, openNote: String,
  status: { type: String, enum: ['Open', 'Closed'], default: 'Open', index: true },
  closing: closingSchema,
  openKey: { type: String, required: true, unique: true },
  closedByManager: { type: Boolean, default: false },
  history: [hist],
}, { timestamps: true }).index({ cashier: 1 }, { unique: true, partialFilterExpression: { status: 'Open' } }));   // one open shift per cashier
const CashAdjustment = model('CashAdjustment', new Schema({
  adjustmentNumber: { type: String, unique: true },
  shift: { ...ref('CashierShift'), required: true, index: true },
  direction: { type: String, enum: ['in', 'out'], required: true },     // in = cash added to the drawer, out = cash taken out (effect on EXPECTED cash: +in / -out)
  amountMinor: { type: Number, required: true }, reason: { type: String, required: true, trim: true, maxlength: 400 },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', index: true },
  phase: { type: String, enum: ['during-shift', 'post-close'], default: 'during-shift' },   // approved after the shift closed => a reconciliation entry (the closing snapshot is never rewritten)
  requestedBy: ref('User'), requestedByName: String, decidedBy: ref('User'), decidedByName: String, decidedAt: Date, decisionNote: String,
  idempotencyKey: { type: String, required: true, unique: true }, history: [hist],
}, { timestamps: true }));

/* ------------------------------------------------------------------ 12.4 corporate & travel-agent receivables */
const ReceivableLink = model('ReceivableLink', new Schema({
  linkNumber: { type: String, unique: true },
  folio: { ...ref('Folio'), required: true, unique: true }, reservation: ref('Reservation'), guest: ref('Guest'),
  folioNumber: String, reservationNumber: String, guestName: String,
  partyType: { type: String, enum: ['corporate', 'travel-agent'], required: true, index: true },
  partyName: { type: String, required: true, trim: true, maxlength: 120 }, partyKey: { type: String, index: true },   // name as on the existing guest profile (no duplicate master record)
  billedMinor: { type: Number, required: true }, settledMinor: { type: Number, default: 0 }, billedDate: { type: Date, required: true, index: true },
  invoiceRef: { type: String, trim: true, maxlength: 60 },
  status: { type: String, enum: ['Open', 'Cancelled'], default: 'Open', index: true }, cancelReason: String,
  createdBy: ref('User'), createdByName: String, history: [hist],
}, { timestamps: true }));
const ReceivableSettlement = model('ReceivableSettlement', new Schema({
  settlementNumber: { type: String, unique: true },
  link: { ...ref('ReceivableLink'), required: true, index: true },
  payment: { ...ref('Payment'), unique: true, sparse: true },         // the Phase 3 Payment that holds the money - there is no second money record
  status: { type: String, enum: ['Pending', 'Posted'], default: 'Pending', index: true }, reserved: { type: Boolean, default: false },
  amountMinor: { type: Number, required: true }, method: String, reference: String, receivedAt: Date,
  by: ref('User'), byName: String, idempotencyKey: { type: String, required: true, unique: true },
}, { timestamps: true }));

/* ------------------------------------------------------------------ 12.5 bank reconciliation */
const BankAccount = model('BankAccount', new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 }, bankName: { type: String, trim: true, maxlength: 80 },
  accountLast4: { type: String, maxlength: 4 },                         // only the last digits are ever stored
  currency: { type: String, default: 'INR' },
  openingBalanceMinor: Number, openingDate: Date,                       // optional, as configured by the hotel
  linkedMethods: [String],                                              // payment methods expected to settle into this account (used for match suggestions only)
  active: { type: Boolean, default: true }, notes: String, history: [hist],
}, { timestamps: true }).index({ name: 1 }, { unique: true }));
const BankStatementImport = model('BankStatementImport', new Schema({
  account: { ...ref('BankAccount'), required: true, index: true }, fileName: String, format: { type: String, default: 'csv' },
  contentHash: { type: String, required: true }, rowsTotal: Number, rowsAdded: Number, rowsDuplicate: Number, rowsRejected: Number, rowErrors: [String],
  periodFrom: Date, periodTo: Date, importedBy: ref('User'), importedByName: String,
}, { timestamps: true }).index({ account: 1, contentHash: 1 }, { unique: true }));
const BankStatementLine = model('BankStatementLine', new Schema({
  account: { ...ref('BankAccount'), required: true, index: true }, import: ref('BankStatementImport'),
  lineKey: { type: String, required: true, unique: true },              // account|date|amount|description|reference|occurrence - the same row can never be stored twice
  date: { type: Date, required: true, index: true }, description: String, reference: String,
  debitMinor: { type: Number, default: 0 }, creditMinor: { type: Number, default: 0 }, balanceMinor: Number,
  status: { type: String, enum: ['Unmatched', 'Matched', 'Excluded'], default: 'Unmatched', index: true },
  excludeKind: { type: String, enum: ['internal-transfer', 'bank-charge', 'other'] }, excludeNote: String, excludedBy: ref('User'), excludedAt: Date,
  match: ref('BankMatch'), reconciliation: ref('BankReconciliation'),
}, { timestamps: true }).index({ account: 1, date: 1 }));
const BankMatch = model('BankMatch', new Schema({
  line: { ...ref('BankStatementLine'), required: true, index: true }, account: ref('BankAccount'),
  items: [{ _id: false, sourceRef: String, amountMinor: Number, label: String }], totalMinor: Number,
  status: { type: String, enum: ['Active', 'Undone'], default: 'Active', index: true },
  matchedBy: ref('User'), matchedByName: String, matchedAt: { type: Date, default: Date.now }, note: String,
  undoneBy: ref('User'), undoneAt: Date, undoReason: String, idempotencyKey: { type: String, unique: true, sparse: true },
}, { timestamps: true }));
/** One row per matched internal transaction; the partial unique index makes "reconcile the same transaction twice" impossible even under concurrency. */
const BankMatchItem = model('BankMatchItem', new Schema({ sourceRef: String, match: ref('BankMatch'), line: ref('BankStatementLine'), account: ref('BankAccount'), amountMinor: Number, active: { type: Boolean, default: true } }, { timestamps: true }).index({ sourceRef: 1 }, { unique: true, partialFilterExpression: { active: true } }));
const BankReconciliation = model('BankReconciliation', new Schema({
  account: { ...ref('BankAccount'), required: true, index: true }, periodFrom: Date, periodTo: Date,
  statementClosingMinor: Number, computedClosingMinor: Number, differenceMinor: Number, withExceptions: Boolean,
  snapshot: Schema.Types.Mixed, completedBy: ref('User'), completedByName: String, note: String, idempotencyKey: { type: String, unique: true, sparse: true },
}, { timestamps: true }));

module.exports = { FinanceTxn, FinanceSync, Refund, RefundLedger, Expense, BudgetMeta, CashCounter, CashierShift, CashAdjustment, ReceivableLink, ReceivableSettlement,
  BankAccount, BankStatementImport, BankStatementLine, BankMatch, BankMatchItem, BankReconciliation };
