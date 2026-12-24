const { Room } = require('../models');
const { ROOM_STATUSES } = require('../config/permissions');
const { bad } = require('../utils/ApiError');
const { onStatusChange } = require('./checklist');

const pushHistory = (room, req, entry) => {
  room.history.push({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, ...entry });
  if (room.history.length > 100) room.history = room.history.slice(-100);
};

/** Single place that changes a room's status (+history). Caller is responsible for auditing. */
async function setRoomStatus(room, status, req, { reason, action = 'status' } = {}) {
  if (!ROOM_STATUSES.includes(status)) throw bad(`Invalid room status: ${status}`);
  const from = room.status;
  if (from === status) return room;
  room.status = status;
  room.blocked = status === 'Blocked';
  room.outOfOrder = status === 'Out of Order';
  if (status === 'Blocked' || status === 'Out of Order') { room.statusBeforeHold = from; room.statusReason = reason; }
  else room.statusReason = undefined;
  onStatusChange(room, from, status, req?.user); // checklist follows the room: reset when it needs cleaning, all done when it is ready
  pushHistory(room, req, { action, from, to: status, reason });
  await room.save();
  return room;
}

/** Block / unblock / out-of-order / restore. Reason mandatory when putting a room on hold. */
async function hold(room, kind, req, reason) {
  if (!reason?.trim()) throw bad('A reason is required');
  if (room.status === 'Occupied') throw bad(`Room ${room.roomNumber} is occupied; check the guest out or move them first`);
  return setRoomStatus(room, kind, req, { reason, action: kind === 'Blocked' ? 'block' : 'out-of-order' });
}
async function release(room, req) {
  if (!['Blocked', 'Out of Order'].includes(room.status)) throw bad('Room is not blocked or out of order');
  const back = ['Blocked', 'Out of Order'].includes(room.statusBeforeHold) || !room.statusBeforeHold ? 'Vacant & Clean' : room.statusBeforeHold;
  return setRoomStatus(room, back, req, { reason: 'Released', action: room.status === 'Blocked' ? 'unblock' : 'restore' });
}

/**
 * Phase 10: put a room that is on hold (Out of Order / Maintenance Required) back into service WITHOUT bypassing housekeeping.
 * Same rule the Phase 2/5 release path already applies: a room that was dirty / being cleaned / awaiting inspection when it went on hold returns to the
 * cleaning cycle (a housekeeping task is re-created and supervisor inspection still decides when it is Vacant & Clean); any other room returns to the
 * status it had before. It never marks a room Occupied and never skips the cleaning cycle. Caller audits.
 */
async function releaseToSafeStatus(room, req, { previousStatus, reason = 'Released', action = 'restore' } = {}) {
  const hk = require('./housekeeping');                                    // lazy: housekeeping requires this module
  const prev = previousStatus || room.statusBeforeHold;
  const bad_ = ['Blocked', 'Out of Order', 'Maintenance Required', 'Occupied'];
  const back = !prev || bad_.includes(prev) ? 'Vacant & Clean' : prev;
  await setRoomStatus(room, back, req, { reason, action });
  if (hk.CYCLE.includes(back)) await hk.syncDirtyRooms(req);              // the cleaning task exists again; inspection stays mandatory
  return room;
}
module.exports = { setRoomStatus, hold, release, releaseToSafeStatus };