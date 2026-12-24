const { z } = require('zod');
const { MAINTENANCE_CATEGORIES, ALL } = require('../config/permissions');
const { FREQUENCY_UNITS, ROOM_IMPACT_STATUSES } = require('../models/maintenance');
const { Property, Role } = require('../models');
const { maintenanceSettings, MAINTENANCE_DEFAULTS } = require('../services/settings');
const { audit } = require('../services/audit');
const { wrap, parse } = require('../utils/wrap');
const { bad } = require('../utils/ApiError');
const issues = require('../services/maintenance/issues');
const repair = require('../services/maintenance/repair');
const roomImpact = require('../services/maintenance/roomImpact');
const equipment = require('../services/maintenance/equipment');
const preventive = require('../services/maintenance/preventive');
const reports = require('../services/maintenance/reports');
const C = require('../services/maintenance/core');

const ok = (res, data, extra = {}, status = 200) => res.status(status).json({ success: true, data, ...extra });
const oid = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid id');
const clientKey = (req) => req.headers['idempotency-key'] || req.body?.clientKey;
const text = (n) => z.string().trim().max(n);

const issueSchema = z.object({
  title: z.string().trim().min(3).max(120), description: text(2000).optional(), category: z.enum(MAINTENANCE_CATEGORIES), priority: z.string().trim().max(30).optional(),
  urgent: z.boolean().optional(), urgentReason: text(300).optional(), department: z.string().trim().max(40).optional(), location: text(120).optional(),
  room: oid.optional(), equipment: oid.optional(), housekeepingReport: oid.optional(), clientKey: z.string().min(8).max(100).optional(),
  roomImpact: z.object({ status: z.enum(ROOM_IMPACT_STATUSES), reason: text(200).min(3) }).optional(),
}).strict();

exports.overview = wrap(async (req, res) => ok(res, await reports.overview(req)));
exports.listIssues = wrap(async (req, res) => { const r = await issues.list(req, req.query); ok(res, r.data, { total: r.total, page: r.page, pages: r.pages }); });
exports.createIssue = wrap(async (req, res) => {
  const b = parse(issueSchema, req.body); b.clientKey = clientKey(req);
  const r = await issues.create(req, b); ok(res, r.issue, { replayed: r.replayed, roomImpactError: r.roomImpactError, affectedReservations: r.affectedReservations }, r.replayed ? 200 : 201);
});
exports.getIssue = wrap(async (req, res) => ok(res, await issues.detail(req, req.params.id)));
exports.editIssue = wrap(async (req, res) => {
  const b = parse(z.object({ title: z.string().trim().min(3).max(120), description: text(2000), category: z.enum(MAINTENANCE_CATEGORIES), priority: z.string().trim().max(30), location: text(120), department: z.string().trim().max(40), room: oid.nullable(), equipment: oid.nullable() }).partial().strict(), req.body);
  ok(res, await issues.edit(req, req.params.id, b));
});
exports.setUrgent = wrap(async (req, res) => { const b = parse(z.object({ urgent: z.boolean(), reason: text(300).optional() }), req.body); const r = await issues.setUrgent(req, req.params.id, b); ok(res, r.issue, { unchanged: r.unchanged }); });
exports.addNote = wrap(async (req, res) => ok(res, await issues.addNote(req, req.params.id, req.body?.text)));
exports.technicians = wrap(async (req, res) => ok(res, await issues.technicians(req)));
exports.assign = wrap(async (req, res) => ok(res, await issues.assign(req, req.params.id, parse(z.object({ userId: oid, note: text(300).optional() }), req.body))));
exports.start = wrap(async (req, res) => ok(res, await issues.start(req, req.params.id)));
exports.complete = wrap(async (req, res) => ok(res, await issues.complete(req, req.params.id, parse(z.object({ notes: text(2000).optional() }), req.body || {}))));
exports.verify = wrap(async (req, res) => { const r = await issues.verify(req, req.params.id, parse(z.object({ notes: text(500).optional() }), req.body || {})); ok(res, r.issue, { room: r.room }); });
exports.reject = wrap(async (req, res) => ok(res, await issues.reject(req, req.params.id, parse(z.object({ notes: text(500) }), req.body || {}))));
exports.reopen = wrap(async (req, res) => { const r = await issues.reopen(req, req.params.id, parse(z.object({ reason: text(500) }), req.body || {})); ok(res, r.issue, { warning: r.warning }); });
exports.cancel = wrap(async (req, res) => { const r = await issues.cancel(req, req.params.id, parse(z.object({ reason: text(500) }), req.body || {})); ok(res, r.issue, { room: r.room }); });
exports.addPhoto = wrap(async (req, res) => ok(res, await issues.addPhoto(req, req.params.id, { kind: String(req.query.kind || ''), caption: String(req.query.caption || ''), name: req.query.name }), {}, 201));

