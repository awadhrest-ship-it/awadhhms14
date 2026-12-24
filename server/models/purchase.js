/**
 * Phase 9 - Purchase & Vendor Management.
 *
 * Conventions (same as Phases 4-8):
 *  - Money is stored as INTEGER PAISE in fields ending `Minor` (no floating point). The API accepts / returns rupees (services/purchase/money.js).
 *  - Quantities are kept as entered (`quantity` + `unit`) AND as exact integer micro-units of the item's BASE unit (`...Q`, 1 unit = 1,000,000)
 *    so that the atomic single-document guards (over-receipt, over-return) compare exact integers.
 *  - Stock itself is NEVER stored here: goods receipts and returns call the Phase 4 stock engine (services/inventory/stock.js).
 *  - Nothing in this file is a hotel policy the PDF leaves "to be confirmed": approval thresholds, budget periods, quotation counts and payment
 *    terms are configuration (Property.settings.purchase / approvalRules.Purchase), not schema defaults.
 */
const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const minor = { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'Amounts are whole paise' } };
const histEntry = { _id: false, at: { type: Date, default: Date.now }, by: ref('User'), byName: String, action: String, note: String };
const charge = { _id: false, label: { type: String, required: true, trim: true, maxlength: 60 }, amountMinor: { ...minor, required: true } };
const snapVendor = { _id: false, code: String, name: String, contactPerson: String, phone: String, email: String };

/* ------------------------------------------------------------------ Vendors (9.2) */
const Vendor = model('Vendor', new Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  nameKey: { type: String, required: true, unique: true },               // normalised name: blocks duplicates that differ only by case / spacing / punctuation
  contactPerson: { type: String, trim: true }, phone: { type: String, trim: true }, email: { type: String, trim: true, lowercase: true }, address: String, notes: String,
  taxId: { type: String, trim: true },                                    // optional, never mandatory and never defaulted (tax rules are TBC)
  paymentTerms: { type: String, trim: true }, creditDays: { type: Number, min: 0, max: 3650 }, // optional free information only - no hotel policy is assumed
  active: { type: Boolean, default: true }, deactivatedReason: String, deactivatedAt: Date,
  createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));

