/** Resolves what each employee is scheduled to do on each hotel date: shifts (incl. rotating, overnight, split), weekly off, approved leave. Shared by shifts, attendance, overtime, reports. */
const { ShiftAssignment, WeeklyOff, LeaveRequest, Employee } = require('../../models');
const T = require('../../utils/staffTime');

const tplView = (t) => ({ _id: t._id, name: t.name, type: t.type, scheduledMinutes: t.scheduledMinutes, crossesMidnight: t.crossesMidnight, intervals: T.toClientIntervals(t.intervals) });

async function loadAssignments(employeeIds, from, to, { includeCancelled = false } = {}) {
  const f = { fromDate: { $lte: to }, $or: [{ toDate: { $gte: from } }, { toDate: null }, { toDate: { $exists: false } }] };
  if (employeeIds) f.employee = { $in: employeeIds }; if (!includeCancelled) f.status = 'Active';
  return ShiftAssignment.find(f).populate({ path: 'shift', populate: { path: 'rotation.shift' } }).lean();
}
/** Map<employeeId, Map<ymd, [{ template, periods:[{start,end}], assignmentId }]>> for hotel dates from..to (inclusive). Overnight periods are listed under their START date. */
async function resolve(employeeIds, from, to) {
  const assignments = await loadAssignments(employeeIds, T.addDaysYmd(from, -1), to);
  const out = new Map();
  for (const a of assignments) {
    const key = String(a.employee); if (!out.has(key)) out.set(key, new Map());
    const m = out.get(key); const last = a.toDate && a.toDate < to ? a.toDate : to; const first = a.fromDate > from ? a.fromDate : from;
    for (const d of T.eachDay(first, last)) {
      const t = T.templateOn({ ...a, shift: a.shift }, d); if (!t) continue;
      if (!m.has(d)) m.set(d, []);
      m.get(d).push({ template: t, periods: T.periodsOn(d, t.intervals), assignmentId: a._id, rotating: a.shift?.type === 'Rotating' });
    }
  }
  return out;
}
/** Overlapping working periods in one employee's day map (also catches an overnight shift spilling into the next day's shift). */
function overlapsIn(dayMap) {
  const flat = []; for (const [d, list] of dayMap) for (const x of list) for (const p of x.periods) flat.push({ date: d, p, x });
  const out = [];
  for (let i = 0; i < flat.length; i += 1) for (let j = i + 1; j < flat.length; j += 1) {
    const a = flat[i]; const b = flat[j]; if (String(a.x.assignmentId) === String(b.x.assignmentId) && a.date === b.date) continue;   // intervals of one split shift never overlap (validated)
    if (T.overlaps(a.p, b.p)) out.push({ dateA: a.date, shiftA: a.x.template.name, dateB: b.date, shiftB: b.x.template.name });
  }
  return out;
}
/** Would adding `candidate` assignments (already resolved to a day map) clash with the employee's existing ones? existing excludes `exceptId`. */
async function clashes(employeeId, candidateAssignment, exceptId) {
  const from = candidateAssignment.fromDate; const to = candidateAssignment.toDate;
  const existing = (await loadAssignments([employeeId], T.addDaysYmd(from, -1), to)).filter((a) => !exceptId || String(a._id) !== String(exceptId));
  const mk = (list) => { const m = new Map(); for (const a of list) { const first = a.fromDate > from ? a.fromDate : T.addDaysYmd(from, -1); const last = a.toDate && a.toDate < to ? a.toDate : to;
    for (const d of T.eachDay(first, last)) { const t = T.templateOn(a, d); if (!t) continue; if (!m.has(d)) m.set(d, []); m.get(d).push({ template: t, periods: T.periodsOn(d, t.intervals), assignmentId: a._id }); } } return m; };
  const cand = mk([candidateAssignment]); const old = mk(existing); const out = [];
  for (const [d, list] of cand) for (const c of list) for (const p of c.periods) for (const [d2, l2] of old) for (const o of l2) for (const q of o.periods)
    if (Math.abs(T.daysBetween(d, d2)) <= 1 && T.overlaps(p, q)) out.push({ date: d, shift: c.template.name, conflictsWith: o.template.name, onDate: d2 });
  return out;
}