exports.partsPick = wrap(async (req, res) => ok(res, await repair.pickList(req)));
exports.listParts = wrap(async (req, res) => ok(res, await repair.listParts(req, req.params.id)));
exports.usePart = wrap(async (req, res) => {
  const b = parse(z.object({ item: oid, quantity: z.coerce.number().positive().max(1e6), unit: z.string().trim().max(20).optional(), notes: text(200).optional(), clientKey: z.string().min(8).max(100).optional() }).strict(), req.body); b.clientKey = clientKey(req);
  const r = await repair.usePart(req, req.params.id, b); ok(res, r.use, { replayed: r.replayed }, r.replayed ? 200 : 201);
});
exports.setCost = wrap(async (req, res) => ok(res, await repair.setCost(req, req.params.id, parse(z.object({ amount: z.union([z.number(), z.string()]), description: text(300).optional() }), req.body))));

const roomBody = z.object({ status: z.enum(ROOM_IMPACT_STATUSES), reason: text(200).min(3) });
exports.roomApply = wrap(async (req, res) => { const issue = await C.loadVisible(req, req.params.id); const r = await roomImpact.apply(req, issue, parse(roomBody, req.body)); ok(res, r.issue, { warning: r.warning, affectedReservations: r.affectedReservations }); });
exports.roomRelease = wrap(async (req, res) => {
  const issue = await C.loadVisible(req, req.params.id); const b = parse(z.object({ reason: text(300).min(3) }), req.body);
  if (issue.roomImpact?.state !== 'Active') throw bad('This issue is not holding the room');
  const room = await roomImpact.release(req, issue, 'Manual', b.reason); ok(res, await C.loadVisible(req, req.params.id), { room });
});
exports.roomSync = wrap(async (req, res) => { const issue = await C.loadVisible(req, req.params.id); ok(res, await roomImpact.reconcile(req, issue.room)); });
exports.roomHistory = wrap(async (req, res) => ok(res, await roomImpact.roomHistory(C.needId(req.params.roomId, 'Room'))));

exports.listEquipment = wrap(async (req, res) => ok(res, await equipment.list(req, req.query)));
const eqSchema = z.object({ assetCode: z.string().trim().min(1).max(30), name: z.string().trim().min(2).max(120), category: z.enum(MAINTENANCE_CATEGORIES), department: text(40).optional(), location: text(120).optional(), room: oid.nullable().optional(),
  description: text(1000).optional(), manufacturer: text(80).optional(), model: text(80).optional(), serialNumber: text(80).optional(), installedOn: z.string().optional().nullable(), notes: text(1000).optional() }).strict();
exports.createEquipment = wrap(async (req, res) => ok(res, await equipment.create(req, parse(eqSchema, req.body)), {}, 201));
exports.getEquipment = wrap(async (req, res) => ok(res, await equipment.detail(req, req.params.id)));
exports.updateEquipment = wrap(async (req, res) => ok(res, await equipment.update(req, req.params.id, parse(eqSchema.partial().strict(), req.body))));
exports.equipmentActive = (active) => wrap(async (req, res) => ok(res, await equipment.setActive(req, req.params.id, active, parse(z.object({ reason: text(300).optional() }), req.body || {}).reason)));

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable();
const schedSchema = z.object({ title: z.string().trim().min(3).max(120), equipment: oid, description: text(2000).optional(), notes: text(1000).optional(), basis: z.enum(['dueDate', 'completionDate']).optional(),
  frequency: z.object({ unit: z.enum(FREQUENCY_UNITS).nullable().optional(), every: z.number().int().nullable().optional() }).nullable().optional(), firstDueDate: dateStr.optional(), nextDueDate: dateStr.optional(), assignedTo: oid.nullable().optional(), priority: text(30).nullable().optional() }).strict();
