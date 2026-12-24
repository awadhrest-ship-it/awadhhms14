/**
 * Module 10.4 - Preventive maintenance. Everything here is configuration the hotel enters: no equipment, interval or procedure is ever invented.
 * A schedule with no valid frequency or next due date is saved but inert. Generating work is idempotent: (schedule, due date) is unique, so the same
 * occurrence can never be generated twice - by two clicks, a retry, or the optional auto-generator.
 */
const { PreventiveSchedule, PreventiveOccurrence, MaintenanceEquipment, MaintenanceIssue, User } = require('../../models');
const { FREQUENCY_UNITS } = require('../../models/maintenance');
const { maintenanceSettings } = require('../settings');
const { audit } = require('../audit');
const { Counter } = require('../../models');
const C = require('./core');
const { toDate, addDays } = require('../../utils/dates');
const { bad, conflict, notFound } = require('../../utils/ApiError');

const validFreq = (f) => !!f && FREQUENCY_UNITS.includes(f.unit) && Number.isInteger(f.every) && f.every >= 1 && f.every <= 365;
const addMonths = (d, n) => { const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)); const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d.getUTCDate(), last))); };
/** anchor + k intervals (counted from the anchor, so a 31st never drifts to the 28th). */
function nth(anchor, f, k) {
  if (f.unit === 'day') return addDays(anchor, f.every * k); if (f.unit === 'week') return addDays(anchor, 7 * f.every * k);
  return addMonths(anchor, (f.unit === 'month' ? f.every : 12 * f.every) * k);
}
/** Next due date after finishing an occurrence. dueDate basis: the first date in the series strictly after both the due date and the completion date
 *  (missed intervals are not back-filled); completionDate basis: completion + interval. */
function nextDue(schedule, dueDate, completedOn) {
  const f = schedule.frequency; if (!validFreq(f)) return null;
  if (schedule.basis === 'completionDate') return nth(completedOn, f, 1);
  const anchor = schedule.anchorDate || schedule.firstDueDate || dueDate; const floor = Math.max(dueDate.getTime(), completedOn.getTime());
  for (let k = 1; k < 5000; k += 1) { const d = nth(anchor, f, k); if (d.getTime() > floor) return d; }
  return null;
}
const eligibility = (s, eq) => (!s.active ? 'The schedule is inactive' : !validFreq(s.frequency) ? 'The schedule has no valid frequency' : !s.nextDueDate ? 'The schedule has no next due date' : !eq || !eq.active ? 'The equipment is inactive' : null);

