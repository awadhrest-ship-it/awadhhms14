const { z } = require('zod');
const { Room, RoomCategory, Reservation } = require('../models');
const { ROOM_STATUSES } = require('../config/permissions');
const { audit } = require('../services/audit');
const availability = require('../services/availability');
const { withRoomLock } = availability;
const removal = require('../services/roomRemoval');
const { setRoomStatus, hold, release } = require('../services/roomStatus');
const checklist = require('../services/checklist');
const hk = require('../services/housekeeping');
const { wrap, parse, escapeRegex } = require('../utils/wrap');
const { bad, notFound, conflict } = require('../utils/ApiError');
const { todayStr, toDate } = require('../utils/dates');

/* ---- categories ---- */
const catSchema = z.object({
  name: z.string().min(2), description: z.string().optional(), capacity: z.number().int().min(1), amenities: z.array(z.string()).optional(),
  photos: z.array(z.string()).optional(), basePrice: z.number().min(0), extraBedCharge: z.number().min(0).optional(), active: z.boolean().optional(),
});
exports.listCategories = wrap(async (_req, res) => res.json({ success: true, data: await RoomCategory.find().sort({ basePrice: 1 }) }));
exports.createCategory = wrap(async (req, res) => {
  const c = await RoomCategory.create(parse(catSchema, req.body));
  await audit(req, { action: 'create', module: 'Rooms', entity: 'RoomCategory', entityId: c._id, entityLabel: c.name, newValue: c });
  res.status(201).json({ success: true, data: c });
});
exports.updateCategory = wrap(async (req, res) => {
  const c = await RoomCategory.findById(req.params.id); if (!c) throw notFound('Category not found');
  const before = c.toObject(); Object.assign(c, parse(catSchema.partial(), req.body)); await c.save();
  await audit(req, { action: 'update', module: 'Rooms', entity: 'RoomCategory', entityId: c._id, entityLabel: c.name, oldValue: before, newValue: c });
  res.json({ success: true, data: c });
});

