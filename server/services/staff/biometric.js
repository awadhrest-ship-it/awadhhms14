/**
 * Phase 11.2 biometric / attendance-device INTEGRATION BOUNDARY.
 * The PDF does not say which device is used or how its data reaches the system (Q35), so NOTHING here assumes a vendor, protocol or SDK. What exists:
 *   - an adapter interface: an adapter turns a provider payload into normalised events [{ externalId, at, direction?, raw }] (see registerAdapter). Only a GENERIC JSON / CSV adapter ships.
 *   - a secure push endpoint (POST /api/staff/biometric/ingest) authenticated by a per-device key (stored only as a SHA-256 hash, shown once) and a file import for staff.attendance.import holders.
 *   - validation, duplicate prevention, mapping external IDs to employees, import history, and review of unmatched / ignored events.
 * A real device must be wired to this boundary (or a new adapter written) once the hotel supplies the device / provider details.
 */
const crypto = require('crypto');
const { BiometricDevice, BiometricEvent, BiometricImport, Employee } = require('../../models');
const { audit } = require('../audit');
const { bad, forbidden, notFound, conflict } = require('../../utils/ApiError');
const att = require('./attendance');
const C = require('./core');

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const MAX_EVENTS = 1000; const MAX_AGE_DAYS = 400;

/** Adapter registry. normalize(payload, { format }) -> { events: [...], errors: [{ row, message }] }. Add a vendor adapter here once the device is known. */
const adapters = {};
const registerAdapter = (name, impl) => { adapters[name] = impl; };
const dirOf = (v) => { if (v == null || v === '') return null; const s = String(v).trim().toUpperCase(); if (['IN', 'I', 'CHECKIN', 'CHECK-IN', '0'].includes(s)) return 'IN'; if (['OUT', 'O', 'CHECKOUT', 'CHECK-OUT', '1'].includes(s)) return 'OUT'; return undefined; };
registerAdapter('generic', {
  label: 'Generic JSON / CSV (externalId, timestamp, direction)',
  normalize(payload, { format }) {
    const events = []; const errors = [];
    let rows = [];
    if (format === 'csv') {
      const lines = String(payload).split(/\r?\n/).map((l) => l.trim()).filter(Boolean); const head = lines[0]?.toLowerCase().split(',').map((x) => x.trim()) || [];
      const hasHead = head.includes('timestamp') || head.includes('externalid'); const idx = (n, d) => (hasHead ? head.indexOf(n) : d);
      for (const [i, l] of lines.slice(hasHead ? 1 : 0).entries()) { const c = l.split(',').map((x) => x.trim()); rows.push({ externalId: c[idx('externalid', 0)], timestamp: c[idx('timestamp', 1)], direction: c[idx('direction', 2)], _row: i + (hasHead ? 2 : 1) }); }
    } else rows = (Array.isArray(payload?.events) ? payload.events : Array.isArray(payload) ? payload : []).map((r, i) => ({ externalId: r.externalId ?? r.employeeId ?? r.userId, timestamp: r.timestamp ?? r.at ?? r.time, direction: r.direction ?? r.type, _row: i + 1, _raw: r }));
    for (const r of rows) {
      const externalId = r.externalId == null ? '' : String(r.externalId).trim(); const at = new Date(r.timestamp); const direction = dirOf(r.direction);
      if (!externalId || externalId.length > 64) { errors.push({ row: r._row, message: 'externalId is missing or too long' }); continue; }
      if (Number.isNaN(at.getTime()) || !r.timestamp) { errors.push({ row: r._row, message: 'timestamp is not a valid date-time (use ISO 8601 with a time zone, e.g. 2026-12-04T09:01:00+05:30)' }); continue; }
      if (direction === undefined) { errors.push({ row: r._row, message: 'direction must be IN, OUT or empty' }); continue; }
      events.push({ externalId, at, direction, row: r._row, raw: r._raw || { externalId, timestamp: r.timestamp, direction: r.direction } });
    }
    return { events, errors };
  },
});