async function parse(b, doc) {
  const set = {};
  if (b.title !== undefined) set.title = b.title.trim();
  if (b.description !== undefined) set.description = b.description.trim();
  if (b.notes !== undefined) set.notes = b.notes.trim();
  if (b.basis !== undefined) set.basis = b.basis;
  if (b.frequency !== undefined) {
    if (b.frequency === null || (b.frequency.unit == null && b.frequency.every == null)) set.frequency = undefined;
    else { if (!validFreq(b.frequency)) throw bad(`Frequency needs a unit (${FREQUENCY_UNITS.join(', ')}) and a whole number of 1 to 365`); set.frequency = { unit: b.frequency.unit, every: b.frequency.every }; }
  }
  const d = (v) => (v ? toDate(v) : undefined);
  if (b.firstDueDate !== undefined) set.firstDueDate = d(b.firstDueDate);
  if (b.nextDueDate !== undefined) set.nextDueDate = d(b.nextDueDate);
  if (b.priority !== undefined) { if (b.priority) { const s = await maintenanceSettings(); if (!s.priorities.includes(b.priority)) throw bad(`Priority must be one of: ${s.priorities.join(', ')}`); } set.priority = b.priority || undefined; }
  if (b.assignedTo !== undefined) {
    if (!b.assignedTo) { set.assignedTo = undefined; set.assignedToName = undefined; }
    else { const u = await C.assertAssignable(b.assignedTo); set.assignedTo = u._id; set.assignedToName = u.name; }
  }
  return set;
}
async function create(req, b) {
  const eq = await MaintenanceEquipment.findById(C.needId(b.equipment, 'Equipment')); if (!eq || !eq.active) throw bad('Choose active registered equipment');
  const set = await parse(b);
  const s = new PreventiveSchedule({ ...set, scheduleNumber: await Counter.next('PM', 4), equipment: eq._id, equipmentCode: eq.assetCode, equipmentName: eq.name, createdBy: req.user._id, createdByName: req.user.name });
  if (!s.nextDueDate && s.firstDueDate) s.nextDueDate = s.firstDueDate;
  s.anchorDate = s.firstDueDate || s.nextDueDate;
  s.history.push(C.entry(req, 'created', { note: eligibility(s, eq) ? `Saved but inactive for generation: ${eligibility(s, eq)}` : undefined }));
  await s.save();
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'PreventiveSchedule', entityId: s._id, entityLabel: `${s.scheduleNumber} ${s.title}`, newValue: s });
  return s;
}
async function update(req, id, b) {
  C.needId(id, 'Schedule'); const s = await PreventiveSchedule.findById(id); if (!s) throw notFound('Schedule not found');
  const before = s.toObject(); const set = await parse(b, s);
  if (b.equipment !== undefined && String(b.equipment) !== String(s.equipment)) throw bad('A schedule cannot be moved to other equipment; create a new schedule');
  const openOcc = await PreventiveOccurrence.exists({ schedule: s._id, status: 'Open' });
  if (openOcc && (b.nextDueDate !== undefined || b.frequency !== undefined)) throw conflict('Work for the current due date has been generated and is not finished. Finish or cancel it before changing the frequency or due date.');
  Object.assign(s, set);
  if (b.nextDueDate !== undefined || b.frequency !== undefined || b.firstDueDate !== undefined) s.anchorDate = (b.nextDueDate !== undefined ? set.nextDueDate : null) || s.firstDueDate || s.nextDueDate;   // a manual reschedule restarts the series from that date
  s.updatedBy = req.user._id; s.history.push(C.entry(req, 'edited')); await s.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'PreventiveSchedule', entityId: s._id, entityLabel: `${s.scheduleNumber} ${s.title}`, oldValue: before, newValue: s });
  return s;
}
async function setActive(req, id, active, reason) {
  C.needId(id, 'Schedule'); const s = await PreventiveSchedule.findById(id); if (!s) throw notFound('Schedule not found');
  if (!active && !String(reason || '').trim()) throw bad('A reason is required to deactivate a schedule');
  if (s.active === active) return s;
  s.active = active; s.deactivatedReason = active ? undefined : reason.trim(); s.deactivatedAt = active ? undefined : new Date(); s.history.push(C.entry(req, active ? 'activated' : 'deactivated', { note: reason })); await s.save();
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'PreventiveSchedule', entityId: s._id, entityLabel: `${s.scheduleNumber} ${active ? 'activated' : 'deactivated'}`, oldValue: { active: !active }, newValue: { active }, note: reason });
  return s;
}

