const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
const Vehicle = model('Vehicle', new Schema({ registration: { type: String, unique: true }, type: String, seats: Number, provider: String, documentExpiry: Date, active: { type: Boolean, default: true } }, { timestamps: true }));
const Driver = model('Driver', new Schema({ name: String, phone: { type: String, unique: true }, provider: String, licenceExpiry: Date, active: { type: Boolean, default: true } }, { timestamps: true }));
const Trip = model('Trip', new Schema({
  reference: { type: String, unique: true }, type: String, guestName: String, phone: String, pickupAt: Date, minutes: Number, from: String, to: String, flight: String, passengers: Number,
  farePaise: Number, folio: ref('Folio'), vehicle: ref('Vehicle'), driver: ref('Driver'), providerCostPaise: Number, providerReference: String,
  status: { type: String, default: 'Requested' }, history: [{ status: String, note: String, by: String, at: Date }],
}, { timestamps: true }));
// One row per vehicle or driver per 15 minutes; the unique index prevents double assignment.
const s = new Schema({ resource: String, slot: Number, trip: Schema.Types.ObjectId }); s.index({ resource: 1, slot: 1 }, { unique: true });
module.exports = { Vehicle, Driver, Trip, TripSlot: model('TripSlot', s) };
