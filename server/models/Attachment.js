const { Schema, model } = require('mongoose');
/** Metadata for an uploaded photo (Phases 5-8) or purchase document (Phase 9: image or PDF). The bytes live in the storage driver (services/storage.js), never in MongoDB. */
module.exports = model('Attachment', new Schema({
  entityType: { type: String, enum: ['HousekeepingTask', 'HousekeepingReport', 'Vendor', 'PurchaseRequest', 'VendorQuotation', 'PurchaseOrder', 'GoodsReceipt', 'PurchaseReturn', 'VendorInvoice', 'VendorPayment', 'MaintenanceIssue', 'Employee', 'EmployeeWarning', 'ResignationRecord', 'TrainingRecord', 'Expense', 'EmployeeTask', 'SecurityIncident', 'LaundryOrder', 'BanquetBooking', 'HotelEvent', 'Visitor', 'Trip'], required: true, index: true },
  entityId: { type: Schema.Types.ObjectId, required: true, index: true },
  kind: { type: String, default: 'photo' },            // before | after | damage | missing | found | photo | fault (Phase 10: reported fault photo)
  caption: String,
  originalName: String, mimeType: { type: String, required: true }, size: { type: Number, required: true },
  storageKey: { type: String, required: true, unique: true },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  employee: { type: Schema.Types.ObjectId, ref: 'Employee', index: true },   // Phase 11: the employee a staff file belongs to (drives who may open it)
  archivedAt: Date, archivedBy: { type: Schema.Types.ObjectId, ref: 'User' }, archiveReason: String,   // Phase 11 documents are archived, not silently erased
}, { timestamps: true }));