/* ---- devices ---- */
const deviceView = (d) => { const o = d.toObject ? d.toObject() : { ...d }; delete o.keyHash; delete o.__v; return o; };
const newKey = () => `bk_${crypto.randomBytes(24).toString('hex')}`;
async function createDevice(req, b) {
  const key = newKey();
  try { const d = await BiometricDevice.create({ name: b.name, deviceCode: b.deviceCode.trim().toUpperCase(), provider: b.provider, location: b.location, notes: b.notes, keyHash: sha(key), keyPrefix: key.slice(0, 7), createdBy: req.user._id });
    await audit(req, { action: 'create', module: 'Staff', entity: 'BiometricDevice', entityId: d._id, entityLabel: `${d.deviceCode} ${d.name}`, newValue: { name: d.name, provider: d.provider } }); return { ...deviceView(d), deviceKey: key, keyNote: 'Shown once. Store it in the device / provider configuration; it cannot be displayed again.' }; }
  catch (e) { if (e.code === 11000) throw conflict('A device with that code already exists'); throw e; }
}
async function rotateKey(req, id) {
  const d = await BiometricDevice.findById(C.needId(id, 'Device')); if (!d) throw notFound('Device not found'); const key = newKey(); d.keyHash = sha(key); d.keyPrefix = key.slice(0, 7); await d.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'BiometricDevice', entityId: d._id, entityLabel: d.deviceCode, note: 'Device key rotated' }); return { ...deviceView(d), deviceKey: key };
}
async function setDeviceActive(req, id, active) { const d = await BiometricDevice.findByIdAndUpdate(C.needId(id, 'Device'), { active }, { new: true }); if (!d) throw notFound('Device not found'); await audit(req, { action: 'status', module: 'Staff', entity: 'BiometricDevice', entityId: d._id, entityLabel: d.deviceCode, newValue: { active } }); return deviceView(d); }
const listDevices = async () => (await BiometricDevice.find().sort({ name: 1 }).lean()).map((d) => { delete d.keyHash; return d; });

