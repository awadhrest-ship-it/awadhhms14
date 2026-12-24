const { Schema, model } = require('mongoose');
const ref = (m) => ({ type: Schema.Types.ObjectId, ref: m });
module.exports = model('HotelEvent', new Schema({
  reference: { type: String, unique: true }, name: String, category: String, organiser: String, location: String, start: Date, end: Date, attendance: Number, budgetPaise: Number, instructions: String,
  booking: { ...ref('BanquetBooking') }, status: { type: String, default: 'Planning' }, review: String,
  checklist: [{ item: String, due: Date, done: { type: Boolean, default: false } }],
  vendors: [{ vendor: ref('Vendor'), name: String, service: String, quotedPaise: Number, finalPaise: Number, paymentReference: String }],
  history: [{ note: String, by: String, at: Date }],
}, { timestamps: true }));