/** Weekly-off record effective for an employee on a date (latest effectiveFrom <= date whose effectiveTo is empty or >= date). */
async function weeklyOffRecords(employeeIds, from, to) {
  const f = { effectiveFrom: { $lte: to }, $or: [{ effectiveTo: { $gte: from } }, { effectiveTo: null }, { effectiveTo: { $exists: false } }] }; if (employeeIds) f.employee = { $in: employeeIds };
  return WeeklyOff.find(f).sort({ effectiveFrom: 1 }).lean();
}
/** Set of "employeeId:ymd" that are weekly-off days. */
async function weeklyOffSet(employeeIds, from, to) {
  const recs = await weeklyOffRecords(employeeIds, from, to); const s = new Set();
  for (const r of recs) for (const d of T.eachDay(r.effectiveFrom > from ? r.effectiveFrom : from, r.effectiveTo && r.effectiveTo < to ? r.effectiveTo : to)) if (r.days.includes(T.dow(d))) s.add(`${r.employee}:${d}`);
  return s;
}
/** Map "employeeId:ymd" -> leave request (Approved only) for the range. */
async function leaveMap(employeeIds, from, to, statuses = ['Approved']) {
  const f = { status: { $in: statuses }, startDate: { $lte: to }, endDate: { $gte: from } }; if (employeeIds) f.employee = { $in: employeeIds };
  const m = new Map(); for (const l of await LeaveRequest.find(f).lean()) for (const d of T.eachDay(l.startDate > from ? l.startDate : from, l.endDate < to ? l.endDate : to)) m.set(`${l.employee}:${d}`, l);
  return m;
}
/** Schedule rows for the given employees across a date range. */
async function scheduleFor(emps, from, to) {
  const ids = emps.map((e) => e._id);
  const [shifts, offs, leaves] = await Promise.all([resolve(ids, from, to), weeklyOffSet(ids, from, to), leaveMap(ids, from, to, ['Approved', 'Pending'])]);
  const days = [...T.eachDay(from, to)];
  return emps.map((e) => ({ employee: { _id: e._id, employeeCode: e.employeeCode, fullName: e.fullName, department: e.department, designation: e.designation }, days: days.map((d) => {
    const list = shifts.get(String(e._id))?.get(d) || []; const lv = leaves.get(`${e._id}:${d}`);
    return { date: d, shifts: list.map((x) => ({ ...tplView(x.template), assignmentId: x.assignmentId, rotating: !!x.rotating })),
      weeklyOff: offs.has(`${e._id}:${d}`), leave: lv ? { status: lv.status, type: lv.leaveType } : null, minutes: list.reduce((s, x) => s + (x.template.scheduledMinutes || 0), 0) };
  }) }));
}
/** Clashes of every kind for the employees in the range: overlapping shifts, shift on a weekly-off day, shift during approved leave. */
async function conflictsFor(emps, from, to) {
  const ids = emps.map((e) => e._id); const byId = new Map(emps.map((e) => [String(e._id), e]));
  const [shifts, offs, leaves] = await Promise.all([resolve(ids, from, to), weeklyOffSet(ids, from, to), leaveMap(ids, from, to)]);
  const out = [];
  for (const [eid, dm] of shifts) {
    const e = byId.get(eid); if (!e) continue; const who = { employee: eid, employeeName: e.fullName, department: e.department };
    for (const o of overlapsIn(dm)) if (o.dateA >= from && o.dateA <= to) out.push({ type: 'shift-overlap', ...who, date: o.dateA, message: `${o.shiftA} (${o.dateA}) overlaps ${o.shiftB} (${o.dateB})` });
    for (const [d, list] of dm) { if (d < from || d > to) continue;
      if (offs.has(`${eid}:${d}`)) out.push({ type: 'weekly-off', ...who, date: d, message: `${list.map((x) => x.template.name).join(', ')} is assigned on a weekly-off day` });
      const lv = leaves.get(`${eid}:${d}`); if (lv) out.push({ type: 'leave', ...who, date: d, message: `${list.map((x) => x.template.name).join(', ')} is assigned during approved ${lv.leaveType} leave` }); }
  }
  return out.sort((a, b) => (a.date + a.employeeName).localeCompare(b.date + b.employeeName));
}
/** The scheduled periods (as instants) of an employee for attendance on `ymd`, plus the shift snapshot. */
async function scheduledFor(employeeId, ymdStr) {
  const m = (await resolve([employeeId], ymdStr, ymdStr)).get(String(employeeId))?.get(ymdStr) || [];
  if (!m.length) return null;
  const periods = m.flatMap((x) => x.periods).sort((a, b) => a.start - b.start);
  return { periods, scheduledMinutes: m.reduce((s, x) => s + (x.template.scheduledMinutes || 0), 0), name: m.map((x) => x.template.name).join(' + '), type: m.length === 1 ? m[0].template.type : 'Custom', template: m[0].template._id };
}
module.exports = { tplView, resolve, overlapsIn, clashes, weeklyOffRecords, weeklyOffSet, leaveMap, scheduleFor, conflictsFor, scheduledFor, loadAssignments };
