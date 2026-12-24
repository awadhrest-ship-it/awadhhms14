const { Schema, model } = require('mongoose');
// CRM detail for a company / agency name already used on guest profiles and Phase 12 receivables. Not a second profile of guests or money.
const schema = new Schema({
  type: { type: String, enum: ['corporate', 'travel-agent'] }, name: String, partyKey: String, stage: String, contact: String, phone: String, email: String, gstin: String, address: String,
  followUpOn: Date, expectedRoomNights: Number,
  activities: [{ kind: String, note: String, by: String, at: Date }],
  agreements: [{ validFrom: Date, validTo: Date, terms: String, creditLimit: Number, commissionPercent: Number, ratePlan: { type: Schema.Types.ObjectId, ref: 'RatePlan' }, approvedBy: String, approvedAt: Date, createdBy: String }],
}, { timestamps: true });
schema.index({ type: 1, partyKey: 1 }, { unique: true });
const Commission = model('Commission', new Schema({
  account: { type: Schema.Types.ObjectId, ref: 'SalesAccount', index: true }, reservation: { type: Schema.Types.ObjectId, unique: true }, label: String,
  baseMinor: Number, percent: Number, amountMinor: Number,
  status: { type: String, enum: ['Calculated', 'Approved', 'Reversed'], default: 'Calculated' }, approvedBy: String, approvedAt: Date, note: String,
}, { timestamps: true }));
module.exports = model('SalesAccount', schema); module.exports.Commission = Commission;