/* ---- rooms ---- */
const roomSchema = z.object({
  roomNumber: z.string().min(1), floor: z.number().int(), category: z.string().length(24), amenities: z.array(z.string()).optional(),
  photos: z.array(z.string()).optional(), capacity: z.number().int().min(1).optional(), extraBedCharge: z.number().min(0).optional(), active: z.boolean().optional(),
});
exports.listRooms = wrap(async (req, res) => {
  const { floor, category, status, q } = req.query;
  const f = { active: req.query.archived === 'true' ? false : req.query.includeInactive === 'true' ? { $in: [true, false] } : true };
  if (floor) f.floor = Number(floor);
  if (category) f.category = category;
  if (status) f.status = status;
  let rooms = await Room.find(f).populate('category', 'name basePrice').select('-history').sort({ roomNumber: 1 });
  if (q) { const rx = new RegExp(escapeRegex(q), 'i'); rooms = rooms.filter((r) => rx.test(r.roomNumber) || rx.test(r.category?.name || '')); }
  // attach current / next reservation for the grid
  const ids = rooms.map((r) => r._id), t = toDate(todayStr());
  const cur = await Reservation.find({ room: { $in: ids }, status: { $in: ['Checked In', 'Confirmed'] }, checkOut: { $gt: t } }).sort({ checkIn: 1 })
    .populate('guest', 'firstName lastName').select('room guest status checkIn checkOut reservationNumber');
  const map = new Map(); cur.forEach((r) => { if (!map.has(String(r.room))) map.set(String(r.room), r); });
  res.json({ success: true, data: rooms.map((r) => ({ ...r.toObject(), booking: map.get(String(r._id)) || null })) });
});
exports.getRoom = wrap(async (req, res) => {
  const room = await Room.findById(req.params.id).populate('category'); if (!room) throw notFound('Room not found');
  const current = await Reservation.findOne({ room: room._id, status: 'Checked In' }).populate('guest', 'firstName lastName phone');
  const upcoming = await Reservation.find({ room: room._id, status: { $in: ['Confirmed', 'Pending'] }, checkOut: { $gt: toDate(todayStr()) } }).sort({ checkIn: 1 }).limit(5).populate('guest', 'firstName lastName');
  const past = await Reservation.find({ room: room._id, status: { $in: ['Checked Out'] } }).sort({ checkOut: -1 }).limit(10).populate('guest', 'firstName lastName');
  if (checklist.ensure(room)) await room.save(); // legacy rooms: store the default checklist / fix stale ticks on ready rooms
  const obj = room.toObject();
  const t = await hk.openTaskForRoom(room._id);
  let maintenanceHistory;
  if (req.permissions.has('maintenance.roomStatus.manage') || req.permissions.has('maintenance.issue.viewAll')) maintenanceHistory = await require('../services/maintenance/roomImpact').roomHistory(room._id);   // Phase 10: maintenance history in the room's record
  res.json({ success: true, data: { ...obj, maintenanceHistory, currentReservation: current, upcoming, stayHistory: past, housekeepingTask: t ? { _id: t._id, taskNumber: t.taskNumber, status: t.status, type: t.type } : null } });
});
exports.createRoom = wrap(async (req, res) => {
  const b = parse(roomSchema, req.body);
  const cat = await RoomCategory.findById(b.category); if (!cat) throw bad('Category not found');
  const dup = await Room.findOne({ roomNumber: b.roomNumber }).select('active roomNumber');
  if (dup) throw conflict(dup.active ? `Room ${dup.roomNumber} already exists.` : `Room ${dup.roomNumber} exists but is archived (it was removed earlier and its history was kept). Restore it from "Show archived rooms" instead of creating it again.`);
  const room = await Room.create({ capacity: cat.capacity, extraBedCharge: cat.extraBedCharge, amenities: cat.amenities, ...b });
  await audit(req, { action: 'create', module: 'Rooms', entity: 'Room', entityId: room._id, entityLabel: room.roomNumber, newValue: room });
  res.status(201).json({ success: true, data: room });
});
exports.updateRoom = wrap(async (req, res) => {
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  const b = parse(roomSchema.partial(), req.body);
  if (b.category) { if (!(await RoomCategory.exists({ _id: b.category }))) throw bad('Category not found'); }
  const before = room.toObject(); Object.assign(room, b); await room.save();
  await audit(req, { action: 'update', module: 'Rooms', entity: 'Room', entityId: room._id, entityLabel: room.roomNumber, oldValue: before, newValue: room });
  res.json({ success: true, data: room });
});
exports.removalCheck = wrap(async (req, res) => {
  const r = await removal.inspect(req.params.id);
  res.json({ success: true, data: { roomNumber: r.room.roomNumber, active: r.active, mode: r.mode, canRemove: r.canRemove, blockers: r.blockers, references: r.references } });
});
// DELETE /rooms/:id - refuses while the room is in use; otherwise deletes it for good when nothing refers to it, or archives it (history kept) when something does.
exports.deleteRoom = wrap(async (req, res) => {
  const out = await withRoomLock(req.params.id, async () => {          // same per-room lock the booking code uses, so a booking cannot slip in between the check and the removal
    const r = await removal.inspect(req.params.id);
    if (r.blockers.length) throw conflict(`Room ${r.room.roomNumber} cannot be removed: ${r.blockers.map((b) => b.message).join(' ')}`, { blockers: r.blockers });
    const before = r.room.toObject();
    if (r.mode === 'delete') await Room.deleteOne({ _id: r.room._id });
    else if (r.active) { r.room.active = false; r.room.history.push({ action: 'Archived', byName: req.user.name, at: new Date() }); await r.room.save(); }
    await audit(req, { action: 'delete', module: 'Rooms', entity: 'Room', entityId: r.room._id, entityLabel: r.room.roomNumber, oldValue: before, newValue: r.mode === 'delete' ? { deleted: true } : { active: false, references: r.references } });
    return { roomNumber: r.room.roomNumber, mode: r.mode, references: r.references };
  });
  res.json({ success: true, data: out, message: out.mode === 'delete' ? `Room ${out.roomNumber} was deleted permanently.` : `Room ${out.roomNumber} was archived: it is hidden everywhere, its history is kept and it can be restored.` });
});
exports.restoreRoom = wrap(async (req, res) => {
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  if (room.active) throw conflict(`Room ${room.roomNumber} is not archived`);
  const before = room.toObject(); room.active = true;
  if (['Occupied', 'Reserved'].includes(room.status)) room.status = 'Vacant & Dirty';          // no booking can exist for an archived room: it must be cleaned and inspected before it is sold again
  room.history.push({ action: 'Restored', byName: req.user.name, at: new Date() }); await room.save();
  await audit(req, { action: 'update', module: 'Rooms', entity: 'Room', entityId: room._id, entityLabel: room.roomNumber, oldValue: { active: false }, newValue: { active: true, status: room.status } });
  res.json({ success: true, data: room, message: `Room ${room.roomNumber} was restored.` });
});

