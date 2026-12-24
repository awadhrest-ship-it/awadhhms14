/** Modules 10.1 / 10.2: reporting, urgency, assignment and the repair lifecycle (Reported → Assigned → In Progress → Awaiting Verification → Verified, plus Reopened / Cancelled). */
const mongoose = require('mongoose');
const { MaintenanceIssue, MaintenanceEquipment, MaintenancePartUse, Attachment, Room, Role, User, Counter, HousekeepingReport } = require('../../models');
const { OPEN_STATUSES } = require('../../models/maintenance');
const { MAINTENANCE_CATEGORIES, DEPARTMENTS } = require('../../config/permissions');
const { maintenanceSettings, propertySettings } = require('../settings');
const { notify } = require('../notify');
const { audit } = require('../audit');
const bus = require('../events');
const storage = require('../storage');
const C = require('./core');
const roomImpact = require('./roomImpact');
const { escapeRegex } = require('../../utils/wrap');
const { bad, conflict, forbidden, notFound } = require('../../utils/ApiError');

const link = (issue) => `/maintenance/issues/${issue._id}`;
const isOpen = (s) => OPEN_STATUSES.includes(s);
const label = (i) => `${i.reference} ${i.title}`;
const summary = (i) => ({ reference: i.reference, title: i.title, category: i.category, priority: i.priority, urgent: !!i.urgent?.flag, status: i.status, room: i.roomNumber, equipment: i.equipmentCode, assignedTo: i.assignedToName, department: i.department });

/* ------------------------------------------------------------------ urgent notification (exactly once per marking) */
const matchesCriteria = (s, { priority, category }) => !!s.urgent.criteria.enabled && (s.urgent.criteria.priorities.includes(priority) || s.urgent.criteria.categories.includes(category));
async function recipientsFor(settings) {
  const r = settings.urgent.recipients; const ids = new Set((r.users || []).map(String));
  if ((r.roles || []).length) {
    const roles = await Role.find({ key: { $in: r.roles } }).select('_id').lean();
    (await User.find({ active: true, role: { $in: roles.map((x) => x._id) } }).select('_id').lean()).forEach((u) => ids.add(String(u._id)));
  }
  if (ids.size) ids.forEach((id) => { /* kept as a Set of strings */ });
  return [...ids];
}
/** The claim (`urgent.notifiedAt` null → now) is one atomic update, so a retry, a double click or a concurrent request can notify only once per marking. */
async function notifyUrgent(req, issueId) {
  const claimed = await MaintenanceIssue.findOneAndUpdate({ _id: issueId, 'urgent.flag': true, 'urgent.notifiedAt': null }, { $set: { 'urgent.notifiedAt': new Date() } }, { new: true });
  if (!claimed) return { sent: false };
  const settings = await maintenanceSettings();
  const where = [claimed.roomNumber && `Room ${claimed.roomNumber}`, claimed.equipmentName, claimed.location].filter(Boolean).join(' · ') || claimed.department || '';
  const base = { type: 'maintenance_urgent', title: `URGENT maintenance: ${claimed.reference} ${claimed.title}`, message: [claimed.category, where, `reported by ${claimed.reportedByName || 'System'}`].filter(Boolean).join(' · '), link: link(claimed), severity: 'urgent' };
  const ids = await recipientsFor(settings); let mode = 'configured', n = 0;
  if (ids.length) { for (const id of ids) { await notify({ ...base, user: id }); n += 1; } }
  else { mode = 'fallback'; await notify({ ...base, permission: settings.urgent.fallbackPermission }); n = 1; }      // nobody configured yet: everyone holding the fallback permission sees it
  await MaintenanceIssue.updateOne({ _id: issueId }, { $push: { 'urgent.notifications': { at: new Date(), recipients: n, mode } } });
  await audit(req, { action: 'notify', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: claimed._id, entityLabel: `${claimed.reference} urgent notification (${mode}, ${n} recipient${n === 1 ? '' : 's'})`, newValue: { mode, recipients: n } });
  return { sent: true, mode, recipients: n };
}

