/** Equipment register (10.4 foundation). User data only: nothing is pre-filled, nothing is deleted (equipment is deactivated, history kept). */
const { MaintenanceEquipment, MaintenanceIssue, PreventiveSchedule, Room } = require('../../models');
const { OPEN_STATUSES } = require('../../models/maintenance');
const { MAINTENANCE_CATEGORIES, DEPARTMENTS } = require('../../config/permissions');
const { audit } = require('../audit');
const C = require('./core');
const { escapeRegex } = require('../../utils/wrap');
const { bad, conflict, notFound } = require('../../utils/ApiError');

const FIELDS = ['name', 'category', 'department', 'location', 'description', 'manufacturer', 'model', 'serialNumber', 'notes'];
async function applyBody(doc, b) {
  FIELDS.forEach((k) => { if (b[k] !== undefined) doc[k] = typeof b[k] === 'string' ? b[k].trim() : b[k]; });
  if (doc.category && !MAINTENANCE_CATEGORIES.includes(doc.category)) throw bad(`Category must be one of: ${MAINTENANCE_CATEGORIES.join(', ')}`);
  if (doc.department && !DEPARTMENTS.includes(doc.department)) throw bad('Unknown department');
  if (b.installedOn !== undefined) doc.installedOn = b.installedOn ? new Date(`${String(b.installedOn).slice(0, 10)}T00:00:00.000Z`) : undefined;
  if (b.room !== undefined) {
    if (!b.room) { doc.room = undefined; doc.roomNumber = undefined; }
    else { const r = await Room.findById(b.room); if (!r) throw bad('Room not found'); doc.room = r._id; doc.roomNumber = r.roomNumber; }
  }
}
async function create(req, b) {
  const code = String(b.assetCode || '').trim().toUpperCase(); if (!code) throw bad('Asset code is required');
  if (await MaintenanceEquipment.exists({ assetCode: code })) throw conflict(`Asset code ${code} is already registered`);
  const doc = new MaintenanceEquipment({ assetCode: code, name: b.name, category: b.category, createdBy: req.user._id, createdByName: req.user.name });
  await applyBody(doc, b);
  doc.history.push(C.entry(req, 'created'));
  try { await doc.save(); } catch (e) { if (e.code === 11000) throw conflict(`Asset code ${code} is already registered`); throw e; }
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'MaintenanceEquipment', entityId: doc._id, entityLabel: `${doc.assetCode} ${doc.name}`, newValue: doc });
  return doc;
}
async function update(req, id, b) {
  C.needId(id, 'Equipment'); const doc = await MaintenanceEquipment.findById(id); if (!doc) throw notFound('Equipment not found');
  const before = doc.toObject();
  if (b.assetCode !== undefined && String(b.assetCode).trim().toUpperCase() !== doc.assetCode) throw bad('The asset code cannot be changed (issues and schedules refer to it). Register new equipment instead.');
  await applyBody(doc, b); doc.updatedBy = req.user._id; doc.history.push(C.entry(req, 'edited'));
  await doc.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'MaintenanceEquipment', entityId: doc._id, entityLabel: `${doc.assetCode} ${doc.name}`, oldValue: before, newValue: doc });
  return doc;
}
async function setActive(req, id, active, reason) {
  C.needId(id, 'Equipment'); const doc = await MaintenanceEquipment.findById(id); if (!doc) throw notFound('Equipment not found');
  if (!active && !String(reason || '').trim()) throw bad('A reason is required to deactivate equipment');
  if (doc.active === active) return doc;
  doc.active = active; doc.deactivatedReason = active ? undefined : reason.trim(); doc.deactivatedAt = active ? undefined : new Date();
  doc.history.push(C.entry(req, active ? 'activated' : 'deactivated', { note: reason })); await doc.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'MaintenanceEquipment', entityId: doc._id, entityLabel: `${doc.assetCode} ${active ? 'activated' : 'deactivated'}`, oldValue: { active: !active }, newValue: { active }, note: reason });
  return doc;
}
async function list(req, q) {
  const f = {}; if (q.active === 'false') f.active = false; else if (q.active !== 'all') f.active = true;
  if (q.category) f.category = q.category; if (q.department) f.department = q.department; if (C.isId(q.room)) f.room = q.room;
  if (q.q) { const rx = new RegExp(escapeRegex(String(q.q).slice(0, 60)), 'i'); f.$or = [{ assetCode: rx }, { name: rx }, { location: rx }, { serialNumber: rx }]; }
  const rows = await MaintenanceEquipment.find(f).select('-history').sort({ assetCode: 1 }).limit(500).lean();
  const open = await MaintenanceIssue.aggregate([{ $match: { equipment: { $in: rows.map((r) => r._id) }, status: { $in: OPEN_STATUSES } } }, { $group: { _id: '$equipment', n: { $sum: 1 } } }]);
  const m = new Map(open.map((o) => [String(o._id), o.n])); return rows.map((r) => ({ ...r, openIssues: m.get(String(r._id)) || 0 }));
}
async function detail(req, id) {
  C.needId(id, 'Equipment'); const eq = await MaintenanceEquipment.findById(id).lean(); if (!eq) throw notFound('Equipment not found');
  const issueF = { equipment: eq._id }; const vis = C.visibilityFilter(req);
  const [issues, schedules] = await Promise.all([
    MaintenanceIssue.find({ ...issueF, ...vis }).select('reference title category priority status urgent.flag reportedAt closedAt assignedToName source cost.amountMinor').sort({ reportedAt: -1 }).limit(100).lean(),
    C.has(req, 'maintenance.schedule.view') ? PreventiveSchedule.find({ equipment: eq._id }).select('-history').sort({ createdAt: -1 }).lean() : []]);
  return { ...eq, issues, schedules };
}
module.exports = { create, update, setActive, list, detail };
