/**
 * Phase 11 time engine (pure functions, no database).
 *
 * Hotel dates are "YYYY-MM-DD" strings / UTC-midnight Dates (see utils/dates.js). Times of day are stored as minutes from midnight of the
 * shift's START date. A shift that crosses midnight simply has endMin > 1440 (e.g. 22:00 -> 06:00 is startMin 1320, endMin 1800), so the
 * duration is always endMin - startMin and no calculation ever has to guess whether "end < start" means "next day".
 * Absolute instants are built for the hotel's fixed UTC+05:30 offset (India has no daylight saving), so a duration across midnight is exact.
 */
const IST_OFFSET_MIN = 330;
const DAY_MIN = 1440;
const MIN = 60000;
const DAY_MS = 86400000;

const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const ymdToUtc = (s) => new Date(`${s}T00:00:00.000Z`);
const utcToYmd = (d) => new Date(d).toISOString().slice(0, 10);
const addDaysYmd = (s, n) => utcToYmd(new Date(ymdToUtc(s).getTime() + n * DAY_MS));
const daysBetween = (a, b) => Math.round((ymdToUtc(b) - ymdToUtc(a)) / DAY_MS);
const dow = (s) => ymdToUtc(s).getUTCDay();                       // 0 = Sunday ... 6 = Saturday
function* eachDay(from, to) { for (let d = from; d <= to; d = addDaysYmd(d, 1)) yield d; }

/** The absolute instant at which hotel-local `minutes` after midnight of `ymd` occurs. */
const instant = (ymd, minutes) => new Date(ymdToUtc(ymd).getTime() + (minutes - IST_OFFSET_MIN) * MIN);
/** The hotel (IST) calendar date of an absolute instant. */
const hotelYmd = (d) => utcToYmd(new Date(new Date(d).getTime() + IST_OFFSET_MIN * MIN));
/** Minutes after hotel-local midnight of an absolute instant. */
const hotelMinutes = (d) => { const t = new Date(d).getTime() + IST_OFFSET_MIN * MIN; return Math.round(((t % DAY_MS) + DAY_MS) % DAY_MS / MIN); };

/** "HH:MM" -> minutes (0..1439). Returns null when invalid. */
function parseHm(v) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? '').trim()); if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]); if (h > 23 || mi > 59) return null; return h * 60 + mi;
}
const fmtHm = (min) => `${String(Math.floor((min % DAY_MIN) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/**
 * Normalise client intervals [{start:'HH:MM', end:'HH:MM'}] into [{startMin, endMin}] with endMin > startMin (end <= start means "next day").
 * Throws Error(message) for zero-length, overlapping, unordered-after-sort or longer-than-24-hour patterns.
 */
function normaliseIntervals(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('At least one working interval (start and end time) is required');
  const out = list.map((i, n) => {
    const s = parseHm(i.start); const e = parseHm(i.end);
    if (s == null || e == null) throw new Error(`Interval ${n + 1}: times must be HH:MM (24-hour)`);
    if (s === e) throw new Error(`Interval ${n + 1}: start and end must be different`);
    return { startMin: s, endMin: e > s ? e : e + DAY_MIN };
  }).sort((a, b) => a.startMin - b.startMin);
  for (let i = 1; i < out.length; i += 1) if (out[i].startMin < out[i - 1].endMin) throw new Error('Working intervals of one shift cannot overlap');
  if (out[out.length - 1].endMin - out[0].startMin > DAY_MIN) throw new Error('A single shift pattern cannot span more than 24 hours');
  return out;
}
const toClientIntervals = (iv) => (iv || []).map((i) => ({ start: fmtHm(i.startMin), end: fmtHm(i.endMin), nextDay: i.endMin > DAY_MIN }));
const scheduledMinutes = (intervals) => (intervals || []).reduce((s, i) => s + (i.endMin - i.startMin), 0);
const crossesMidnight = (intervals) => (intervals || []).some((i) => i.endMin > DAY_MIN);

/** Absolute [{start,end}] working periods of a (non-rotating) template on its START date `ymd`. */
const periodsOn = (ymd, intervals) => (intervals || []).map((i) => ({ start: instant(ymd, i.startMin), end: instant(ymd, i.endMin) }));
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

/**
 * Resolve which concrete (non-rotating) template an assignment gives on `ymd`.
 * assignment = { shift: template, fromDate, toDate, anchorDate }. Returns template | null (off step / outside range).
 * A Rotating template has rotation = [{ shift: template|null, days }]; the cycle is counted from assignment.anchorDate (default fromDate).
 */
function templateOn(assignment, ymd) {
  if (ymd < assignment.fromDate || (assignment.toDate && ymd > assignment.toDate)) return null;
  const t = assignment.shift; if (!t) return null;
  if (t.type !== 'Rotating') return t;
  const steps = (t.rotation || []).filter((s) => s.days > 0); const len = steps.reduce((s, x) => s + x.days, 0); if (!len) return null;
  let k = ((daysBetween(assignment.anchorDate || assignment.fromDate, ymd) % len) + len) % len;
  for (const s of steps) { if (k < s.days) return s.shift || null; k -= s.days; }
  return null;
}

/** Work out the late / early / worked figures of an attendance record against the scheduled periods. All minutes are whole numbers >= 0. */
function workedMinutes(sessions) {
  return (sessions || []).reduce((s, x) => (x.in && x.out && new Date(x.out) > new Date(x.in) ? s + Math.round((new Date(x.out) - new Date(x.in)) / MIN) : s), 0);
}
function lateEarly({ firstIn, lastOut, periods, lateGrace, earlyGrace }) {
  const r = { lateMinutes: 0, earlyMinutes: 0, late: false, early: false };
  if (!periods?.length) return r;
  const start = periods[0].start; const end = periods[periods.length - 1].end;
  if (lateGrace != null && firstIn) { const m = Math.max(0, Math.round((new Date(firstIn) - start) / MIN)); if (m > lateGrace) { r.late = true; r.lateMinutes = m; } }
  if (earlyGrace != null && lastOut) { const m = Math.max(0, Math.round((end - new Date(lastOut)) / MIN)); if (m > earlyGrace) { r.early = true; r.earlyMinutes = m; } }
  return r;
}
/** Overtime = worked beyond scheduled, never negative; `threshold` (minutes, default 0) is a configurable cut-off below which nothing is recorded. */
const overtimeMinutes = (worked, scheduled, threshold = 0) => { const o = Math.max(0, (worked || 0) - (scheduled || 0)); return o > (threshold || 0) ? o : 0; };

module.exports = { IST_OFFSET_MIN, DAY_MIN, isYmd, ymdToUtc, utcToYmd, addDaysYmd, daysBetween, dow, eachDay, instant, hotelYmd, hotelMinutes, parseHm, fmtHm,
  normaliseIntervals, toClientIntervals, scheduledMinutes, crossesMidnight, periodsOn, overlaps, templateOn, workedMinutes, lateEarly, overtimeMinutes };