/* ------------------------------------------------------------------ create */
async function resolveLinks(body, { allowInactive = false } = {}) {
  let room = null, equipment = null;
  if (body.room) { room = await Room.findById(body.room); if (!room || (!room.active && !allowInactive)) throw bad('Room not found'); }
  if (body.equipment) {
    equipment = await MaintenanceEquipment.findById(body.equipment); if (!equipment || (!equipment.active && !allowInactive)) throw bad('Equipment not found or inactive');
    if (equipment.room) {
      if (room && String(equipment.room) !== String(room._id)) throw bad(`${equipment.assetCode} is registered in room ${equipment.roomNumber}, not room ${room.roomNumber}`);
      if (!room) room = await Room.findById(equipment.room);          // equipment located in a room: the issue is room-related too
    }
  }
  return { room, equipment };
}
const scopeOf = (room, equipment) => (equipment ? 'Equipment' : room ? 'Room' : 'General');

async function create(req, body, opts = {}) {
  const { internal = false, source = 'Manual', preventive, idempotencyKey, skipUrgentPermission = false } = opts;
  const settings = await maintenanceSettings();
  let key = idempotencyKey;
  if (!key) {
    if (!body.clientKey || String(body.clientKey).length < 8) throw bad('clientKey is required so a retried submission can never create a second issue');
    key = `${req.user._id}:${body.clientKey}`;
  }
  const dup = await MaintenanceIssue.findOne({ idempotencyKey: key }); if (dup) return { issue: dup, replayed: true };
  const priority = body.priority || settings.defaultPriority;
  if (!settings.priorities.includes(priority)) throw bad(`Priority must be one of: ${settings.priorities.join(', ')}`);
  if (!MAINTENANCE_CATEGORIES.includes(body.category)) throw bad(`Category must be one of: ${MAINTENANCE_CATEGORIES.join(', ')}`);
  const { room, equipment } = await resolveLinks(body, { allowInactive: internal });
  if (body.urgent && !internal && !skipUrgentPermission && !C.has(req, 'maintenance.issue.urgent')) throw forbidden('You cannot mark an issue urgent');
  if (body.urgent && settings.urgent.requireReason && !String(body.urgentReason || '').trim() && !internal) throw bad('A reason is required when marking an issue urgent');
  if (body.roomImpact && !C.has(req, 'maintenance.roomStatus.manage') && !internal) throw forbidden('You cannot change room status');
  if (body.roomImpact && !room) throw bad('Link a room before asking for it to be put out of order');
  const reporter = req.user;
  const department = (C.seesAll(req) || internal) && body.department ? body.department : (equipment?.department && internal ? equipment.department : reporter?.department);
  if (department && !DEPARTMENTS.includes(department)) throw bad('Unknown department');
  const auto = matchesCriteria(settings, { priority, category: body.category });
  const urgent = !!body.urgent || auto;
  const _id = new mongoose.Types.ObjectId();
  let claimedReport;
  if (body.housekeepingReport) {                                         // explicit user action only (the PDF marks automatic creation TBC): one damage report → one issue
    if (!C.isId(body.housekeepingReport)) throw bad('Damage report not found');
    if (!internal && !(C.has(req, 'housekeeping.reports') || C.has(req, 'housekeeping.view') || C.seesAll(req))) throw forbidden('You cannot link housekeeping reports');
    const rep = await HousekeepingReport.findOne({ _id: body.housekeepingReport, kind: 'Damage' }); if (!rep) throw bad('Damage report not found');
    const r = await HousekeepingReport.updateOne({ _id: rep._id, 'maintenance.requestRef': { $exists: false } }, { $set: { 'maintenance.required': true, 'maintenance.requestRef': _id } });
    if (!r.modifiedCount) throw conflict('That damage report already has a maintenance issue');
    claimedReport = rep._id;
  }
  let issue;
  try {
    issue = await MaintenanceIssue.create({
      _id, reference: await Counter.next('MNT', 4), idempotencyKey: key, title: body.title.trim(), description: body.description?.trim(), category: body.category, priority,
      urgent: urgent ? { flag: true, auto, reason: body.urgentReason?.trim() || (auto ? 'Matched the configured urgency criteria' : undefined), markedBy: reporter?._id, markedByName: reporter?.name || 'System', markedAt: new Date() } : { flag: false },
      scope: scopeOf(room, equipment), department, location: body.location?.trim(),
      room: room?._id, roomNumber: room?.roomNumber, equipment: equipment?._id, equipmentCode: equipment?.assetCode, equipmentName: equipment?.name,
      reportedBy: reporter?._id, reportedByName: reporter?.name || 'System (preventive schedule)', reportedByDepartment: reporter?.department,
      source: claimedReport ? 'Housekeeping Report' : source, housekeepingReport: claimedReport, preventive,
      history: [C.entry(req, 'reported', { to: 'Reported', note: urgent ? 'Reported as urgent' : undefined })],
    });
  } catch (e) {
    if (claimedReport) await HousekeepingReport.updateOne({ _id: claimedReport, 'maintenance.requestRef': _id }, { $unset: { 'maintenance.requestRef': 1 } });
    if (e.code === 11000 && e.keyPattern?.idempotencyKey) return { issue: await MaintenanceIssue.findOne({ idempotencyKey: key }), replayed: true };
    throw e;
  }
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: label(issue), newValue: summary(issue) });
  if (urgent) await notifyUrgent(req, issue._id);
  const out = { issue: await MaintenanceIssue.findById(issue._id), replayed: false };
  if (body.roomImpact) { try { const r = await roomImpact.apply(req, out.issue, body.roomImpact); out.issue = r.issue; out.affectedReservations = r.affectedReservations; } catch (e) { out.roomImpactError = e.message; } }
  return out;
}