/* ------------------------------------------------------------------ Department budgets (9.1) */
const PurchaseBudget = model('PurchaseBudget', new Schema({
  budgetNumber: { type: String, unique: true },
  department: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  amountMinor: { ...minor, required: true },
  currency: { type: String, default: 'INR' },
  periodLabel: { type: String, trim: true, maxlength: 40 },               // free label only (Monthly / Festival season / ...): no period is assumed
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  active: { type: Boolean, default: true }, notes: String,
  history: [{ _id: false, at: Date, by: ref('User'), byName: String, note: String, before: Schema.Types.Mixed }],   // earlier values are never lost
  createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));

/* ------------------------------------------------------------------ Purchase requests (9.1) */
const prLine = new Schema({
  item: ref('InventoryItem'), sku: String, nonCatalogue: { type: Boolean, default: false },   // non-catalogue = controlled request for something not in Phase 4 inventory (no item is ever auto-created)
  description: { type: String, required: true, trim: true, maxlength: 200 },
  quantity: { type: Number, required: true }, unit: { type: String, required: true, trim: true, maxlength: 20 },
  baseFactor: { type: Number, default: 1 }, qtyQ: { type: Number, required: true },           // base micro-units of the requested quantity
  orderedQ: { type: Number, default: 0 }, remainingQ: { type: Number, default: 0 },           // converted to purchase orders so far / still available to order (atomic guard)
  estUnitPriceMinor: { type: Number, min: 0 }, estTotalMinor: { ...minor },
  preferredVendor: ref('Vendor'), preferredVendorName: String, note: String,
}, { _id: true });
const PurchaseRequest = model('PurchaseRequest', new Schema({
  requestNumber: { type: String, unique: true },
  department: { type: String, required: true, index: true },
  requestedBy: ref('User'), requestedByName: String,
  requestDate: { type: Date, required: true }, requiredBy: Date,
  lines: { type: [prLine], validate: [(v) => v.length > 0, 'Add at least one item'] },
  reason: String, notes: String,
  estTotalMinor: { ...minor }, estimatesComplete: { type: Boolean, default: false },
  status: { type: String, enum: ['Draft', 'Pending Approval', 'Approved', 'Rejected', 'Partially Ordered', 'Converted', 'Cancelled'], default: 'Draft', index: true },
  version: { type: Number, default: 1 },                                   // bumped by every material change after submission; approvals are tied to a version
  approval: ref('ApprovalRequest'), submittedAt: Date, approvedAt: Date,
  decision: { _id: false, by: ref('User'), byName: String, at: Date, reason: String, comments: String },
  approvalHistory: [{ _id: false, approval: ref('ApprovalRequest'), number: String, version: Number, outcome: String, at: Date, by: ref('User'), byName: String, reason: String, amountMinor: Number }],
  versions: [{ _id: false, version: Number, savedAt: Date, savedBy: ref('User'), savedByName: String, reason: String, snapshot: Schema.Types.Mixed }],   // the original submitted content is preserved
  selectedQuotation: ref('VendorQuotation'),
  orderMarkers: [Schema.Types.ObjectId],                                   // purchase orders whose quantities are reserved against this request (exactly-once reserve / release)
  cancelReason: String, history: [histEntry],
  idempotencyKey: { type: String, unique: true, sparse: true },
  createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }).index({ requestDate: -1 }));

/* ------------------------------------------------------------------ Vendor quotations & comparison (9.2) */
const qtLine = new Schema({
  prLine: Schema.Types.ObjectId, item: ref('InventoryItem'), sku: String,
  description: { type: String, required: true, trim: true }, quantity: { type: Number, required: true }, unit: { type: String, required: true },
  unitPriceMinor: { ...minor, required: true }, taxPercent: { type: Number, min: 0, max: 100 },   // only if the vendor quoted tax - never defaulted
  subtotalMinor: minor, taxMinor: minor, totalMinor: minor, note: String,
}, { _id: true });
const VendorQuotation = model('VendorQuotation', new Schema({
  quotationNumber: { type: String, unique: true },
  request: { ...ref('PurchaseRequest'), required: true, index: true }, requestNumber: String, requestVersion: Number,   // the request version quoted against (a later material edit makes older quotations stale)
  vendor: { ...ref('Vendor'), required: true, index: true }, vendorSnapshot: snapVendor,      // the vendor's details AT THE TIME: later vendor edits never change a recorded quotation
  vendorRef: { type: String, trim: true },                                                        // the vendor's own quotation number
  quotationDate: { type: Date, required: true }, validUntil: Date,
  lines: { type: [qtLine], validate: [(v) => v.length > 0, 'Add at least one quoted item'] },
  charges: [charge], subtotalMinor: minor, taxMinor: minor, chargesTotalMinor: minor, totalMinor: minor,
  terms: String, notes: String,
  status: { type: String, enum: ['Received', 'Selected', 'Not Selected', 'Withdrawn'], default: 'Received', index: true },
  selectedAt: Date, rev: { type: Number, default: 1 },
  revisions: [{ _id: false, rev: Number, at: Date, by: ref('User'), byName: String, reason: String, snapshot: Schema.Types.Mixed }],
  createdBy: ref('User'), updatedBy: ref('User'),
}, { timestamps: true }));
const QuotationComparison = model('QuotationComparison', new Schema({      // immutable selection record (comparison + decision + reason)
  comparisonNumber: { type: String, unique: true },
  request: { ...ref('PurchaseRequest'), required: true, index: true }, requestNumber: String,
  quotations: [ref('VendorQuotation')], snapshot: Schema.Types.Mixed,       // the compared figures exactly as they were when the choice was made
  selectedQuotation: ref('VendorQuotation'), selectedVendorName: String, selectedTotalMinor: Number,
  reason: { type: String, required: true }, selectedBy: ref('User'), selectedByName: String, selectedAt: { type: Date, default: Date.now },
  active: { type: Boolean, default: true }, supersededAt: Date, supersededReason: String,
}, { timestamps: true }));

/* ------------------------------------------------------------------ Purchase orders (9.3) */
const poLine = new Schema({
  prLine: Schema.Types.ObjectId, quotationLine: Schema.Types.ObjectId,
  item: ref('InventoryItem'), sku: String, description: { type: String, required: true },       // item absent = non-catalogue / non-stock line (received for the record, never stocked)
  quantity: { type: Number, required: true }, unit: { type: String, required: true }, baseFactor: { type: Number, default: 1 },
  unitPriceMinor: { ...minor, required: true }, taxPercent: { type: Number, min: 0, max: 100 },
  subtotalMinor: minor, taxMinor: minor, totalMinor: minor,
  orderedQ: { type: Number, required: true }, acceptedQ: { type: Number, default: 0 }, rejectedQ: { type: Number, default: 0 },
  outstandingQ: { type: Number, default: 0, min: 0 },                       // ordered - accepted. Rejected goods stay outstanding until replaced or the PO is closed. Guarded atomically.
  returnedQ: { type: Number, default: 0 },                                  // accepted goods later returned to the vendor (information; net received = accepted - returned)
  note: String,
}, { _id: true });
const PurchaseOrder = model('PurchaseOrder', new Schema({
  poNumber: { type: String, unique: true },
  vendor: { ...ref('Vendor'), required: true, index: true }, vendorSnapshot: snapVendor,
  request: { ...ref('PurchaseRequest'), index: true }, requestNumber: String,                    // absent only for an auditable direct PO (settings.purchase.order.allowDirect)
  quotation: ref('VendorQuotation'), quotationNumber: String, priceSource: { type: String, enum: ['Quotation', 'Direct (no quotation)'] },
  department: { type: String, required: true, index: true }, deliverTo: String,
  poDate: { type: Date, required: true }, expectedDate: Date,
  lines: { type: [poLine], validate: [(v) => v.length > 0, 'Add at least one line'] },
  charges: [charge], subtotalMinor: minor, taxMinor: minor, chargesTotalMinor: minor, totalMinor: minor,
  committedMinor: minor,                                                    // what this PO commits the budget to: total while open, accepted value once short-closed, 0 when cancelled
  terms: String, notes: String, directReason: String,
  status: { type: String, enum: ['Draft', 'Issued', 'Partially Received', 'Fully Received', 'Closed', 'Cancelled'], default: 'Draft', index: true },
  rev: { type: Number, default: 1 },
  original: Schema.Types.Mixed,                                             // snapshot taken when the PO was issued: the original commercial terms are never overwritten
  revisions: [{ _id: false, rev: Number, at: Date, by: ref('User'), byName: String, reason: String, before: Schema.Types.Mixed, after: Schema.Types.Mixed }],
  appliedReceipts: [Schema.Types.ObjectId],                                 // idempotency markers: goods receipts already applied to this PO's quantities
  appliedReturns: [Schema.Types.ObjectId],                                  // purchase returns already counted in the lines' returnedQ (exactly-once)
  prReserved: { type: Boolean, default: false },                            // this order's quantities are reserved against the approved request
  issuedAt: Date, issuedBy: ref('User'), closedAt: Date, closeReason: String, cancelReason: String, cancelledAt: Date,
  history: [histEntry], idempotencyKey: { type: String, unique: true, sparse: true },
  createdBy: ref('User'), createdByName: String,
}, { timestamps: true }).index({ poDate: -1 }));

/* ------------------------------------------------------------------ Goods receipts (9.3) */
const grnLine = new Schema({
  poLine: { type: Schema.Types.ObjectId, required: true }, item: ref('InventoryItem'), sku: String, description: String,
  unit: String, baseFactor: Number,
  orderedQuantity: Number, previouslyReceivedQuantity: Number, remainingBefore: Number,                 // snapshots (entered unit) so the receipt screen is reproducible
  receivedQuantity: Number, acceptedQuantity: Number, rejectedQuantity: Number,                         // physically received = accepted + rejected
  receivedQ: Number, acceptedQ: Number, rejectedQ: Number,
  unitPriceMinor: { ...minor }, poUnitPriceMinor: { ...minor }, priceVaries: Boolean,                    // actual purchase price (ex-tax) vs the PO price
  lotNo: String, expiryDate: Date, stockDepartment: String,
  rejectionReason: String, rejectionNotes: String,
  returnableAcceptedQ: { type: Number, default: 0 }, returnableRejectedQ: { type: Number, default: 0 },   // what may still be returned (atomic guard for purchase returns)
}, { _id: true });
const GoodsReceipt = model('GoodsReceipt', new Schema({
  grnNumber: { type: String, unique: true },
  po: { ...ref('PurchaseOrder'), required: true, index: true }, poNumber: String,
  vendor: { ...ref('Vendor'), index: true }, vendorSnapshot: snapVendor,
  receiptDate: { type: Date, required: true }, deliveryNote: { type: String, trim: true },               // vendor's delivery challan / note number
  receivedBy: ref('User'), receivedByName: String, rejectedBy: ref('User'), rejectedByName: String, rejectedAt: Date,
  lines: { type: [grnLine], validate: [(v) => v.length > 0, 'Add at least one line'] },
  notes: String,
  // Posting -> Posted ; Stock-in Failed (recoverable: retry) ; Voided (only while no stock was added)
  status: { type: String, enum: ['Posting', 'Posted', 'Stock-in Failed', 'Voided'], default: 'Posting', index: true },
  poApplied: { type: Boolean, default: false },
  stockMovement: ref('StockMovement'), stockMovementNumber: String, stockError: String, voidReason: String, postedAt: Date,
  appliedReturns: [Schema.Types.ObjectId],                                  // idempotency markers for purchase returns against this receipt
  idempotencyKey: { type: String, required: true, unique: true },
  hasRejections: { type: Boolean, default: false, index: true },
  history: [histEntry],
}, { timestamps: true }).index({ receiptDate: -1 }));

/* ------------------------------------------------------------------ Purchase returns (9.3) */
const prtLine = new Schema({
  grnLine: { type: Schema.Types.ObjectId, required: true }, poLine: Schema.Types.ObjectId, item: ref('InventoryItem'), sku: String, description: String,
  source: { type: String, enum: ['Accepted stock', 'Rejected goods'], required: true },                  // accepted = it entered stock (stock-out); rejected = it never did (no stock movement)
  quantity: Number, unit: String, baseFactor: Number, qtyQ: Number,
  unitPriceMinor: { ...minor }, valueMinor: { ...minor }, lotNo: String, expiryDate: Date, stockDepartment: String, reason: String,
}, { _id: true });
const PurchaseReturn = model('PurchaseReturn', new Schema({
  returnNumber: { type: String, unique: true },
  vendor: { ...ref('Vendor'), index: true }, vendorSnapshot: snapVendor,
  po: { ...ref('PurchaseOrder'), index: true }, poNumber: String, grn: { ...ref('GoodsReceipt'), index: true }, grnNumber: String,
  returnDate: { type: Date, required: true }, reason: { type: String, required: true }, notes: String,
  lines: { type: [prtLine], validate: [(v) => v.length > 0, 'Add at least one line'] }, totalValueMinor: minor,
  status: { type: String, enum: ['Posting', 'Posted', 'Stock-out Failed', 'Voided'], default: 'Posting', index: true },
  guardApplied: { type: Boolean, default: false },
  stockMovement: ref('StockMovement'), stockMovementNumber: String, stockError: String, voidReason: String, postedAt: Date,
  createdBy: ref('User'), createdByName: String, idempotencyKey: { type: String, required: true, unique: true }, history: [histEntry],
}, { timestamps: true }).index({ returnDate: -1 }));

/* ------------------------------------------------------------------ Vendor invoices & payments (9.4) */
const invLine = new Schema({
  poLine: Schema.Types.ObjectId, item: ref('InventoryItem'), description: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true }, unit: String, unitPriceMinor: { ...minor, required: true }, taxPercent: { type: Number, min: 0, max: 100 },
  subtotalMinor: minor, taxMinor: minor, totalMinor: minor,
}, { _id: true });
const VendorInvoice = model('VendorInvoice', new Schema({
  invoiceNumber: { type: String, unique: true },                            // our internal reference (VIN-0001)
  vendorInvoiceNumber: { type: String, required: true, trim: true, maxlength: 60 }, invoiceKey: String,
  activeKey: { type: String },                                              // vendor|normalised invoice no. - unique while the invoice is not cancelled (see the index below)
  vendor: { ...ref('Vendor'), required: true, index: true }, vendorSnapshot: snapVendor,
  po: { ...ref('PurchaseOrder'), index: true }, poNumber: String, grns: [ref('GoodsReceipt')], department: String,
  invoiceDate: { type: Date, required: true }, dueDate: Date,
  lines: { type: [invLine], validate: [(v) => v.length > 0, 'Add at least one invoice line'] },
  charges: [charge], subtotalMinor: minor, taxMinor: minor, chargesTotalMinor: minor,
  totalMinor: { ...minor, required: true }, paidMinor: { ...minor }, outstandingMinor: { ...minor },     // outstanding is guarded atomically; it always equals total - net payments
  appliedPayments: [Schema.Types.ObjectId],                                 // idempotency markers
  status: { type: String, enum: ['Draft', 'Recorded', 'Pending Verification', 'Approved', 'Disputed', 'Cancelled'], default: 'Recorded', index: true },
  statusBeforeDispute: String, disputeReason: String, cancelReason: String, cancelledAt: Date,
  paymentStatus: { type: String, enum: ['Unpaid', 'Part-paid', 'Paid'], default: 'Unpaid', index: true },
  reconciliation: { _id: false, status: { type: String, enum: ['Not checked', 'Matched', 'Discrepancy acknowledged'], default: 'Not checked' }, checkedBy: ref('User'), checkedByName: String, checkedAt: Date, note: String, discrepancies: Schema.Types.Mixed },
  verifiedBy: ref('User'), verifiedAt: Date, notes: String, history: [histEntry],
  createdBy: ref('User'), createdByName: String, idempotencyKey: { type: String, unique: true, sparse: true },
}, { timestamps: true }).index({ activeKey: 1 }, { unique: true, sparse: true }).index({ invoiceDate: -1 }));
const VendorPayment = model('VendorPayment', new Schema({                   // IMMUTABLE ledger rows: corrections are a separate Reversal row, never an edit
  paymentNumber: { type: String, unique: true },
  type: { type: String, enum: ['Payment', 'Reversal'], default: 'Payment', index: true },
  invoice: { ...ref('VendorInvoice'), required: true, index: true }, invoiceNumber: String, vendorInvoiceNumber: String,
  vendor: { ...ref('Vendor'), required: true, index: true }, vendorName: String, department: String,
  amountMinor: { ...minor, required: true },                                // always positive; the sign comes from `type`
  paymentDate: { type: Date, required: true }, method: String, reference: { type: String, trim: true, maxlength: 80 }, note: String,
  reversalOf: ref('VendorPayment'), reversedBy: ref('VendorPayment'), reversalReason: String,
  status: { type: String, enum: ['Pending', 'Posted'], default: 'Pending', index: true },     // Pending = saved but not yet applied to the invoice (a crash here is resumed, never doubled)
  recordedBy: ref('User'), recordedByName: String, idempotencyKey: { type: String, required: true, unique: true }, postedAt: Date,
}, { timestamps: true }).index({ paymentDate: -1 }));

module.exports = { Vendor, PurchaseBudget, PurchaseRequest, VendorQuotation, QuotationComparison, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorInvoice, VendorPayment };
