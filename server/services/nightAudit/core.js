/**
 * Phase 13 shared helpers: settings, hotel business date / timezone, operation lease, history.
 * Nothing here encodes a confirmed hotel policy - the PDF marks the night-audit process TBC. Every setting is configuration with a clearly labelled default.
 */
const crypto = require('node:crypto');
const { z } = require('zod');
const { Property, NightAudit } = require('../../models');
const { bad, conflict } = require('../../utils/ApiError');
const { parse } = require('../../utils/wrap');

const DEFAULT_TZ = 'Asia/Kolkata';   // what the rest of the application (utils/dates.js, Phase 12) already assumes - NOT a confirmed hotel decision
const DEFAULTS = {
  timezone: DEFAULT_TZ, timezoneConfigured: false,
  businessDate: null,                         // the current hotel business date. null = not set: the property-timezone calendar date is only SUGGESTED, never stored automatically
  auditTime: null,                            // informational only (HH:mm). Night audit timing is TBC - nothing is scheduled or enforced from it
  requireCashierClosing: false,               // verification rules: all three are TBC (PDF 13.1 / 13.2). Off = shown honestly, never a blocker
  requireRestaurantClosing: false,
  requireBarClosing: false,
  requireDiscrepancyAcknowledgement: false,   // TBC "treatment of discrepancies": off = the audit completes as "Completed with Discrepancies"
  deferRoomChargesToAudit: false,             // false = existing Phase 3 behaviour (whole stay posted at check-in); the audit then records those nights as "already on folio"
  reportSections: { occupancy: true, roomCharges: true, payments: true, outstanding: true, cashier: true, restaurant: true, bar: true, discrepancies: true, history: true },
};
const PENDING_CONFIRMATIONS = [
  'Night audit timing (the audit time and whether it runs after midnight)',
  'How discrepancies must be handled (who resolves them, whether a discrepancy blocks completion, approval thresholds)',
  'Whether the restaurant daily closing must be verified during night audit',
  'Whether the bartender shift closing must be verified during night audit',
  'Whether every cashier shift must be closed before the audit can complete',
  'Exact contents and layout of the daily report',
  'The exact end-of-day sequence (the order of audit, closings and business-date change)',
  'Hotel timezone (the application currently assumes Asia/Kolkata everywhere)',
  'Taxes on room charges (Property tax rate is 0 until configured, PDF Q14) and the invoice format',
  'Whether nightly room charges replace the existing check-in posting for the hotel (setting "deferRoomChargesToAudit")',
  'Which roles may execute the audit, apply charges, view history or advance the business date',
];

const deep = (a, b) => { if (b === undefined || b === null) return a; if (Array.isArray(a) || typeof a !== 'object' || a === null) return b; const o = { ...a }; for (const k of Object.keys(b)) o[k] = k in a ? deep(a[k], b[k]) : b[k]; return o; };
async function getSettings() { const p = await Property.findOne().lean(); return deep(DEFAULTS, p?.settings?.nightAudit || {}); }

const validTz = (tz) => { try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); return true; } catch { return false; } };
const ymd = (v, label = 'Date') => { const s = String(v ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw bad(`${label} is not a valid date (YYYY-MM-DD)`); return s; };
const settingsIn = z.object({
  timezone: z.string().trim().min(1).max(60).optional(), auditTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  requireCashierClosing: z.boolean().optional(), requireRestaurantClosing: z.boolean().optional(), requireBarClosing: z.boolean().optional(),
  requireDiscrepancyAcknowledgement: z.boolean().optional(), deferRoomChargesToAudit: z.boolean().optional(),
  reportSections: z.object({ occupancy: z.boolean(), roomCharges: z.boolean(), payments: z.boolean(), outstanding: z.boolean(), cashier: z.boolean(), restaurant: z.boolean(), bar: z.boolean(), discrepancies: z.boolean(), history: z.boolean() }).partial().optional(),
}).strict();
function validateSettings(body) { const d = parse(settingsIn, body); if (d.timezone && !validTz(d.timezone)) throw bad('Unknown timezone (use an IANA name such as Asia/Kolkata)'); return d; }

/* ------------------------------------------------------------------ business date / timezone (instants are UTC; a business date is a YYYY-MM-DD string in the PROPERTY timezone) */
const dateIn = (instant, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant instanceof Date ? instant : new Date(instant));
function offsetMs(instant, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(instant / 1000) * 1000;
}
/** First instant of a business date in the given timezone (two-pass so DST changes are honoured). */
function startOfDate(date, tz) { const g = new Date(`${date}T00:00:00Z`).getTime(); let t = g - offsetMs(g, tz); t = g - offsetMs(t, tz); return new Date(t); }
const addDaysStr = (s, n) => new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10);
/** { start, end } instants of a business date in the property timezone (end inclusive). */
function windowOf(date, tz) { const start = startOfDate(date, tz); return { start, end: new Date(startOfDate(addDaysStr(date, 1), tz).getTime() - 1) }; }
const todayIn = (tz) => dateIn(new Date(), tz);
/** Business date shown by default: the explicitly stored one, otherwise the calendar date in the property timezone (a suggestion only - never persisted by reading). */
const suggestedDate = (s) => s.businessDate || todayIn(s.timezone);
/** The audit of a night can be started once that calendar date has begun in the property timezone (never for a future date). */
function assertNotFuture(date, s) { if (date > todayIn(s.timezone)) throw bad(`${date} is in the future in the hotel timezone (${s.timezone}); a night cannot be audited before its date`); }

/* ------------------------------------------------------------------ operation lease (serialises mutating operations of ONE audit; a crashed holder simply expires) */
const LEASE_MS = 120000;
async function acquire(req, auditId, op) {
  const token = crypto.randomUUID(); const now = new Date();
  const got = await NightAudit.findOneAndUpdate({ _id: auditId, status: 'In Progress', $or: [{ 'lock.until': { $lt: now } }, { 'lock.until': { $exists: false } }, { 'lock.token': { $exists: false } }, { lock: null }] },
    { $set: { lock: { token, by: req.user._id, byName: req.user.name, op, until: new Date(now.getTime() + LEASE_MS) } } }, { new: true });
  if (got) return { token, audit: got };
  const cur = await NightAudit.findById(auditId).lean();
  if (!cur) throw bad('Audit not found');
  if (cur.status !== 'In Progress') throw conflict(`This audit is already ${cur.status.toLowerCase()} and can no longer be changed`);
  throw conflict(`Another night-audit operation (${cur.lock?.op || 'unknown'}) is running${cur.lock?.byName ? ' by ' + cur.lock.byName : ''}. Wait for it to finish and retry.`);
}
const release = (auditId, token) => NightAudit.updateOne({ _id: auditId, 'lock.token': token }, { $unset: { lock: 1 } }).catch(() => {});
async function withLease(req, auditId, op, fn) { const { token, audit } = await acquire(req, auditId, op); try { return await fn(audit); } finally { await release(auditId, token); } }
const histEntry = (req, action, note, data) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note, data });

module.exports = { DEFAULTS, DEFAULT_TZ, PENDING_CONFIRMATIONS, getSettings, validateSettings, validTz, ymd, dateIn, windowOf, startOfDate, addDaysStr, todayIn, suggestedDate, assertNotFuture, withLease, histEntry, deep };
