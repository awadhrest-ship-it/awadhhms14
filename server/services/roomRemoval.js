/**
 * Removing a room safely.
 *
 *  BLOCKERS (nothing is removed until they are cleared by the owning module):
 *    - the room is Occupied
 *    - it has a Pending / Confirmed / Checked-In reservation
 *    - it has an open housekeeping task
 *    - it has an open maintenance issue
 *  Otherwise:
 *    - nothing anywhere in the system refers to the room  -> mode "delete":  removed permanently
 *    - old records refer to it (stays, bills, tasks, ...) -> mode "archive": hidden everywhere, history stays intact, can be restored
 *  "Refers to" is detected generically: every model that has a `room` (or `rooms`) path, so records added by later phases are covered automatically.
 */
const mongoose = require('mongoose');
const { Room, Reservation, HousekeepingTask } = require('../models');
const { MaintenanceIssue, OPEN_STATUSES } = require('../models/maintenance');
const { notFound } = require('../utils/ApiError');

const referencingModels = () => Object.values(mongoose.models).filter((m) => m.modelName !== 'Room' && (m.schema.path('room') || m.schema.path('rooms')));

async function references(roomId) {
  const out = {};
  for (const m of referencingModels()) {
    const or = [m.schema.path('room') && { room: roomId }, m.schema.path('rooms') && { rooms: roomId }].filter(Boolean);
    const n = await m.countDocuments({ $or: or });
    if (n) out[m.modelName] = n;
  }
  return out;
}

async function inspect(roomId) {
  const room = await Room.findById(roomId); if (!room) throw notFound('Room not found');
  const blockers = [];
  if (room.active) {
    if (room.status === 'Occupied') blockers.push({ code: 'ROOM_OCCUPIED', message: 'The room is occupied. Check the guest out first.' });
    const act = await Reservation.find({ room: room._id, status: { $in: ['Pending', 'Confirmed', 'Checked In'] } }).select('reservationNumber status checkIn').sort({ checkIn: 1 }).limit(6).lean();
    if (act.length) blockers.push({ code: 'ACTIVE_RESERVATIONS', message: `${await Reservation.countDocuments({ room: room._id, status: { $in: ['Pending', 'Confirmed', 'Checked In'] } })} active booking(s) use this room: ${act.map((r) => `${r.reservationNumber} (${r.status})`).join(', ')}. Cancel or move them first.` });
    const hk = await HousekeepingTask.countDocuments({ room: room._id, status: { $in: HousekeepingTask.OPEN } });
    if (hk) blockers.push({ code: 'OPEN_HOUSEKEEPING_TASK', message: `${hk} open housekeeping task(s). Complete or cancel them first.` });
    const mi = await MaintenanceIssue.countDocuments({ room: room._id, status: { $in: OPEN_STATUSES } });
    if (mi) blockers.push({ code: 'OPEN_MAINTENANCE_ISSUE', message: `${mi} open maintenance issue(s). Verify or cancel them first.` });
  }
  const refs = await references(room._id);
  return { room, active: room.active, blockers, references: refs, mode: Object.keys(refs).length ? 'archive' : 'delete', canRemove: !blockers.length };
}

module.exports = { inspect, references };