/* ------------------------------------------------------------------ read */
function buildFilter(req, q) {
  const f = { ...C.visibilityFilter(req) }; const and = [];
  if (q.status) f.status = { $in: String(q.status).split(',') };
  if (q.open === '1' || q.open === 'true') f.status = { $in: OPEN_STATUSES };
  if (q.category) f.category = q.category; if (q.priority) f.priority = q.priority; if (q.source) f.source = q.source;
  if (q.urgent === '1' || q.urgent === 'true') f['urgent.flag'] = true;
  if (q.department) f.department = q.department;
  if (q.room && C.isId(q.room)) f.room = q.room; if (q.equipment && C.isId(q.equipment)) f.equipment = q.equipment;
  if (q.mine === '1' || q.assigned === 'me') f.assignedTo = req.user._id; else if (q.assigned === 'none') f.assignedTo = null; else if (C.isId(q.assigned)) f.assignedTo = q.assigned;
  if (q.holdingRoom === '1') f['roomImpact.state'] = 'Active';
  if (q.from || q.to) { f.reportedAt = {}; if (q.from) f.reportedAt.$gte = new Date(`${q.from}T00:00:00+05:30`); if (q.to) f.reportedAt.$lte = new Date(`${q.to}T23:59:59.999+05:30`); }
  if (q.q) { const rx = new RegExp(escapeRegex(String(q.q).slice(0, 60)), 'i'); and.push({ $or: [{ reference: rx }, { title: rx }, { roomNumber: rx }, { equipmentCode: rx }, { equipmentName: rx }, { location: rx }] }); }
  if (and.length) f.$and = and;
  return f;
}
async function list(req, q) {
  const f = buildFilter(req, q); const limit = Math.min(300, Math.max(1, Number(q.limit) || 100)); const page = Math.max(1, Number(q.page) || 1);
  const [data, total] = await Promise.all([
    MaintenanceIssue.find(f).select('-history -assignments -notes -costHistory -verifications -roomImpactHistory -idempotencyKey').sort({ 'urgent.flag': -1, reportedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    MaintenanceIssue.countDocuments(f)]);
  return { data, total, page, pages: Math.ceil(total / limit) };
}
function actionsFor(req, i, settings) {
  const st = i.status, mine = C.isAssignee(req, i), has = (p) => C.has(req, p), open = isOpen(st);
  const eligible = !settings.verification.eligibleRoles.length || settings.verification.eligibleRoles.includes(req.user.role?.key);
  const self = settings.verification.verifierMustDifferFromTechnician && i.repair?.completedBy && String(i.repair.completedBy) === String(req.user._id);
  const work = mine && has('maintenance.repair.update') && st === 'In Progress';
  return {
    edit: has('maintenance.issue.edit') && open, urgent: has('maintenance.issue.urgent') && open, assign: has('maintenance.issue.assign') && ['Reported', 'Assigned', 'In Progress', 'Reopened'].includes(st),
    start: mine && has('maintenance.repair.update') && ['Assigned', 'Reopened'].includes(st), work, photos: work,
    verify: has('maintenance.repair.verify') && st === 'Awaiting Verification' && eligible && !self, verifyBlockedReason: has('maintenance.repair.verify') && st === 'Awaiting Verification' ? (!eligible ? 'Your role is not on the list of roles that may verify repairs' : self ? 'The technician who completed the repair cannot verify it' : null) : null,
    cost: work || (has('maintenance.repair.verify') && st === 'Awaiting Verification'),
    reopen: has('maintenance.issue.updateStatus') && st === 'Verified', cancel: has('maintenance.issue.updateStatus') && open,
    roomApply: has('maintenance.roomStatus.manage') && !!i.room && open && i.roomImpact?.state !== 'Active',
    roomRelease: has('maintenance.roomStatus.manage') && i.roomImpact?.state === 'Active', roomSync: has('maintenance.roomStatus.manage') && !!i.room,
    faultPhoto: open && (has('maintenance.issue.edit') || has('maintenance.issue.assign') || (has('maintenance.issue.create') && String(i.reportedBy) === String(req.user._id))), note: true,
  };
}
async function detail(req, id) {
  const issue = await C.loadVisible(req, id); const settings = await maintenanceSettings(); const i = issue.toObject();
  const [photos, parts, room, equipment] = await Promise.all([
    Attachment.find({ entityType: 'MaintenanceIssue', entityId: issue._id }).sort({ createdAt: 1 }).select('kind caption mimeType size originalName uploadedBy createdAt').populate('uploadedBy', 'name').lean(),
    MaintenancePartUse.find({ issue: issue._id }).sort({ at: 1 }).lean(),
    issue.room ? Room.findById(issue.room).select('roomNumber status floor').lean() : null,
    issue.equipment ? MaintenanceEquipment.findById(issue.equipment).select('assetCode name category location active').lean() : null]);
  delete i.idempotencyKey;
  return { ...i, photos, parts, roomNow: room, equipmentNow: equipment, actions: actionsFor(req, i, settings), priorities: settings.priorities };
}

/* ------------------------------------------------------------------ edit / urgent / notes */
async function edit(req, id, b) {
  const issue = await C.loadVisible(req, id); if (!isOpen(issue.status)) throw conflict(`A ${issue.status.toLowerCase()} issue cannot be edited`);
  const settings = await maintenanceSettings(); const before = summary(issue); const changes = [];
  if (b.title !== undefined) { issue.title = b.title.trim(); }
  if (b.description !== undefined) issue.description = b.description.trim();
  if (b.location !== undefined) issue.location = b.location.trim();
  if (b.department !== undefined) { if (!DEPARTMENTS.includes(b.department)) throw bad('Unknown department'); issue.department = b.department; }
  if (b.category !== undefined && b.category !== issue.category) { if (!MAINTENANCE_CATEGORIES.includes(b.category)) throw bad('Unknown category'); changes.push(`category ${issue.category} → ${b.category}`); issue.category = b.category; }
  if (b.priority !== undefined && b.priority !== issue.priority) { if (!settings.priorities.includes(b.priority)) throw bad(`Priority must be one of: ${settings.priorities.join(', ')}`); changes.push(`priority ${issue.priority} → ${b.priority}`); issue.priority = b.priority; }
  if (b.room !== undefined || b.equipment !== undefined) {
    const nextRoom = b.room !== undefined ? b.room : issue.room, nextEq = b.equipment !== undefined ? b.equipment : issue.equipment;
    if (issue.roomImpact?.state === 'Active' && String(nextRoom || '') !== String(issue.room || '')) throw conflict('This issue is holding a room. Release the room hold before linking a different room.');
    const { room, equipment } = await resolveLinks({ room: nextRoom || undefined, equipment: nextEq || undefined });
    issue.room = room?._id; issue.roomNumber = room?.roomNumber; issue.equipment = equipment?._id; issue.equipmentCode = equipment?.assetCode; issue.equipmentName = equipment?.name; issue.scope = scopeOf(room, equipment);
    changes.push('room / equipment link');
  }
  issue.history.push(C.entry(req, 'edited', { note: changes.join('; ') || 'details updated' }));
  await issue.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: label(issue), oldValue: before, newValue: summary(issue), note: changes.join('; ') || undefined });
  if (!issue.urgent?.flag && matchesCriteria(settings, issue)) { await setUrgent(req, issue._id, { urgent: true, reason: 'Matched the configured urgency criteria', auto: true }); }
  return MaintenanceIssue.findById(issue._id);
}
async function setUrgent(req, id, { urgent, reason, auto = false }) {
  const issue = await C.loadVisible(req, id); if (!isOpen(issue.status)) throw conflict(`A ${issue.status.toLowerCase()} issue cannot be changed`);
  const settings = await maintenanceSettings();
  if (urgent && settings.urgent.requireReason && !String(reason || '').trim()) throw bad('A reason is required when marking an issue urgent');
  if (!!issue.urgent?.flag === !!urgent) return { issue, unchanged: true };                   // retry-safe no-op
  const set = urgent ? { 'urgent.flag': true, 'urgent.auto': auto, 'urgent.reason': reason?.trim(), 'urgent.markedBy': req.user?._id, 'urgent.markedByName': req.user?.name || 'System', 'urgent.markedAt': new Date(), 'urgent.notifiedAt': null }
    : { 'urgent.flag': false, 'urgent.auto': false, 'urgent.notifiedAt': null };              // cleared: a later re-mark is a new event and notifies again
  const upd = await MaintenanceIssue.findOneAndUpdate({ _id: id, 'urgent.flag': { $ne: !!urgent }, status: { $in: OPEN_STATUSES } }, { $set: set, $push: { history: C.entry(req, urgent ? 'marked-urgent' : 'cleared-urgent', { note: reason }) } }, { new: true });
  if (!upd) return { issue: await MaintenanceIssue.findById(id), unchanged: true };
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} ${urgent ? 'marked urgent' : 'urgent cleared'}`, oldValue: { urgent: !!issue.urgent?.flag }, newValue: { urgent: !!urgent }, note: reason });
  if (urgent) await notifyUrgent(req, issue._id);
  return { issue: await MaintenanceIssue.findById(id), unchanged: false };
}
async function addNote(req, id, text) {
  const issue = await C.loadVisible(req, id);
  const t = String(text || '').trim(); if (!t) throw bad('Write a note first'); if (t.length > 1000) throw bad('Notes can be up to 1000 characters');
  await MaintenanceIssue.updateOne({ _id: issue._id }, { $push: { notes: { at: new Date(), by: req.user._id, byName: req.user.name, text: t }, history: C.entry(req, 'note', { note: t.slice(0, 120) }) } });
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${issue.reference} note`, newValue: { note: t } });
  return MaintenanceIssue.findById(issue._id);
}