exports.listSchedules = wrap(async (req, res) => ok(res, await preventive.list(req, req.query)));
exports.createSchedule = wrap(async (req, res) => ok(res, await preventive.create(req, parse(schedSchema, req.body)), {}, 201));
exports.getSchedule = wrap(async (req, res) => ok(res, await preventive.detail(req.params.id)));
exports.updateSchedule = wrap(async (req, res) => ok(res, await preventive.update(req, req.params.id, parse(schedSchema.partial().strict(), req.body))));
exports.scheduleActive = (active) => wrap(async (req, res) => ok(res, await preventive.setActive(req, req.params.id, active, parse(z.object({ reason: text(300).optional() }), req.body || {}).reason)));
exports.generate = wrap(async (req, res) => { const r = await preventive.generate(req, req.params.id); ok(res, r.issue, { occurrence: r.occurrence, replayed: r.replayed }, r.replayed ? 200 : 201); });
exports.generateDue = wrap(async (req, res) => ok(res, await preventive.generateDue(req)));
exports.skip = wrap(async (req, res) => ok(res, await preventive.skip(req, req.params.id, parse(z.object({ reason: text(300) }), req.body || {}).reason)));
exports.due = wrap(async (_req, res) => ok(res, await preventive.due()));

exports.repairCosts = wrap(async (req, res) => ok(res, await reports.repairCosts(req, req.query)));
exports.getSettings = wrap(async (_req, res) => ok(res, await maintenanceSettings(), { defaults: MAINTENANCE_DEFAULTS, categories: MAINTENANCE_CATEGORIES, roles: (await Role.find().select('key name').sort({ name: 1 }).lean()) }));
exports.saveSettings = wrap(async (req, res) => {
  const list = z.array(z.string().trim().min(1).max(40)).max(30);
  const b = parse(z.object({
    priorities: list.min(2).optional(), defaultPriority: z.string().optional(),
    urgent: z.object({ criteria: z.object({ enabled: z.boolean(), priorities: list, categories: z.array(z.enum(MAINTENANCE_CATEGORIES)) }).partial().optional(), recipients: z.object({ roles: list, users: z.array(oid) }).partial().optional(), fallbackPermission: z.string().optional(), requireReason: z.boolean().optional() }).partial().optional(),
    assignment: z.object({ notifyTechnician: z.boolean() }).partial().optional(), repair: z.object({ requireBeforePhoto: z.boolean(), requireAfterPhoto: z.boolean(), requireNotes: z.boolean() }).partial().optional(),
    verification: z.object({ eligibleRoles: list, verifierMustDifferFromTechnician: z.boolean() }).partial().optional(), preventive: z.object({ upcomingDays: z.number().int().min(1).max(365), autoGenerate: z.boolean(), defaultPriority: z.string().nullable() }).partial().optional(),
  }).strict(), req.body);
  const cur = await maintenanceSettings(); const next = { ...cur };
  for (const k of Object.keys(b)) next[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? { ...cur[k], ...b[k] } : b[k];
  if (b.urgent) { next.urgent = { ...cur.urgent, ...b.urgent, criteria: { ...cur.urgent.criteria, ...(b.urgent.criteria || {}) }, recipients: { ...cur.urgent.recipients, ...(b.urgent.recipients || {}) } }; }
  if (!next.priorities.includes(next.defaultPriority)) throw bad('The default priority must be one of the priority levels');
  const badP = [...next.urgent.criteria.priorities, ...(next.preventive.defaultPriority ? [next.preventive.defaultPriority] : [])].filter((p) => !next.priorities.includes(p)); if (badP.length) throw bad(`Not a priority level: ${badP.join(', ')}`);
  if (!ALL.includes(next.urgent.fallbackPermission)) throw bad('Unknown fallback permission');
  const prop = await Property.findOne(); const before = prop.settings?.maintenance;
  prop.set('settings.maintenance', next); prop.markModified('settings'); await prop.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'Property', entityId: prop._id, entityLabel: 'Maintenance settings', oldValue: before, newValue: next });
  ok(res, await maintenanceSettings());
});
exports.meta = wrap(async (_req, res) => { const s = await maintenanceSettings(); ok(res, { categories: MAINTENANCE_CATEGORIES, priorities: s.priorities, defaultPriority: s.defaultPriority, urgentCriteriaEnabled: !!s.urgent.criteria.enabled, urgentRequiresReason: !!s.urgent.requireReason, upcomingDays: s.preventive.upcomingDays, frequencyUnits: FREQUENCY_UNITS, roomImpactStatuses: ROOM_IMPACT_STATUSES }); });
