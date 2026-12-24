const { Schema, model } = require('mongoose');
const make = (name, fields) => model(name, new Schema({ ...fields, history: [{ action: String, note: String, by: String, at: Date }] }, { timestamps: true }));
const user = { type: Schema.Types.ObjectId, ref: 'User' };
const LostReport = make('LostReport', { reference: { type: String, unique: true }, guestName: String, phone: String, roomNumber: String, category: String, description: String, lostWhere: String, status: { type: String, default: 'Open' }, matchedItem: { type: Schema.Types.ObjectId, ref: 'HousekeepingReport' } });
module.exports = { LostReport,
  Incident: make('SecurityIncident', { reference: { type: String, unique: true }, category: String, severity: String, location: String, description: String, persons: String, witnesses: String, occurredAt: Date, status: { type: String, default: 'Reported' }, assignee: user, resolution: String, closedAt: Date }),
  LogEntry: make('SecurityLog', { shift: String, location: String, observation: String, action: String, handoverNote: String }),
  Handover: make('SecurityHandover', { outgoing: user, incoming: user, notes: String, snapshot: Schema.Types.Mixed, acknowledgedAt: Date }),
  KeyItem: make('SecurityKey', { code: { type: String, unique: true }, area: String, status: { type: String, default: 'Available' }, issuedTo: String, issuedAt: Date }),
  PatrolRoute: make('PatrolRoute', { name: { type: String, unique: true }, checkpoints: [{ name: String, lastAt: Date }], everyMinutes: Number, instructions: String }),
};