/** Create the work item for the schedule's CURRENT due date (idempotent). */
async function generate(req, id) {
  C.needId(id, 'Schedule'); const s = await PreventiveSchedule.findById(id); if (!s) throw notFound('Schedule not found');
  const eq = await MaintenanceEquipment.findById(s.equipment); const why = eligibility(s, eq); if (why) throw conflict(`No work was generated: ${why}`);
  if (s.nextDueDate > C.hotelToday()) throw conflict(`Not due yet (due ${s.nextDueDate.toISOString().slice(0, 10)})`);
  const dueDate = s.nextDueDate; let occ = await PreventiveOccurrence.findOne({ schedule: s._id, dueDate });
  if (occ && occ.status === 'Completed') throw conflict('That occurrence is already completed');
  if (occ && occ.status === 'Open' && occ.issue) return { occurrence: occ, issue: await MaintenanceIssue.findById(occ.issue), replayed: true };
  if (!occ) {
    try { occ = await PreventiveOccurrence.create({ schedule: s._id, scheduleNumber: s.scheduleNumber, dueDate, generatedBy: req.user?._id, generatedByName: req.user?.name || 'System (auto-generate)', auto: !req.user, history: [C.entry(req, 'generated')] }); }
    catch (e) { if (e.code === 11000) { occ = await PreventiveOccurrence.findOne({ schedule: s._id, dueDate }); if (occ?.issue && occ.status === 'Open') return { occurrence: occ, issue: await MaintenanceIssue.findById(occ.issue), replayed: true }; } else throw e; }
  } else if (occ.status === 'Cancelled') {                       // its work was cancelled: a manager may generate it again for the same date
    const r = await PreventiveOccurrence.findOneAndUpdate({ _id: occ._id, status: 'Cancelled' }, { $set: { status: 'Open' }, $inc: { attempts: 1 }, $push: { history: C.entry(req, 'regenerated') } }, { new: true }); if (!r) throw C.lostRace('This occurrence'); occ = r;
  }
  const settings = await maintenanceSettings();
  const { issue } = await require('./issues').create(req, {
    title: `Preventive: ${s.title}`, category: eq.category, priority: s.priority || settings.preventive.defaultPriority || settings.defaultPriority, room: eq.room || undefined, equipment: eq._id, location: eq.location,
    description: [s.description, `Scheduled for ${dueDate.toISOString().slice(0, 10)} (${s.scheduleNumber}).`].filter(Boolean).join('\n\n'), department: eq.department,
  }, { internal: true, source: 'Preventive', idempotencyKey: `pm:${occ._id}:${occ.attempts}`, preventive: { schedule: s._id, occurrence: occ._id, dueDate } });
  occ.issue = issue._id; occ.issueReference = issue.reference; await occ.save();
  let out = issue;
  if (s.assignedTo) { try { out = await require('./issues').assign({ user: req.user || null, permissions: new Set(['maintenance.issue.viewAll']), ip: req.ip, headers: req.headers }, issue._id, { userId: s.assignedTo, note: `Default technician of ${s.scheduleNumber}` }); } catch { /* unassigned: a manager assigns it */ } }
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'PreventiveOccurrence', entityId: occ._id, entityLabel: `${s.scheduleNumber} due ${dueDate.toISOString().slice(0, 10)} → ${issue.reference}`, newValue: { issue: issue.reference } });
  return { occurrence: occ, issue: out, replayed: false };
}
async function generateDue(req) {
  const today = C.hotelToday(); const res = { generated: [], skipped: [] };
  for (const s of await PreventiveSchedule.find({ active: true, nextDueDate: { $lte: today } })) {
    try { const r = await generate(req, s._id); (r.replayed ? res.skipped : res.generated).push({ schedule: s.scheduleNumber, issue: r.issue?.reference, reason: r.replayed ? 'already generated' : undefined }); }
    catch (e) { res.skipped.push({ schedule: s.scheduleNumber, reason: e.message }); }
  }
  return res;
}
/** Optional safe auto-generator (off unless settings.preventive.autoGenerate): the same idempotent code path, run by the server's timer. */
async function sweep() { if (!(await maintenanceSettings()).preventive.autoGenerate) return null; return generateDue({ user: null, permissions: new Set() }); }

async function skip(req, id, reason) {
  C.needId(id, 'Schedule'); const s = await PreventiveSchedule.findById(id); if (!s) throw notFound('Schedule not found');
  if (!String(reason || '').trim()) throw bad('A reason is required to skip an occurrence');
  if (!s.nextDueDate || !validFreq(s.frequency)) throw conflict('Nothing to skip: the schedule has no valid frequency or next due date');
  if (await PreventiveOccurrence.exists({ schedule: s._id, dueDate: s.nextDueDate, status: 'Open' })) throw conflict('Work was generated for this date. Cancel that work item instead.');
  const next = nextDue(s, s.nextDueDate, s.nextDueDate); const dueDate = s.nextDueDate;
  await PreventiveOccurrence.updateOne({ schedule: s._id, dueDate }, { $setOnInsert: { scheduleNumber: s.scheduleNumber }, $set: { status: 'Skipped', skipReason: reason.trim(), nextDueAfter: next }, $push: { history: C.entry(req, 'skipped', { note: reason.trim() }) } }, { upsert: true });
  const r = await PreventiveSchedule.updateOne({ _id: s._id, nextDueDate: dueDate }, { $set: { nextDueDate: next }, $push: { history: C.entry(req, 'skipped', { note: `${dueDate.toISOString().slice(0, 10)}: ${reason.trim()}` }) } });
  if (!r.modifiedCount) throw C.lostRace('This schedule');
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'PreventiveSchedule', entityId: s._id, entityLabel: `${s.scheduleNumber} occurrence ${dueDate.toISOString().slice(0, 10)} skipped`, oldValue: { nextDueDate: dueDate }, newValue: { nextDueDate: next }, note: reason });
  return PreventiveSchedule.findById(s._id);
}

