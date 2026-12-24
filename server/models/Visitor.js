const { Schema, model } = require('mongoose');
const schema = new Schema({
  passNumber: { type: String, unique: true }, name: String, phone: String, organisation: String, category: String,
  purpose: String, host: { type: Schema.Types.ObjectId, ref: 'User' }, companions: Number, vehicle: String, gate: String,
  idType: String, idLast4: String, expectedExit: Date,
  status: { type: String, enum: ['Awaiting Approval', 'Approved', 'Rejected', 'Inside', 'Exited'] },
  inside: Boolean, passReturned: Boolean, entryAt: Date, exitAt: Date, decidedBy: { type: Schema.Types.ObjectId, ref: 'User' }, decidedAt: Date, rejectionReason: String,
  history: [{ status: String, at: Date, by: String }],
}, { timestamps: true });
schema.index({ phone: 1 }, { unique: true, partialFilterExpression: { inside: true } }); // one active entry per visitor
module.exports = model('Visitor', schema);
