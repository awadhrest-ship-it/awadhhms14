/** Phase 13 dashboard / read endpoints. Live figures come from the source modules; sensitive sections are included only when the caller holds the matching permission. */
const { NightAudit, NightAuditDiscrepancy, NightAuditReport, NightAuditVerification } = require('../../models');
const C = require('./core'); const charges = require('./charges'); const V = require('./verify'); const W = require('./workflow');

const can = (req, p) => req.permissions.has(p);

async function overview(req, date) {
  const s = await C.getSettings(); date = date ? C.ymd(date) : C.suggestedDate(s); const tz = s.timezone;
  const au = await NightAudit.findOne({ businessDate: date }).select('-settingsSnapshot').lean();
  const out = { date, timezone: tz, timezoneConfigured: s.timezoneConfigured, suggestedDate: C.suggestedDate(s), businessDateSet: !!s.businessDate, todayInHotelTimezone: C.todayIn(tz), future: date > C.todayIn(tz),
    audit: au ? { _id: au._id, status: au.status, startedByName: au.startedByName, startedAt: au.startedAt, completedByName: au.completedByName, completedAt: au.completedAt, steps: au.steps, completion: au.completion, finalReport: au.finalReport, lock: au.lock?.until > new Date() ? { op: au.lock.op, byName: au.lock.byName } : null } : { status: 'Not Started' },
    permissions: { execute: can(req, 'nightaudit.execute'), applyCharges: can(req, 'nightaudit.charges.apply'), payments: can(req, 'nightaudit.payments.view'), cashier: can(req, 'nightaudit.cashier.view'), closings: can(req, 'nightaudit.closings.view'), report: can(req, 'nightaudit.report.generate'), history: can(req, 'nightaudit.history.view'), advance: can(req, 'nightaudit.businessdate.advance'), configure: can(req, 'nightaudit.configure') } };
  const occ = await V.occupancy(date, tz); out.occupancy = { ...occ.summary, discrepancies: occ.discrepancies.length };
  const rows = await charges.preview(date, tz); const sum = await charges.summary(date);
  const eligible = rows.filter((r) => r.eligible); const pendingRows = rows.filter((r) => ['Pending', 'Posting'].includes(r.state));
  out.roomCharges = { eligibleReservations: eligible.length, expectedMinor: rows.filter((r) => r.plan === 'post' || r.record?.status === 'Posted').reduce((a, r) => a + (r.record?.status === 'Posted' ? r.record.totalMinor : r.totalMinor), 0),
    postedMinor: sum.postedMinor, posted: sum.posted, alreadyOnFolio: rows.filter((r) => r.state === 'AlreadyOnFolio').length, pending: pendingRows.length, pendingMinor: pendingRows.reduce((a, r) => a + r.totalMinor, 0), failed: rows.filter((r) => r.state === 'Failed').length, unresolvable: rows.filter((r) => r.state === 'Unresolvable').length };
  if (can(req, 'nightaudit.cashier.view')) { const c = await V.cashier(date, tz); out.cashier = c.summary; out.cashier.discrepancies = c.discrepancies.length; var cashierData = c; }
  if (can(req, 'nightaudit.payments.view')) { const p = await V.payments(date, tz); out.payments = { ...p.summary, discrepancies: p.discrepancies.length }; }
  if (can(req, 'nightaudit.closings.view')) { const cl = await V.closings(date, tz, cashierData); out.closings = cl.summary; out.closings.discrepancies = cl.discrepancies.length; }
  out.requirements = { requireCashierClosing: s.requireCashierClosing, requireRestaurantClosing: s.requireRestaurantClosing, requireBarClosing: s.requireBarClosing, requireDiscrepancyAcknowledgement: s.requireDiscrepancyAcknowledgement, deferRoomChargesToAudit: s.deferRoomChargesToAudit };
  if (au) { const d = await NightAuditDiscrepancy.aggregate([{ $match: { audit: au._id, status: { $ne: 'Cleared' } } }, { $group: { _id: { status: '$status', severity: '$severity' }, n: { $sum: 1 } } }]);
    out.discrepancies = { open: d.filter((x) => x._id.status === 'Open').reduce((a, x) => a + x.n, 0), acknowledged: d.filter((x) => x._id.status === 'Acknowledged').reduce((a, x) => a + x.n, 0), critical: d.filter((x) => x._id.severity === 'critical').reduce((a, x) => a + x.n, 0) }; }
  else out.discrepancies = { open: 0, acknowledged: 0, critical: 0, note: 'Findings are stored once the audit is started' };
  // earlier business dates without a completed audit (information only - the PDF does not say they block anything)
  const done = await NightAudit.find({ status: { $in: ['Completed', 'Completed with Discrepancies'] }, businessDate: { $lt: date } }).sort({ businessDate: -1 }).limit(1).select('businessDate').lean();
  out.lastCompletedAudit = done[0]?.businessDate || null;
  return out;
}

async function roomCharges(date, query) {
  const s = await C.getSettings(); date = C.ymd(date);
  let rows = await charges.preview(date, s.timezone, { includeIneligible: query.includeIneligible === 'true' });
  if (query.status) rows = rows.filter((r) => r.state === query.status);
  if (query.search) { const q = String(query.search).toLowerCase(); rows = rows.filter((r) => [r.reservationNumber, r.roomNumber, r.guestName, r.folioNumber].some((x) => String(x || '').toLowerCase().includes(q))); }
  return { date, summary: await charges.summary(date), rows };
}

async function listAudits(query) {
  const page = Math.max(1, Number(query.page) || 1), limit = Math.min(100, Math.max(1, Number(query.limit) || 20)); const f = {};
  if (query.status) f.status = query.status; if (query.from || query.to) f.businessDate = { ...(query.from ? { $gte: C.ymd(query.from) } : {}), ...(query.to ? { $lte: C.ymd(query.to) } : {}) };
  const [items, total] = await Promise.all([NightAudit.find(f).sort({ businessDate: -1 }).skip((page - 1) * limit).limit(limit).select('-settingsSnapshot -history').lean(), NightAudit.countDocuments(f)]);
  return { items, total, page, pages: Math.ceil(total / limit) };
}

async function auditDetail(req, date) {
  const a = await W.getAudit(date); const o = a.toObject();
  const disc = await NightAuditDiscrepancy.find({ audit: a._id, status: { $ne: 'Cleared' } }).sort({ severity: 1, kind: 1 }).lean();
  const sensitive = { payments: 'nightaudit.payments.view', cashier: 'nightaudit.cashier.view', closings: 'nightaudit.closings.view' };
  o.discrepancies = disc.filter((x) => !sensitive[x.kind] || can(req, sensitive[x.kind]));
  o.verifications = (await NightAuditVerification.find({ audit: a._id }).sort({ runAt: -1 }).select('-snapshot').limit(40).lean()).filter((v) => !sensitive[v.kind] || can(req, sensitive[v.kind]));
  o.reports = await NightAuditReport.find({ audit: a._id }).sort({ version: -1 }).select('version final generatedAt generatedByName').lean();
  return o;
}

module.exports = { overview, roomCharges, listAudits, auditDetail, can };