/** Called when the work item is verified: record completion against the schedule and advance the due date - exactly once. */
async function onIssueVerified(req, issue) {
  const occ = await PreventiveOccurrence.findById(issue.preventive.occurrence); if (!occ) return;
  const s = await PreventiveSchedule.findById(occ.schedule); if (!s) return;
  const completedOn = toDate(issue.repair?.completedAt || new Date()); const next = nextDue(s, occ.dueDate, completedOn);
  const claimed = await PreventiveOccurrence.findOneAndUpdate({ _id: occ._id, status: 'Open' }, { $set: { status: 'Completed', completedAt: issue.repair?.completedAt || new Date(), verifiedBy: req.user?._id, verifiedByName: req.user?.name, completionNotes: issue.repair?.notes, nextDueAfter: next }, $push: { history: C.entry(req, 'completed') } });
  if (!claimed) return;                                                                          // already recorded (retry)
  await PreventiveSchedule.updateOne({ _id: s._id, nextDueDate: occ.dueDate }, { $set: { nextDueDate: next || null, lastCompletedAt: new Date(), lastCompletedFor: occ.dueDate }, $inc: { completedCount: 1 }, $push: { history: C.entry(req, 'completed', { note: `${occ.dueDate.toISOString().slice(0, 10)} done${next ? `; next due ${next.toISOString().slice(0, 10)}` : '; no next date (no valid frequency)'}` }) } });
  await audit(req, { action: 'update', module: 'Maintenance', entity: 'PreventiveSchedule', entityId: s._id, entityLabel: `${s.scheduleNumber} completed for ${occ.dueDate.toISOString().slice(0, 10)}`, oldValue: { nextDueDate: occ.dueDate }, newValue: { nextDueDate: next } });
}
async function onIssueCancelled(req, issue) {
  await PreventiveOccurrence.updateOne({ _id: issue.preventive.occurrence, status: 'Open' }, { $set: { status: 'Cancelled' }, $push: { history: C.entry(req, 'cancelled') } });
}

async function list(req, q) {
  const f = {}; if (q.active === 'false') f.active = false; else if (q.active !== 'all') f.active = true; if (C.isId(q.equipment)) f.equipment = q.equipment;
  return PreventiveSchedule.find(f).select('-history').sort({ nextDueDate: 1, scheduleNumber: 1 }).limit(500).lean();
}
async function detail(id) {
  C.needId(id, 'Schedule'); const s = await PreventiveSchedule.findById(id).lean(); if (!s) throw notFound('Schedule not found');
  const eq = await MaintenanceEquipment.findById(s.equipment).select('assetCode name category location active room roomNumber').lean();
  return { ...s, equipmentNow: eq, eligibleNow: !eligibility(s, eq), notEligibleReason: eligibility(s, eq), occurrences: await PreventiveOccurrence.find({ schedule: s._id }).sort({ dueDate: -1 }).limit(100).lean() };
}
/** Upcoming / overdue board. Only active schedules with a valid frequency and due date appear (inert ones are listed separately as incomplete). */
async function due() {
  const settings = await maintenanceSettings(); const today = C.hotelToday(); const until = addDays(today, settings.preventive.upcomingDays);
  const all = await PreventiveSchedule.find({ active: true }).select('-history').lean(); const occ = await PreventiveOccurrence.find({ schedule: { $in: all.map((s) => s._id) }, status: 'Open' }).lean();
  const om = new Map(occ.map((o) => [`${o.schedule}:${o.dueDate.getTime()}`, o]));
  const rows = all.filter((s) => validFreq(s.frequency) && s.nextDueDate).map((s) => { const o = om.get(`${s._id}:${s.nextDueDate.getTime()}`); return { ...s, generated: !!o, issueReference: o?.issueReference, issue: o?.issue, daysOverdue: s.nextDueDate < today ? Math.round((today - s.nextDueDate) / 864e5) : 0 }; });
  return { today, upcomingDays: settings.preventive.upcomingDays, overdue: rows.filter((r) => r.nextDueDate < today), dueToday: rows.filter((r) => r.nextDueDate.getTime() === today.getTime()), upcoming: rows.filter((r) => r.nextDueDate > today && r.nextDueDate <= until),
    incomplete: all.filter((s) => !validFreq(s.frequency) || !s.nextDueDate).map((s) => ({ _id: s._id, scheduleNumber: s.scheduleNumber, title: s.title, equipmentCode: s.equipmentCode })) };
}
module.exports = { validFreq, nextDue, nth, create, update, setActive, generate, generateDue, sweep, skip, onIssueVerified, onIssueCancelled, list, detail, due };