/* ------------------------------------------------------------------ assignment */
async function technicians(req) {
  const roles = await Role.find({ permissions: C.TECH_PERMISSION }).select('_id name').lean();
  const users = await User.find({ active: true, role: { $in: roles.map((r) => r._id) } }).populate('role', 'name').sort({ name: 1 }).lean();
  const load = await MaintenanceIssue.aggregate([{ $match: { status: { $in: ['Assigned', 'In Progress', 'Reopened'] }, assignedTo: { $in: users.map((u) => u._id) } } }, { $group: { _id: '$assignedTo', n: { $sum: 1 } } }]);
  const m = new Map(load.map((l) => [String(l._id), l.n]));
  return users.map((u) => ({ _id: u._id, name: u.name, role: u.role?.name, department: u.department, openIssues: m.get(String(u._id)) || 0 }));
}
async function assign(req, id, { userId, note }, { system = false } = {}) {
  const issue = await C.loadVisible(req, id); const tech = await C.assertAssignable(userId);
  const allowed = ['Reported', 'Assigned', 'In Progress', 'Reopened'];
  if (!allowed.includes(issue.status)) throw conflict(`An issue that is ${issue.status.toLowerCase()} cannot be (re)assigned`);
  if (issue.assignedTo && String(issue.assignedTo) === String(tech._id) && ['Assigned', 'In Progress'].includes(issue.status)) throw bad(`${tech.name} is already assigned to this issue`);
  const prev = issue.assignedTo; const reassign = !!prev;
  const upd = await MaintenanceIssue.findOneAndUpdate({ _id: issue._id, status: { $in: allowed }, assignedTo: prev || null },
    { $set: { status: 'Assigned', assignedTo: tech._id, assignedToName: tech.name, assignedAt: new Date(), assignedBy: req.user?._id }, $unset: { 'repair.startedAt': 1, 'repair.startedBy': 1 },
      $push: { assignments: { at: new Date(), by: req.user?._id, byName: req.user?.name || 'System', from: prev, fromName: issue.assignedToName, to: tech._id, toName: tech.name, note },
        history: C.entry(req, reassign ? 'reassigned' : 'assigned', { from: issue.status, to: 'Assigned', note: `${reassign ? `${issue.assignedToName} → ` : ''}${tech.name}${note ? `: ${note}` : ''}` }) } }, { new: true });
  if (!upd) throw C.lostRace();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} ${reassign ? 'reassigned' : 'assigned'}`, oldValue: { assignedTo: issue.assignedToName, status: issue.status }, newValue: { assignedTo: tech.name, status: 'Assigned' }, note });
  const s = await maintenanceSettings();
  if (s.assignment.notifyTechnician) await notify({ type: 'maintenance_assigned', title: `Repair assigned to you: ${issue.reference}`, message: [issue.title, issue.roomNumber && `Room ${issue.roomNumber}`, issue.urgent?.flag && 'URGENT'].filter(Boolean).join(' · '), link: link(issue), severity: issue.urgent?.flag ? 'urgent' : 'info', user: tech._id });
  return upd;
}

/* ------------------------------------------------------------------ repair lifecycle */
async function start(req, id) {
  const issue = await C.loadVisible(req, id); C.assertAssignee(req, issue);
  if (!['Assigned', 'Reopened'].includes(issue.status)) throw conflict(`Work cannot start on an issue that is ${issue.status.toLowerCase()}`);
  const upd = await C.transition(issue._id, ['Assigned', 'Reopened'], { status: 'In Progress', 'repair.startedAt': new Date(), 'repair.startedBy': req.user._id }, { history: C.entry(req, 'started', { from: issue.status, to: 'In Progress' }) }, { assignedTo: req.user._id });
  if (!upd) throw C.lostRace();
  await audit(req, { action: 'status', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} started`, oldValue: { status: issue.status }, newValue: { status: 'In Progress' } });
  return upd;
}
async function complete(req, id, { notes } = {}) {
  const issue = await C.loadVisible(req, id); C.assertAssignee(req, issue);
  if (issue.status !== 'In Progress') throw conflict(`Only work in progress can be marked complete (this issue is ${issue.status.toLowerCase()})`);
  const s = await maintenanceSettings();
  if (s.repair.requireNotes && !String(notes || '').trim()) throw bad('Repair notes are required to complete this repair');
  const count = async (kind) => Attachment.countDocuments({ entityType: 'MaintenanceIssue', entityId: issue._id, kind });
  if (s.repair.requireBeforePhoto && !(await count('before'))) throw bad('Add a before-repair photo first');
  if (s.repair.requireAfterPhoto && !(await count('after'))) throw bad('Add an after-repair photo first');
  if (await MaintenancePartUse.exists({ issue: issue._id, status: 'Pending' })) throw conflict('A spare-parts stock movement is still being posted. Wait a moment and try again.');
  const now = new Date();
  const upd = await C.transition(issue._id, 'In Progress', { status: 'Awaiting Verification', 'repair.completedAt': now, 'repair.completedBy': req.user._id, 'repair.completedByName': req.user.name, 'repair.notes': (notes || '').trim() || undefined, 'verification.state': 'Pending' },
    { history: C.entry(req, 'repair-completed', { from: 'In Progress', to: 'Awaiting Verification', note: (notes || '').trim().slice(0, 200) || undefined }) }, { assignedTo: req.user._id });
  if (!upd) throw C.lostRace();
  await audit(req, { action: 'status', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} repair completed — awaiting manager verification`, oldValue: { status: 'In Progress' }, newValue: { status: 'Awaiting Verification' }, note: notes });
  await notify({ type: 'maintenance_verify', title: `Repair awaiting verification: ${issue.reference}`, message: `${issue.title} · completed by ${req.user.name}`, link: link(issue), severity: 'info', permission: 'maintenance.repair.verify' });
  return upd;                                                  // the room is NOT touched: only manager verification can release it
}
async function assertVerifier(req, issue) {
  const s = await maintenanceSettings();
  if (s.verification.eligibleRoles.length && !s.verification.eligibleRoles.includes(req.user.role?.key)) throw forbidden('Your role is not on the list of roles that may verify repairs');
  if (s.verification.verifierMustDifferFromTechnician && issue.repair?.completedBy && String(issue.repair.completedBy) === String(req.user._id)) throw forbidden('The technician who completed the repair cannot verify it');
}
async function verify(req, id, { notes } = {}) {
  const issue = await C.loadVisible(req, id);
  if (issue.status !== 'Awaiting Verification') throw conflict(`Only a repair that is awaiting verification can be verified (this issue is ${issue.status.toLowerCase()})`);
  await assertVerifier(req, issue);
  const now = new Date(); const note = (notes || '').trim() || undefined;
  const upd = await C.transition(issue._id, 'Awaiting Verification', { status: 'Verified', closedAt: now, verification: { state: 'Verified', by: req.user._id, byName: req.user.name, at: now, notes: note } },
    { verifications: { decision: 'Verified', by: req.user._id, byName: req.user.name, at: now, notes: note }, history: C.entry(req, 'verified', { from: 'Awaiting Verification', to: 'Verified', note }) });
  if (!upd) throw C.lostRace();
  await audit(req, { action: 'approve', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} repair verified`, oldValue: { status: 'Awaiting Verification' }, newValue: { status: 'Verified', cost: upd.cost?.amountMinor }, note });
  const out = { issue: upd, room: null };
  if (upd.preventive?.occurrence) await require('./preventive').onIssueVerified(req, upd);
  if (upd.room) { try { out.room = await roomImpact.release(req, upd, 'Verified', note); } catch (e) { out.room = { restored: false, error: e.message, message: 'The repair is verified but the room could not be put back yet. Use "Sync room status" on the issue to retry.' }; } }
  bus.publish('maintenance.repair.verified', { issueId: String(upd._id), reference: upd.reference, amountMinor: upd.cost?.amountMinor ?? null, currency: upd.cost?.currency || null });   // Phase 12 boundary: nothing is posted to finance here
  if (upd.assignedTo) await notify({ type: 'maintenance_verified', title: `Repair verified: ${upd.reference}`, message: upd.title, link: link(upd), user: upd.assignedTo });
  return out;
}
async function reject(req, id, { notes }) {
  const issue = await C.loadVisible(req, id);
  if (!String(notes || '').trim()) throw bad('Say what is still wrong');
  if (issue.status !== 'Awaiting Verification') throw conflict(`Only a repair that is awaiting verification can be sent back (this issue is ${issue.status.toLowerCase()})`);
  await assertVerifier(req, issue); const now = new Date(); const note = notes.trim();
  const upd = await C.transition(issue._id, 'Awaiting Verification', { status: 'Reopened', verification: { state: 'Rejected', by: req.user._id, byName: req.user.name, at: now, notes: note }, 'repair.completedAt': null }, { verifications: { decision: 'Rejected', by: req.user._id, byName: req.user.name, at: now, notes: note }, history: C.entry(req, 'verification-rejected', { from: 'Awaiting Verification', to: 'Reopened', note }) });
  if (!upd) throw C.lostRace();
  await MaintenanceIssue.updateOne({ _id: issue._id }, { $inc: { reopenCount: 1 } });
  await audit(req, { action: 'reject', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} sent back`, oldValue: { status: 'Awaiting Verification' }, newValue: { status: 'Reopened' }, note });
  if (upd.assignedTo) await notify({ type: 'maintenance_reopened', title: `Repair sent back: ${upd.reference}`, message: note, link: link(upd), severity: 'warning', user: upd.assignedTo });
  return upd;
}
async function reopen(req, id, { reason }) {
  const issue = await C.loadVisible(req, id);
  if (!String(reason || '').trim()) throw bad('A reason is required to reopen an issue');
  if (issue.status !== 'Verified') throw conflict('Only a verified issue can be reopened');
  const upd = await C.transition(issue._id, 'Verified', { status: 'Reopened', 'verification.state': 'None' }, { verifications: { decision: 'Reopened', by: req.user._id, byName: req.user.name, at: new Date(), notes: reason.trim() }, history: C.entry(req, 'reopened', { from: 'Verified', to: 'Reopened', note: reason.trim() }) });
  if (!upd) throw C.lostRace();
  await MaintenanceIssue.updateOne({ _id: issue._id }, { $inc: { reopenCount: 1 }, $unset: { closedAt: 1, 'repair.completedAt': 1 } });
  await audit(req, { action: 'status', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} reopened`, oldValue: { status: 'Verified' }, newValue: { status: 'Reopened' }, note: reason });
  if (upd.assignedTo) await notify({ type: 'maintenance_reopened', title: `Issue reopened: ${upd.reference}`, message: reason.trim(), link: link(upd), severity: 'warning', user: upd.assignedTo });
  return { issue: await MaintenanceIssue.findById(issue._id), warning: issue.room && issue.roomImpact?.roomReleasedAt ? 'The room was already put back into service. Use "Put room on hold" if it should be taken out again.' : undefined };
}
async function cancel(req, id, { reason }) {
  const issue = await C.loadVisible(req, id);
  if (!String(reason || '').trim()) throw bad('A reason is required to cancel an issue');
  if (!isOpen(issue.status)) throw conflict(`A ${issue.status.toLowerCase()} issue cannot be cancelled`);
  const upd = await C.transition(issue._id, OPEN_STATUSES, { status: 'Cancelled', closedAt: new Date() }, { history: C.entry(req, 'cancelled', { from: issue.status, to: 'Cancelled', note: reason.trim() }) });
  if (!upd) throw C.lostRace();
  await audit(req, { action: 'status', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${label(issue)} cancelled`, oldValue: { status: issue.status }, newValue: { status: 'Cancelled' }, note: reason });
  if (upd.preventive?.occurrence) await require('./preventive').onIssueCancelled(req, upd);
  let room = null; if (upd.room) { try { room = await roomImpact.release(req, upd, 'Cancelled', reason.trim()); } catch (e) { room = { restored: false, error: e.message }; } }
  return { issue: upd, room };
}

/* ------------------------------------------------------------------ photos */
const FAULT_KINDS = ['fault'], WORK_KINDS = ['before', 'after'];
async function addPhoto(req, id, { kind, caption, name }) {
  const issue = await C.loadVisible(req, id);
  if (![...FAULT_KINDS, ...WORK_KINDS].includes(kind)) throw bad('Photo kind must be fault, before or after');
  const a = actionsFor(req, issue.toObject(), await maintenanceSettings());
  if (WORK_KINDS.includes(kind)) { if (!a.photos) throw forbidden(issue.status === 'In Progress' ? 'Only the assigned technician can add before / after photos' : 'Before / after photos can be added while the repair is in progress, by the assigned technician'); }
  else if (!a.faultPhoto) throw forbidden('You cannot add photos to this issue');
  if ((await Attachment.countDocuments({ entityType: 'MaintenanceIssue', entityId: issue._id })) >= 20) throw bad('An issue can hold up to 20 photos');
  const mime = storage.validateImage(req.body, String(req.headers['content-type'] || '').split(';')[0]);       // real type from the bytes, size-limited like every other upload
  const key = await storage.store(req.body, mime);
  const att = await Attachment.create({ entityType: 'MaintenanceIssue', entityId: issue._id, kind, caption: (caption || '').slice(0, 120), mimeType: mime, size: req.body.length, storageKey: key, uploadedBy: req.user._id, originalName: String(name || '').slice(0, 80) });
  await MaintenanceIssue.updateOne({ _id: issue._id }, { $push: { history: C.entry(req, 'photo', { note: `${kind} photo` }) } });
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'Attachment', entityId: att._id, entityLabel: `${issue.reference} ${kind} photo`, newValue: { kind, size: att.size } });
  return att;
}
/** Used by GET /files/:id - only people who may see the issue may see its photos. */
async function canViewFile(req, att) {
  const issue = await MaintenanceIssue.findById(att.entityId).select('assignedTo reportedBy department'); return !!issue && C.canView(req, issue);
}
module.exports = { create, list, detail, edit, setUrgent, addNote, technicians, assign, start, complete, verify, reject, reopen, cancel, addPhoto, canViewFile, notifyUrgent, buildFilter, actionsFor, isOpen, label, summary, link, matchesCriteria };
