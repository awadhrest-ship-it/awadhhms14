const { Schema, model } = require('mongoose');
const Venue = model('Venue', new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  type: { type: String, default: 'Banquet Hall' },
  capacity: { type: Number, required: true, min: 1 },
  bufferMinutes: { type: Number, default: 60, min: 0 }, // setup / teardown, editable per venue
  active: { type: Boolean, default: true },
}, { timestamps: true }));
const BanquetBooking = model('BanquetBooking', new Schema({
  reference: { type: String, unique: true }, venue: { type: Schema.Types.ObjectId, ref: 'Venue', required: true },
  customerName: String, phone: String, eventType: String, guests: Number, start: Date, end: Date,
  status: { type: String, enum: ['Confirmed', 'Completed', 'Cancelled'], default: 'Confirmed' }, cancelReason: String,
  eventOrders: [{ approval: String, version: Number, setup: String, seating: String, guests: Number, menu: String, beverages: String, decoration: String, audioVisual: String, instructions: String, by: String, at: Date }],
  agreedPaise: Number, totalPaise: { type: Number, default: 0 }, paidPaise: { type: Number, default: 0 },
  charges: [{ description: String, amountPaise: Number, by: String, at: Date }],
  // Source records for money received, projected into Phase 12. Embedded so the balance check and the receipt are one atomic write.
  payments: [{ amountPaise: Number, method: String, reference: String, key: String, receivedBy: { type: Schema.Types.ObjectId, ref: 'User' }, receivedByName: String, receivedAt: Date }],
}, { timestamps: true }));
// One document per venue per half hour. The unique index is the lock, so no replica set is needed.
const slot = new Schema({ venue: Schema.Types.ObjectId, slot: Number, booking: Schema.Types.ObjectId });
slot.index({ venue: 1, slot: 1 }, { unique: true });
const BanquetEnquiry = model('BanquetEnquiry', new Schema({
  reference: { type: String, unique: true }, customerName: String, phone: String, email: String, company: String, eventType: String, expectedDate: Date, guests: Number, source: String, requirements: String,
  status: { type: String, default: 'New' }, followUpOn: Date, booking: { type: Schema.Types.ObjectId, ref: 'BanquetBooking' },
  notes: [{ text: String, status: String, by: String, at: Date }],
  quotations: [{ version: Number, items: [{ _id: false, description: String, quantity: Number, unitPaise: Number }], totalPaise: Number, subtotalPaise: Number, discountPaise: Number, discountReason: String, discountStatus: String, taxPercent: Number, taxPaise: Number, validUntil: Date, by: String, at: Date }],
}, { timestamps: true }));
const BanquetPackage = model('BanquetPackage', new Schema({ name: { type: String, unique: true }, basis: String, ratePaise: Number, includes: String, active: { type: Boolean, default: true } }, { timestamps: true }));
module.exports = { BanquetPackage, BanquetEnquiry, Venue, BanquetBooking, VenueSlot: model('VenueSlot', slot) };
