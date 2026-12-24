const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const LaundryService = model('LaundryService', new Schema({
  name: { type: String, unique: true }, ratePaise: Number, turnaroundHours: Number, active: { type: Boolean, default: true },
}, { timestamps: true }));
const LaundryOrder = model('LaundryOrder', new Schema({
  reference: { type: String, unique: true }, requestKey: { type: String, unique: true },
  folio: ref('Folio'), reservation: ref('Reservation'), guest: ref('Guest'), guestName: String, roomNumber: String,
  items: [{ description: String, colour: String, condition: String, service: String, quantity: Number, ratePaise: Number }],
  totalPaise: Number, instructions: String, dueAt: Date, rewashes: { type: Number, default: 0 },
  adjustments: [{ amountPaise: Number, reason: String, status: String, by: String, at: Date }],
  status: { type: String, default: 'Requested' }, chargedAt: Date,
  history: [{ status: String, note: String, by: String, at: Date }],
}, { timestamps: true }));
// Linen stays owned stock while in the laundry. Only damage and loss change Phase 4 balances.
const LinenBatch = model('LinenBatch', new Schema({
  reference: { type: String, unique: true }, department: String,
  lines: [{ item: ref('InventoryItem'), itemName: String, unit: String, sent: Number, returned: Number, damaged: Number, lost: Number }],
  receipts: [{ seq: Number, lines: [{ item: ref('InventoryItem'), returned: Number, damaged: Number, lost: Number }], by: String, at: Date, posted: { type: Boolean, default: false } }],
  status: { type: String, enum: ['Soiled', 'Washing', 'Closing', 'Closed'], default: 'Soiled' },
  history: [{ status: String, by: String, at: Date }],
}, { timestamps: true }));
module.exports = { LinenBatch, LaundryService, LaundryOrder };
