/** Phase 13 - Night Audit & Daily Closing controller. Thin: rules live in services/nightAudit/*. Authorization is enforced here and in routes (never only in the UI). */
const { Property, NightAuditReport } = require('../models');
const { wrap } = require('../utils/wrap');
const { bad, forbidden, notFound } = require('../utils/ApiError');
const { audit } = require('../services/audit');
const C = require('../services/nightAudit/core');
const W = require('../services/nightAudit/workflow');
const O = require('../services/nightAudit/overview');
const V = require('../services/nightAudit/verify');
const ok = (res, data, extra = {}, status = 200) => res.status(status).json({ success: true, data, ...extra });
const has = (req, p) => req.permissions.has(p);
const KIND_PERM = { occupancy: 'nightaudit.view', cashier: 'nightaudit.cashier.view', payments: 'nightaudit.payments.view', closings: 'nightaudit.closings.view' };

exports.getSettings = wrap(async (_req, res) => { const settings = await C.getSettings(); ok(res, { settings, defaults: C.DEFAULTS, pendingConfirmations: C.PENDING_CONFIRMATIONS, suggestedDate: C.suggestedDate(settings), todayInHotelTimezone: C.todayIn(settings.timezone) }); });
exports.putSettings = wrap(async (req, res) => {
  const d = C.validateSettings(req.body); const p = await Property.findOne(); const before = p.settings?.nightAudit || {}; const next = { ...before };
  for (const k of Object.keys(d)) next[k] = k === 'reportSections' ? { ...(before.reportSections || {}), ...d[k] } : d[k];
  if (d.timezone) next.timezoneConfigured = true;
  p.set('settings.nightAudit', next); p.markModified('settings'); await p.save();
  await audit(req, { action: 'update', module: 'Night Audit', entity: 'Property', entityId: p._id, entityLabel: 'Night audit settings', oldValue: before, newValue: next });
  ok(res, { settings: await C.getSettings() });
});

exports.overview = wrap(async (req, res) => ok(res, await O.overview(req, req.query.date)));
exports.roomCharges = wrap(async (req, res) => ok(res, await O.roomCharges(req.query.date || C.suggestedDate(await C.getSettings()), req.query)));
const liveKind = (kind) => wrap(async (req, res) => {
  const s = await C.getSettings(); const date = req.query.date ? C.ymd(req.query.date) : C.suggestedDate(s);
  let data = await V[kind](date, s.timezone);
  if (kind === 'closings' && !has(req, 'nightaudit.cashier.view')) { data = { ...data, items: data.items.filter((i) => i.source !== 'Cashier'), discrepancies: data.discrepancies.filter((x) => !x.code.startsWith('CASH')) }; }
  ok(res, { date, ...data });
});
exports.occupancy = liveKind('occupancy'); exports.cashier = liveKind('cashier'); exports.payments = liveKind('payments'); exports.closings = liveKind('closings');

exports.start = wrap(async (req, res) => { const { audit: a, resumed } = await W.start(req, C.ymd(req.body.businessDate, 'Business date')); ok(res, a, { resumed }, resumed ? 200 : 201); });
exports.listAudits = wrap(async (req, res) => ok(res, await O.listAudits(req.query)));
exports.detail = wrap(async (req, res) => {
  const a = await O.auditDetail(req, req.params.date);
  const current = a.status === 'In Progress';
  if (!current && !has(req, 'nightaudit.history.view')) throw forbidden('Viewing a completed audit needs the nightaudit.history.view permission');
  ok(res, a);
});
exports.postCharges = wrap(async (req, res) => ok(res, await W.applyCharges(req, C.ymd(req.params.date), { reservationId: req.body?.reservationId })));
exports.verify = wrap(async (req, res) => {
  const kind = req.params.kind; if (!KIND_PERM[kind]) throw bad(`Unknown verification "${kind}"`);
  if (!has(req, KIND_PERM[kind])) throw forbidden(`This verification needs the ${KIND_PERM[kind]} permission`);
  ok(res, await W.runVerification(req, C.ymd(req.params.date), kind));
});
exports.acknowledge = wrap(async (req, res) => ok(res, await W.acknowledge(req, req.params.id, req.body?.note)));
exports.complete = wrap(async (req, res) => ok(res, await W.complete(req, C.ymd(req.params.date))));
exports.advance = wrap(async (req, res) => ok(res, await W.advanceBusinessDate(req, C.ymd(req.body.businessDate, 'Business date'))));

/** A stored report is returned without the sections the caller may not see. */
function redact(req, r) {
  const o = r.toObject ? r.toObject() : { ...r }; const sec = { ...(o.data?.sections || {}) };
  if (!has(req, 'nightaudit.payments.view')) { delete sec.payments; delete sec.outstanding; }
  if (!has(req, 'nightaudit.cashier.view')) delete sec.cashier;
  if (!has(req, 'nightaudit.closings.view')) { delete sec.restaurant; delete sec.bar; }
  o.data = { ...o.data, sections: sec }; return o;
}
exports.generateReport = wrap(async (req, res) => { const { report, existing } = await W.generateReport(req, C.ymd(req.params.date)); ok(res, redact(req, report), { existing }, existing ? 200 : 201); });
exports.getReport = wrap(async (req, res) => {
  const a = await W.getAudit(C.ymd(req.params.date));
  if (!has(req, 'nightaudit.history.view') && !has(req, 'nightaudit.report.generate')) throw forbidden('Viewing reports needs nightaudit.report.generate or nightaudit.history.view');
  if (a.status !== 'In Progress' && !has(req, 'nightaudit.history.view')) throw forbidden('Viewing a completed audit report needs the nightaudit.history.view permission');
  const q = { audit: a._id }; if (req.params.version) q.version = Number(req.params.version); else if (a.finalReport) q._id = a.finalReport;
  const r = await NightAuditReport.findOne(q).sort({ version: -1 }); if (!r) throw notFound('No report has been generated for this audit yet');
  ok(res, redact(req, r));
});