// PATCH /rooms/:id/status  { status, reason }  -- also handles block / unblock / out-of-order / restore
exports.changeStatus = wrap(async (req, res) => {
  const { status, reason } = parse(z.object({ status: z.enum(ROOM_STATUSES), reason: z.string().optional() }), req.body);
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  await require('../services/maintenance/roomImpact').assertManualChangeAllowed(room, status);   // Phase 10: a room held by unresolved maintenance is released through the maintenance workflow
  const before = room.toObject();
  let override, message;
  if (status === 'Blocked' || status === 'Out of Order') await hold(room, status, req, reason);
  else if (['Blocked', 'Out of Order'].includes(room.status)) {
    if (status !== 'Vacant & Clean' && status !== 'Available') throw bad('Use unblock / restore to release this room first');
    if (hk.CYCLE.includes(room.statusBeforeHold)) {
      // the room was dirty / being cleaned when it was put on hold: it returns to the cleaning cycle, never straight to ready
      await release(room, req); await hk.syncDirtyRooms(req);
      message = `Room released. It still needs cleaning and supervisor inspection (now ${room.status}).`;
    } else {
      if (status === 'Available') checklist.assertComplete(room);
      await release(room, req); if (room.status !== status) await setRoomStatus(room, status, req, { reason });
    }
  } else {
    override = await hk.assertManualStatusChange(room, room.status, status, req); // housekeeping inspection gate
    if (status === 'Available') checklist.assertComplete(room); // housekeeping checklist must be fully ticked first
    if (room.status === 'Occupied' && status !== 'Occupied') throw bad('Occupied rooms change status through check-out');
    if (status === 'Occupied') throw bad('Rooms become Occupied through check-in');
    await setRoomStatus(room, status, req, { reason });
  }
  await audit(req, { action: 'status', module: 'Rooms', entity: 'Room', entityId: room._id, entityLabel: room.roomNumber, oldValue: { status: before.status, blocked: before.blocked, outOfOrder: before.outOfOrder }, newValue: { status: room.status, blocked: room.blocked, outOfOrder: room.outOfOrder }, note: [reason, override].filter(Boolean).join(' | ') || undefined });
  res.json({ success: true, data: room, message });
});

/* ---- housekeeping checklist (visible to anyone with rooms.view; changed with rooms.status) ---- */
exports.toggleChecklistItem = wrap(async (req, res) => {
  const { done } = parse(z.object({ done: z.boolean() }), req.body);
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  checklist.ensure(room); checklist.assertOpen(room); await hk.assertChecklistNotManaged(room);
  const item = room.checklist.id(req.params.itemId); if (!item) throw notFound('Checklist item not found');
  item.done = done; item.doneBy = done ? req.user._id : undefined; item.doneByName = done ? req.user.name : undefined; item.doneAt = done ? new Date() : undefined;
  await room.save();
  res.json({ success: true, data: room.checklist });
});
exports.addChecklistItem = wrap(async (req, res) => {
  const { label } = parse(z.object({ label: z.string().trim().min(1).max(100) }), req.body);
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  checklist.ensure(room); checklist.assertOpen(room); await hk.assertChecklistNotManaged(room);
  if (room.checklist.some((i) => i.label.toLowerCase() === label.toLowerCase())) throw bad('That item is already on the checklist');
  room.checklist.push({ label, custom: true });
  await room.save();
  res.status(201).json({ success: true, data: room.checklist });
});
exports.deleteChecklistItem = wrap(async (req, res) => {
  const room = await Room.findById(req.params.id); if (!room) throw notFound('Room not found');
  checklist.ensure(room); checklist.assertOpen(room); await hk.assertChecklistNotManaged(room);
  const item = room.checklist.id(req.params.itemId); if (!item) throw notFound('Checklist item not found');
  if (!item.custom) throw bad('Standard checklist items cannot be removed');
  item.deleteOne(); await room.save();
  res.json({ success: true, data: room.checklist });
});

exports.availability = wrap(async (req, res) => {
  const q = parse(z.object({ checkIn: z.string().optional(), checkOut: z.string().optional(), category: z.string().optional(), from: z.string().optional(), days: z.coerce.number().int().min(1).max(31).optional(), reservation: z.string().optional() }), req.query);
  if (q.checkIn && q.checkOut) {
    if (toDate(q.checkOut) <= toDate(q.checkIn)) throw bad('Check-out must be after check-in');
    return res.json({ success: true, data: await availability.availableRooms({ checkIn: q.checkIn, checkOut: q.checkOut, categoryId: q.category, excludeReservationId: q.reservation }) });
  }
  res.json({ success: true, data: await availability.calendar({ from: q.from || todayStr(), days: q.days || 7 }) });
});