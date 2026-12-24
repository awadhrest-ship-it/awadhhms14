/**
 * Module 10.3 - Room impact. Maintenance never owns a room status: it asks the existing Phase 2 room-status service to change it and remembers, per issue,
 * what it asked for (`issue.roomImpact`). Rules (all enforced here, not in the UI):
 *  - A technician finishing a repair never touches the room. Only manager verification (or an explicit, audited manual release) lets the room go.
 *  - A room is restored only when NO other maintenance issue still holds it.
 *  - A room that was Blocked / Out of Order for an unrelated reason (or that someone changed by hand afterwards) is never released by closing an issue:
 *    such an issue only *shares* the hold (changedRoom = false).
 *  - Restoring goes through roomStatus.releaseToSafeStatus: a room that was dirty / being cleaned goes back into the housekeeping cycle, never straight to ready.
 *  - Putting a room on hold uses the same reservation protections as Phase 2 (availability and check-in refuse Out of Order / Maintenance Required rooms).
 */
const { Room, Reservation, MaintenanceIssue, MaintenancePartUse, Attachment } = require('../../models');
const { ROOM_IMPACT_STATUSES, OPEN_STATUSES } = require('../../models/maintenance');
const { setRoomStatus, releaseToSafeStatus } = require('../roomStatus');
const { withRoomLock, ACTIVE } = require('../availability');
const { audit } = require('../audit');
const { bad, conflict, notFound } = require('../../utils/ApiError');
const { hotelToday, entry } = require('./core');

const HOLD = ['Blocked', 'Out of Order', 'Maintenance Required'];
const OWNED_ACTIONS = { 'Out of Order': 'maintenance-out-of-order', 'Maintenance Required': 'maintenance-required' };
/** The status the room is in right now was put there by a maintenance request (its latest history entry says so). */
const ownedByMaintenance = (room) => { const last = [...(room.history || [])].reverse().find((h) => h.to === room.status); return !!last && Object.values(OWNED_ACTIONS).includes(last.action); };

async function affectedReservations(roomId) {
  return Reservation.find({ room: roomId, status: { $in: ACTIVE }, checkOut: { $gt: hotelToday() } }).sort({ checkIn: 1 }).select('reservationNumber status checkIn checkOut').lean();
}