/* ---- processing ---- */
async function matchEmployee(externalId) { return Employee.findOne({ biometricIds: externalId }); }
async function applyEvent(ev, emp, req) {
  try { const r = await att.applyPunch(emp, ev.at, ev.direction || undefined, { source: 'Biometric', req }); ev.status = 'Applied'; ev.employee = emp._id; ev.attendance = r.attendance._id; ev.error = undefined; }
  catch (e) { ev.status = 'Ignored'; ev.employee = emp._id; ev.error = e.message; }
  await ev.save(); return ev.status;
}
async function processEvents(events, errors, { device, source, adapter, fileName, req }) {
  if (events.length > MAX_EVENTS) throw bad(`At most ${MAX_EVENTS} events per import`);
  const counts = { received: events.length + errors.length, applied: 0, duplicates: 0, unmatched: 0, invalid: errors.length }; const rowErrors = errors.slice(0, 100);
  const batch = await BiometricImport.create({ device: device?._id, source, adapter, fileName, counts, rowErrors, importedBy: req?.user?._id });
  const now = Date.now(); const sorted = [...events].sort((a, b) => a.at - b.at);
  for (const e of sorted) {
    if (e.at.getTime() > now + 5 * 60000) { counts.invalid += 1; if (rowErrors.length < 100) rowErrors.push({ row: e.row, message: 'timestamp is in the future' }); continue; }
    if (now - e.at.getTime() > MAX_AGE_DAYS * 864e5) { counts.invalid += 1; if (rowErrors.length < 100) rowErrors.push({ row: e.row, message: `timestamp is older than ${MAX_AGE_DAYS} days` }); continue; }
    const eventKey = sha(`${device?._id || 'file'}|${e.externalId}|${e.at.toISOString()}|${e.direction || ''}`); let ev;
    try { ev = await BiometricEvent.create({ device: device?._id, batch: batch._id, externalId: e.externalId, at: e.at, direction: e.direction, eventKey, status: 'Unmatched', raw: e.raw }); }
    catch (x) { if (x.code === 11000) { counts.duplicates += 1; continue; } throw x; }
    const emp = await matchEmployee(e.externalId);
    if (!emp) { ev.error = 'No employee is mapped to this device ID'; await ev.save(); counts.unmatched += 1; continue; }
    if (emp.employmentStatus !== 'Active') { ev.status = 'Ignored'; ev.employee = emp._id; ev.error = 'Employee is not active'; await ev.save(); continue; }
    if ((await applyEvent(ev, emp, req)) === 'Applied') counts.applied += 1;
  }
  batch.counts = counts; batch.rowErrors = rowErrors; await batch.save(); return batch.toObject();
}
async function ingest(deviceKey, body) {                                          // called WITHOUT a user session: authenticated by device key only
  if (!deviceKey || typeof deviceKey !== 'string' || deviceKey.length > 100) throw Object.assign(new Error('Device key required'), { status: 401 });
  const d = await BiometricDevice.findOne({ keyHash: sha(deviceKey), active: true }).select('+keyHash'); if (!d) throw Object.assign(new Error('Unknown or disabled device'), { status: 401 });
  const a = adapters[body?.adapter || 'generic']; if (!a) throw bad('Unknown adapter'); const { events, errors } = a.normalize(body, { format: 'json' });
  d.lastSeenAt = new Date(); await BiometricDevice.updateOne({ _id: d._id }, { lastSeenAt: d.lastSeenAt });
  const b = await processEvents(events, errors, { device: d, source: 'device-push', adapter: body?.adapter || 'generic' }); return { importId: b._id, counts: b.counts, errors: b.rowErrors };
}
async function importFile(req, { text, format, deviceId, adapter = 'generic', fileName }) {
  const a = adapters[adapter]; if (!a) throw bad('Unknown adapter'); let payload = text; if (format === 'json') { try { payload = JSON.parse(text); } catch { throw bad('The file is not valid JSON'); } }
  const device = deviceId ? await BiometricDevice.findById(C.needId(deviceId, 'Device')) : null; if (deviceId && !device) throw notFound('Device not found');
  const { events, errors } = a.normalize(payload, { format }); if (!events.length && !errors.length) throw bad('The file contains no events');
  const b = await processEvents(events, errors, { device, source: 'file', adapter, fileName, req });
  await audit(req, { action: 'create', module: 'Staff', entity: 'BiometricImport', entityId: b._id, entityLabel: fileName || 'attendance import', newValue: b.counts }); return b;
}
async function listEvents(req, q) {
  const { page, limit, skip } = C.pageArgs(q, 50); const f = {}; if (q.status) f.status = q.status; if (q.batch && C.isId(q.batch)) f.batch = q.batch;
  const [rows, total] = await Promise.all([BiometricEvent.find(f).select('-raw').populate('employee', 'fullName employeeCode').populate('device', 'name deviceCode').sort({ at: -1 }).skip(skip).limit(limit).lean(), BiometricEvent.countDocuments(f)]); return C.pageOut(rows, total, page, limit);
}
async function listImports(req, q) { const { page, limit, skip } = C.pageArgs(q, 25); const [rows, total] = await Promise.all([BiometricImport.find().populate('device', 'name deviceCode').populate('importedBy', 'name').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), BiometricImport.countDocuments()]); return C.pageOut(rows, total, page, limit); }
/** Manual review of an Unmatched / Ignored event: assign it to an employee (optionally remember the device ID for next time) or dismiss it. */
async function resolve(req, id, b) {
  const ev = await BiometricEvent.findOne({ _id: C.needId(id, 'Event'), status: { $in: ['Unmatched', 'Ignored'] } }); if (!ev) throw notFound('Event not found or already handled');
  if (b.action === 'ignore') { if (!b.note || b.note.trim().length < 3) throw bad('A note is required to dismiss an event'); ev.status = 'Ignored'; ev.error = `Dismissed: ${b.note.trim()}`; ev.resolvedBy = req.user._id; ev.resolvedAt = new Date(); await ev.save(); await audit(req, { action: 'update', module: 'Staff', entity: 'BiometricEvent', entityId: ev._id, entityLabel: ev.externalId, note: b.note }); return ev.toObject(); }
  const emp = await C.loadEmployee(req, b.employeeId, { perm: 'staff.attendance.import' }); if (emp.employmentStatus !== 'Active') throw bad('That employee is not active');
  if (b.mapId) { if (!C.has(req, 'staff.employee.edit')) throw forbidden('Saving the device ID on the employee needs "Edit employee records"'); const other = await Employee.findOne({ biometricIds: ev.externalId, _id: { $ne: emp._id } }); if (other) throw conflict(`ID already mapped to ${other.fullName}`); await Employee.updateOne({ _id: emp._id }, { $addToSet: { biometricIds: ev.externalId } }); }
  ev.resolvedBy = req.user._id; ev.resolvedAt = new Date(); const st = await applyEvent(ev, emp, req);
  await audit(req, { action: 'update', module: 'Staff', entity: 'BiometricEvent', entityId: ev._id, entityLabel: `${ev.externalId} -> ${emp.employeeCode}`, newValue: { status: st, mapped: !!b.mapId } }); return ev.toObject();
}
/** After device IDs were mapped, re-run the still-unmatched events (oldest first). */
async function reprocess(req) {
  let applied = 0; for (const ev of await BiometricEvent.find({ status: 'Unmatched' }).sort({ at: 1 }).limit(2000)) { const emp = await matchEmployee(ev.externalId); if (!emp || emp.employmentStatus !== 'Active') continue; ev.resolvedBy = req.user._id; ev.resolvedAt = new Date(); if ((await applyEvent(ev, emp, req)) === 'Applied') applied += 1; }
  await audit(req, { action: 'update', module: 'Staff', entity: 'BiometricEvent', entityLabel: 'reprocess unmatched', newValue: { applied } }); return { applied };
}
const info = () => ({ adapters: Object.entries(adapters).map(([k, v]) => ({ key: k, label: v.label })), maxEventsPerImport: MAX_EVENTS,
  status: 'No physical device or vendor is connected. The hotel must supply the device model / provider and how its data is exported (push, file or API) before a live integration can be built.',
  ingest: { method: 'POST', path: '/api/staff/biometric/ingest', headers: { 'X-Device-Key': '<device key>', 'Content-Type': 'application/json' }, body: { events: [{ externalId: '1001', timestamp: '2026-12-04T09:01:00+05:30', direction: 'IN' }] } } });
module.exports = { registerAdapter, createDevice, rotateKey, setDeviceActive, listDevices, ingest, importFile, listEvents, listImports, resolve, reprocess, info, adapters };