/** Ask for the room to be Out of Order / Maintenance Required because of this issue. */
async function apply(req, issue, { status, reason }) {
  if (!ROOM_IMPACT_STATUSES.includes(status)) throw bad('Choose Out of Order or Maintenance Required');
  if (!issue.room) throw bad('Link the issue to a room first');
  if (!OPEN_STATUSES.includes(issue.status)) throw conflict(`A ${issue.status.toLowerCase()} issue cannot put a room on hold`);
  if (!reason || String(reason).trim().length < 3) throw bad('A reason is required');
  if (issue.roomImpact?.state === 'Active') throw conflict(`This issue already holds the room (${issue.roomImpact.status}). Release it first to change it.`);
  const roomId = issue.room; const now = new Date(); const text = String(reason).trim().slice(0, 200);
  return withRoomLock(roomId, async () => {
    const room = await Room.findById(roomId); if (!room || !room.active) throw bad('Room not found or inactive');
    if (room.status === 'Occupied') throw conflict(`Room ${room.roomNumber} is occupied; check the guest out or move them first`);
    // 1. claim: one active impact per issue (two clicks cannot both apply)
    const claimed = await MaintenanceIssue.findOneAndUpdate({ _id: issue._id, status: { $in: OPEN_STATUSES }, 'roomImpact.state': { $ne: 'Active' } },
      { $set: { roomImpact: { status, state: 'Active', reason: text, previousStatus: room.status, changedRoom: false, appliedAt: now, appliedBy: req.user._id, appliedByName: req.user.name } },
        $push: { roomImpactHistory: entry(req, 'apply', { to: status, note: text }), history: entry(req, 'room-impact', { to: status, note: `Room ${room.roomNumber}: ${text}` }) } }, { new: true });
    if (!claimed) throw conflict('This issue was changed by someone else just now. Reload and try again.');
    // 2. change the room through the Phase 2 service
    let changedRoom = false, previous = room.status, roomNote;
    try {
      const label = `Maintenance ${issue.reference}: ${text}`;
      if (HOLD.includes(room.status)) {
        if (ownedByMaintenance(room) && status === 'Out of Order' && room.status === 'Maintenance Required') {    // escalate our own hold; the restore target stays the ORIGINAL status
          const first = await MaintenanceIssue.findOne({ room: roomId, 'roomImpact.changedRoom': true, 'roomImpact.roomReleasedAt': { $exists: false } }).sort({ 'roomImpact.appliedAt': 1 });
          previous = first?.roomImpact?.previousStatus || 'Vacant & Clean';
          await setRoomStatus(room, 'Out of Order', req, { reason: label, action: OWNED_ACTIONS['Out of Order'] }); changedRoom = true;
        } else roomNote = `Room was already ${room.status}; this issue shares that hold and will never release it by itself`;
      } else { await setRoomStatus(room, status, req, { reason: label, action: OWNED_ACTIONS[status] }); changedRoom = true; }
    } catch (e) { await MaintenanceIssue.updateOne({ _id: issue._id }, { $unset: { roomImpact: 1 }, $push: { roomImpactHistory: entry(req, 'apply-failed', { note: e.message }) } }); throw e; }
    const done = await MaintenanceIssue.findByIdAndUpdate(issue._id, { $set: { 'roomImpact.changedRoom': changedRoom, 'roomImpact.previousStatus': previous, ...(roomNote ? { 'roomImpact.roomNote': roomNote } : {}) } }, { new: true });
    await audit(req, { action: 'status', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${issue.reference} room ${room.roomNumber} → ${status}`, oldValue: { roomStatus: room.status === status ? previous : previous }, newValue: { roomStatus: status, changedRoom }, note: text });
    return { issue: done, room, changedRoom, warning: roomNote, affectedReservations: await affectedReservations(roomId) };
  });
}

/**
 * Put the room back into service if (and only if) nothing maintenance-related still holds it. Idempotent and self-healing: safe to call after every
 * verification / cancellation / release, from the sweeper, or from the explicit "sync" button.
 */
async function reconcile(req, roomId) {
  if (!roomId) return { restored: false };
  return withRoomLock(roomId, async () => {
    const now = new Date();
    for (const [st, kind] of [['Verified', 'Verified'], ['Cancelled', 'Cancelled']]) {          // a crash between "issue closed" and "impact released" is repaired here
      await MaintenanceIssue.updateMany({ room: roomId, status: st, 'roomImpact.state': 'Active' }, { $set: { 'roomImpact.state': 'Released', 'roomImpact.releasedAt': now, 'roomImpact.releaseKind': kind } });
    }
    const active = await MaintenanceIssue.find({ room: roomId, 'roomImpact.state': 'Active' }).select('reference').lean();
    if (active.length) return { restored: false, blockedBy: active.map((a) => a.reference), message: `Room stays on hold: ${active.map((a) => a.reference).join(', ')} still unresolved` };
    const owners = await MaintenanceIssue.find({ room: roomId, 'roomImpact.changedRoom': true, 'roomImpact.roomReleasedAt': { $exists: false } }).sort({ 'roomImpact.appliedAt': 1 });
    if (!owners.length) return { restored: false, message: 'No maintenance hold to release' };
    const room = await Room.findById(roomId); if (!room) return { restored: false };
    const refs = owners.map((o) => o.reference).join(', ');
    const mark = (set) => MaintenanceIssue.updateMany({ _id: { $in: owners.map((o) => o._id) } }, { $set: { 'roomImpact.roomReleasedAt': now, ...set }, $push: { roomImpactHistory: entry(req, 'room-restored', { note: set['roomImpact.roomNote'] || `Room ${room.roomNumber} put back (${set['roomImpact.roomRestoredTo']})` }) } });
    if (!['Out of Order', 'Maintenance Required'].includes(room.status) || !ownedByMaintenance(room)) {
      const note = `Room status had been changed outside maintenance (now ${room.status}); it was left exactly as it is`;
      await mark({ 'roomImpact.roomNote': note });
      return { restored: false, message: note };
    }
    const from = room.status;
    await releaseToSafeStatus(room, req, { previousStatus: owners[0].roomImpact.previousStatus, reason: `Maintenance resolved (${refs})`, action: 'maintenance-restored' });
    await mark({ 'roomImpact.roomRestoredTo': room.status });
    await audit(req, { action: 'status', module: 'Maintenance', entity: 'Room', entityId: room._id, entityLabel: `Room ${room.roomNumber}: ${from} → ${room.status} (${refs})`, oldValue: { status: from }, newValue: { status: room.status }, note: 'Restored through the maintenance workflow' });
    return { restored: true, status: room.status, message: room.status === 'Vacant & Clean' || room.status === 'Available' ? `Room ${room.roomNumber} is back in service` : `Room ${room.roomNumber} is now ${room.status} (housekeeping still has to clean and inspect it)` };
  });
}

/** Stop this issue holding the room (verification, cancellation or an authorised manual release). */
async function release(req, issue, kind, note) {
  const now = new Date();
  await MaintenanceIssue.updateOne({ _id: issue._id, 'roomImpact.state': 'Active' }, { $set: { 'roomImpact.state': 'Released', 'roomImpact.releasedAt': now, 'roomImpact.releasedBy': req.user?._id, 'roomImpact.releasedByName': req.user?.name || 'System', 'roomImpact.releaseKind': kind, 'roomImpact.releaseNote': note },
    $push: { roomImpactHistory: entry(req, 'release', { note: `${kind}${note ? `: ${note}` : ''}` }) } });
  return reconcile(req, issue.room);
}

/** Guard used by the generic Phase 2 room-status endpoint: a room held by an unresolved maintenance issue cannot be released by hand around the workflow. */
async function assertManualChangeAllowed(room, targetStatus) {
  if (HOLD.includes(targetStatus) || !HOLD.includes(room.status)) return;
  const active = await MaintenanceIssue.find({ room: room._id, 'roomImpact.state': 'Active' }).select('reference').lean();
  if (active.length) throw conflict(`Room ${room.roomNumber} is held by unresolved maintenance (${active.map((a) => a.reference).join(', ')}). Verify the repair or release the hold from the maintenance issue first.`);
}

/** Maintenance history for a room's record: issues with parts, cost, verification, photos, plus the room's own hold / restore events. */
async function roomHistory(roomId) {
  const room = await Room.findById(roomId).select('roomNumber status history').lean(); if (!room) throw notFound('Room not found');
  const issues = await MaintenanceIssue.find({ room: roomId }).sort({ reportedAt: -1 }).limit(200).lean();
  const ids = issues.map((i) => i._id);
  const [parts, photos] = await Promise.all([
    MaintenancePartUse.find({ issue: { $in: ids }, status: 'Posted' }).select('issue itemName sku quantity unit usedByName at movementNumber').lean(),
    Attachment.find({ entityType: 'MaintenanceIssue', entityId: { $in: ids }, kind: { $in: ['before', 'after'] } }).select('entityId kind caption createdAt').sort({ createdAt: 1 }).lean(),
  ]);
  const by = (list, key) => { const m = new Map(); list.forEach((x) => { const k = String(x[key]); (m.get(k) || m.set(k, []).get(k)).push(x); }); return m; };
  const pm = by(parts, 'issue'), am = by(photos, 'entityId');
  return {
    issues: issues.map((i) => ({ _id: i._id, reference: i.reference, title: i.title, category: i.category, description: i.description, priority: i.priority, urgent: !!i.urgent?.flag, reportedAt: i.reportedAt, status: i.status,
      assignedToName: i.assignedToName, verification: i.verification, cost: i.cost?.amountMinor != null ? { amountMinor: i.cost.amountMinor, currency: i.cost.currency, description: i.cost.description } : null,
      roomImpact: i.roomImpact ? { status: i.roomImpact.status, state: i.roomImpact.state, reason: i.roomImpact.reason, appliedAt: i.roomImpact.appliedAt, releasedAt: i.roomImpact.releasedAt, releaseKind: i.roomImpact.releaseKind, roomReleasedAt: i.roomImpact.roomReleasedAt, roomRestoredTo: i.roomImpact.roomRestoredTo, roomNote: i.roomImpact.roomNote } : null,
      parts: pm.get(String(i._id)) || [], photos: am.get(String(i._id)) || [] })),
    roomEvents: (room.history || []).filter((h) => String(h.action || '').startsWith('maintenance-')),
  };
}
module.exports = { apply, release, reconcile, assertManualChangeAllowed, roomHistory, affectedReservations, ownedByMaintenance, HOLD };
