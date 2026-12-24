/**
 * Phase 13 audit workflow: start / resume, apply room charges, store verifications, discrepancies, complete, report.
 * Every mutating operation holds the audit's short lease, writes history, and is audit-logged. The server computes every figure and the completion status;
 * the client can only ask for an operation, never supply amounts, dates or a status.
 */
const { NightAudit, NightAuditRoomCharge, NightAuditVerification, NightAuditDiscrepancy, NightAuditReport, Property, Folio } = require('../../models');
const { bad, conflict, notFound } = require('../../utils/ApiError');
const { audit: auditLog } = require('../audit');
const C = require('./core'); const charges = require('./charges'); const V = require('./verify');

const KINDS = ['occupancy', 'cashier', 'payments', 'closings'];
const live = async (kind, date, tz) => { const fn = { occupancy: V.occupancy, cashier: V.cashier, payments: V.payments, closings: V.closings }[kind]; if (!fn) throw bad(`Unknown verification "${kind}" (use ${KINDS.join(', ')})`); return fn(date, tz); };
const getAudit = async (date) => { C.ymd(date); const a = await NightAudit.findOne({ businessDate: date }); if (!a) throw notFound(`No night audit has been started for ${date}`); return a; };
const clip = (rows, n = 500) => (rows || []).slice(0, n);

/* ------------------------------------------------------------------ start / resume */
async function start(req, date) {
  C.ymd(date); const s = await C.getSettings(); C.assertNotFuture(date, s);
  let a = await NightAudit.findOne({ businessDate: date });
  if (a) return { audit: a, resumed: true };
  try {
    a = await NightAudit.create({ businessDate: date, timezone: s.timezone, startedBy: req.user._id, startedByName: req.user.name, settingsSnapshot: s, history: [C.histEntry(req, 'started', `Night audit started for ${date}`)] });
  } catch (e) { if (e.code !== 11000) throw e; return { audit: await NightAudit.findOne({ businessDate: date }), resumed: true }; }   // two users started it at once: both get the same audit
  await auditLog(req, { action: 'create', module: 'Night Audit', entity: 'NightAudit', entityId: a._id, entityLabel: `Night audit ${date}`, newValue: { businessDate: date } });
  return { audit: a, resumed: false };
}

/* ------------------------------------------------------------------ discrepancies (persisted findings; never deleted - a finding that disappears is marked Cleared) */
async function syncDiscrepancies(audit, kinds, found) {
  const now = new Date(); const seen = new Set();
  for (const f of found) {
    const fingerprint = `${f.kind}:${f.code}:${f.entity || ''}`; seen.add(fingerprint);
    await NightAuditDiscrepancy.updateOne({ audit: audit._id, fingerprint }, { $setOnInsert: { audit: audit._id, businessDate: audit.businessDate, kind: f.kind, code: f.code, fingerprint, firstSeenAt: now }, $set: { severity: f.severity, message: f.message, links: f.links, detail: f.detail, lastSeenAt: now } }, { upsert: true }).catch((e) => { if (e.code !== 11000) throw e; });
    await NightAuditDiscrepancy.updateOne({ audit: audit._id, fingerprint, status: 'Cleared' }, { $set: { status: 'Open' }, $unset: { clearedAt: 1 } });          // it came back
  }
  await NightAuditDiscrepancy.updateMany({ audit: audit._id, kind: { $in: kinds }, status: { $in: ['Open', 'Acknowledged'] }, fingerprint: { $nin: [...seen] } }, { $set: { status: 'Cleared', clearedAt: now } });
}
const chargeFindings = (rows) => rows.filter((r) => ['Failed', 'Unresolvable'].includes(r.state)).map((r) => ({ kind: 'room-charge', code: r.state === 'Failed' ? 'ROOM_CHARGE_FAILED' : 'ROOM_CHARGE_UNRESOLVABLE', severity: 'critical', entity: String(r.reservation),
  message: `${r.reservationNumber} room ${r.roomNumber || '-'}: ${r.state === 'Failed' ? `posting failed (${r.record?.error || 'error'}); it can be retried` : (r.record?.reason || r.reason)}`, links: { reservation: r.reservation, room: r.room, folio: r.folio } }));

/* ------------------------------------------------------------------ room charges */
async function applyCharges(req, date, opts = {}) {
  const a = await getAudit(date);
  return C.withLease(req, a._id, 'apply-room-charges', async (au) => {
    const tz = au.timezone || (await C.getSettings()).timezone;
    const tally = await charges.apply(req, au, date, tz, opts);
    const rows = await charges.preview(date, tz);
    await syncDiscrepancies(au, ['room-charge'], chargeFindings(rows));
    const sum = await charges.summary(date);
    await NightAudit.updateOne({ _id: au._id }, { $set: { 'steps.roomCharges': { runAt: new Date(), by: req.user._id, byName: req.user.name, posted: sum.posted, alreadyOnFolio: sum.alreadyOnFolio, failed: sum.failed, unresolvable: sum.unresolvable } },
      $push: { history: C.histEntry(req, 'room-charges', `Posted ${tally.posted}, already on folio ${tally.alreadyOnFolio}, already recorded ${tally.skippedAlreadyPosted}, failed ${tally.failed}, unresolvable ${tally.unresolvable}`, tally) } });
    await auditLog(req, { action: 'update', module: 'Night Audit', entity: 'NightAudit', entityId: au._id, entityLabel: `Night audit ${date} room charges`, newValue: tally });
    return { tally, summary: sum, rows };
  });
}

/* ------------------------------------------------------------------ verifications */
async function runVerification(req, date, kind, { final = false, inLease = null } = {}) {
  const a = await getAudit(date);
  const work = async (au) => {
    const tz = au.timezone || (await C.getSettings()).timezone;
    const data = await live(kind, date, tz);
    const v = await NightAuditVerification.create({ audit: au._id, businessDate: date, kind, runBy: req.user._id, runByName: req.user.name, summary: data.summary, snapshot: { rows: clip(data.rows ?? data.items), balances: data.balances, items: data.items ? clip(data.items) : undefined }, discrepancyCount: data.discrepancies.length, final });
    await syncDiscrepancies(au, [kind], data.discrepancies);
    await NightAudit.updateOne({ _id: au._id }, { $set: { [`steps.${kind}`]: { runAt: v.runAt, by: req.user._id, byName: req.user.name, discrepancies: data.discrepancies.length, verification: v._id } }, $push: { history: C.histEntry(req, `verify-${kind}`, `${kind} verification stored: ${data.discrepancies.length} finding(s)`) } });
    return { verification: v, ...data };
  };
  if (inLease) return work(inLease);
  return C.withLease(req, a._id, `verify-${kind}`, work);
}

async function acknowledge(req, id, note) {
  const dsc = await NightAuditDiscrepancy.findById(id); if (!dsc) throw notFound('Discrepancy not found');
  const a = await NightAudit.findById(dsc.audit); if (a.status !== 'In Progress') throw conflict('The audit is complete; its discrepancies can no longer be changed');
  if (dsc.status === 'Cleared') throw conflict('This discrepancy is no longer present');
  const n = String(note || '').trim(); if (!n) throw bad('A note is required: say what was reviewed (acknowledging does not change any record)');
  if (n.length > 500) throw bad('Note is too long (500 characters)');
  const upd = await NightAuditDiscrepancy.findOneAndUpdate({ _id: id, status: { $in: ['Open', 'Acknowledged'] } }, { $set: { status: 'Acknowledged', ack: { by: req.user._id, byName: req.user.name, at: new Date(), note: n } } }, { new: true });
  await NightAudit.updateOne({ _id: a._id }, { $push: { history: C.histEntry(req, 'acknowledge', `${dsc.code}: ${n}`, { discrepancy: dsc._id }) } });
  await auditLog(req, { action: 'update', module: 'Night Audit', entity: 'NightAuditDiscrepancy', entityId: dsc._id, entityLabel: dsc.code, newValue: { note: n } });
  return upd;
}

/* ------------------------------------------------------------------ completion */
async function complete(req, date) {
  const a0 = await getAudit(date);
  return C.withLease(req, a0._id, 'complete', async (au) => {
    const s = await C.getSettings(); const tz = au.timezone || s.timezone;
    if (!au.steps?.roomCharges?.runAt) throw conflict('Nightly room charges have not been applied for this audit yet');
    const rows = await charges.preview(date, tz);
    const blocking = rows.filter((r) => ['Pending', 'Posting', 'Failed'].includes(r.state));
    if (blocking.length) throw conflict(`${blocking.length} nightly room charge(s) are not applied (${[...new Set(blocking.map((r) => r.state))].join(', ')}). Apply or retry them first - the audit cannot be completed with unposted charges.`, { blocking: blocking.map((r) => ({ reservationNumber: r.reservationNumber, state: r.state, error: r.record?.error })) });
    // refresh every verification so the completed audit holds a final, server-computed snapshot
    const fresh = {}; for (const k of KINDS) fresh[k] = await runVerification(req, date, k, { inLease: au });
    await syncDiscrepancies(au, ['room-charge'], chargeFindings(rows));
    const blockers = [];
    if (s.requireCashierClosing && fresh.cashier.summary.open) blockers.push(`${fresh.cashier.summary.open} cashier shift(s) are still open`);
    if (s.requireRestaurantClosing && !fresh.closings.summary.restaurantClosed) blockers.push('The restaurant daily closing has not been recorded');
    if (s.requireBarClosing && (!fresh.closings.summary.barShifts || fresh.closings.summary.barShifts !== fresh.closings.summary.barShiftsClosed)) blockers.push('Bartender shift closing is missing or incomplete');
    const disc = await NightAuditDiscrepancy.find({ audit: au._id, status: { $in: ['Open', 'Acknowledged'] } }).lean();
    const open = disc.filter((x) => x.status === 'Open'), counted = disc.filter((x) => x.severity !== 'info');
    if (s.requireDiscrepancyAcknowledgement && open.length) blockers.push(`${open.length} discrepancy(ies) have not been acknowledged`);
    if (blockers.length) throw conflict(`The audit cannot be completed yet: ${blockers.join('; ')}.`, { blockers });
    const status = counted.length ? 'Completed with Discrepancies' : 'Completed';
    const last = await NightAuditReport.findOne({ audit: au._id }).sort({ version: -1 }).select('version').lean();
    const report = await buildReport(au, { version: (last?.version || 0) + 1, final: true, req, status, completedAt: new Date(), s });
    const done = await NightAudit.findOneAndUpdate({ _id: au._id, status: 'In Progress' }, { $set: { status, completedBy: req.user._id, completedByName: req.user.name, completedAt: report.generatedAt, finalReport: report._id, settingsSnapshot: s,
      completion: { openDiscrepancies: open.length, acknowledgedDiscrepancies: disc.length - open.length } }, $unset: { lock: 1 }, $push: { history: C.histEntry(req, 'completed', `${status}; ${counted.length} discrepancy(ies) at completion`) } }, { new: true });
    if (!done) throw conflict('The audit was changed by another request');
    await NightAuditVerification.updateMany({ _id: { $in: KINDS.map((k) => fresh[k].verification._id) } }, { $set: { final: true } });   // only a SUCCESSFUL completion marks its snapshots final
    await auditLog(req, { action: 'update', module: 'Night Audit', entity: 'NightAudit', entityId: au._id, entityLabel: `Night audit ${date} completed`, newValue: { status, open: open.length } });
    return { audit: done, report };
  });
}

/* ------------------------------------------------------------------ report (built ONLY from persisted records; stored as an immutable snapshot) */
async function buildReport(au, { version, final = false, req, status, completedAt, s }) {
  const date = au.businessDate; s = s || await C.getSettings(); const sec = s.reportSections || {};
  const lastV = {}; for (const k of KINDS) lastV[k] = await NightAuditVerification.findOne({ audit: au._id, kind: k }).sort({ runAt: -1 }).lean();
  const chargeRows = await NightAuditRoomCharge.find({ businessDate: date }).sort({ roomNumber: 1 }).lean();
  const csum = await charges.summary(date);
  const disc = await NightAuditDiscrepancy.find({ audit: au._id, status: { $ne: 'Cleared' } }).sort({ severity: 1, kind: 1 }).lean();
  const cleared = await NightAuditDiscrepancy.countDocuments({ audit: au._id, status: 'Cleared' });
  const fresh = await NightAudit.findById(au._id).select('history steps').lean();
  const nv = (k) => (lastV[k] ? { verifiedAt: lastV[k].runAt, verifiedBy: lastV[k].runByName, summary: lastV[k].summary, rows: lastV[k].snapshot?.rows, balances: lastV[k].snapshot?.balances, items: lastV[k].snapshot?.items } : { notVerified: true });
  const occ = nv('occupancy'), cash = nv('cashier'), pay = nv('payments'), clo = nv('closings');
  const data = {
    businessDate: date, timezone: au.timezone, status: status || au.status, generatedAt: new Date(), final, version,
    notice: 'Report layout and contents are not an approved hotel format (PDF Phase 13: contents TBC). Sections can be switched on or off in Night Audit settings.',
    audit: { startedBy: au.startedByName, startedAt: au.startedAt, completedBy: final ? req?.user?.name : au.completedByName, completedAt: final ? completedAt : au.completedAt },
    rules: { requireCashierClosing: s.requireCashierClosing, requireRestaurantClosing: s.requireRestaurantClosing, requireBarClosing: s.requireBarClosing, requireDiscrepancyAcknowledgement: s.requireDiscrepancyAcknowledgement, deferRoomChargesToAudit: s.deferRoomChargesToAudit },
    sections: {},
  };
  if (sec.occupancy !== false) data.sections.occupancy = occ;
  if (sec.roomCharges !== false) data.sections.roomCharges = { summary: csum, rows: chargeRows.map((x) => ({ reservationNumber: x.reservationNumber, roomNumber: x.roomNumber, guestName: x.guestName, folioNumber: x.folioNumber, status: x.status, roomMinor: x.roomMinor, extraBedMinor: x.extraBedMinor, taxMinor: x.taxMinor, totalMinor: x.totalMinor, postedAt: x.postedAt, postedBy: x.postedByName, reason: x.reason, error: x.error, existing: x.existing })) };
  if (sec.payments !== false) data.sections.payments = { ...pay, rows: undefined, balances: undefined, count: pay.rows?.length };
  if (sec.outstanding !== false) data.sections.outstanding = { totalMinor: pay.summary?.outstandingMinor, folios: pay.summary?.outstandingFolios, balances: pay.balances };
  if (sec.cashier !== false) data.sections.cashier = cash;
  if (sec.restaurant !== false) data.sections.restaurant = { ...clo, items: clo.items?.filter((i) => i.source === 'Restaurant') };
  if (sec.bar !== false) data.sections.bar = { ...clo, items: clo.items?.filter((i) => i.source === 'Bar') };
  if (sec.discrepancies !== false) data.sections.discrepancies = { open: disc.filter((x) => x.status === 'Open').length, acknowledged: disc.filter((x) => x.status === 'Acknowledged').length, clearedDuringAudit: cleared,
    items: disc.map((x) => ({ kind: x.kind, code: x.code, severity: x.severity, message: x.message, status: x.status, ack: x.ack, links: x.links })) };
  if (sec.history !== false) data.sections.history = (fresh?.history || []).map((h) => ({ at: h.at, byName: h.byName, action: h.action, note: h.note }));
  return NightAuditReport.create({ audit: au._id, businessDate: date, version, final, generatedBy: req?.user?._id, generatedByName: req?.user?.name, data });
}

async function generateReport(req, date) {
  const a0 = await getAudit(date);
  if (a0.status !== 'In Progress') { const r = await NightAuditReport.findById(a0.finalReport); return { report: r, existing: true }; }       // a completed audit keeps its one final snapshot
  return C.withLease(req, a0._id, 'report', async (au) => {
    const last = await NightAuditReport.findOne({ audit: au._id }).sort({ version: -1 }).select('version').lean();
    const report = await buildReport(au, { version: (last?.version || 0) + 1, final: false, req });
    await NightAudit.updateOne({ _id: au._id }, { $push: { history: C.histEntry(req, 'report', `Preview report v${report.version} generated`) } });
    await auditLog(req, { action: 'create', module: 'Night Audit', entity: 'NightAuditReport', entityId: report._id, entityLabel: `Daily report ${date} v${report.version}` });
    return { report, existing: false };
  });
}

/* ------------------------------------------------------------------ explicit business-date change (never automatic) */
async function advanceBusinessDate(req, from) {
  C.ymd(from); const s = await C.getSettings(); const a = await NightAudit.findOne({ businessDate: from }).lean();
  if (!a || !['Completed', 'Completed with Discrepancies'].includes(a.status)) throw conflict(`The audit for ${from} must be completed before the business date can move on`);
  const current = C.suggestedDate(s);
  if (from !== current) throw conflict(`The current business date is ${current}, not ${from}`);
  const next = C.addDaysStr(from, 1); const p = await Property.findOne(); const before = p.settings?.nightAudit || {};
  p.set('settings.nightAudit', { ...before, businessDate: next }); p.markModified('settings'); await p.save();
  await auditLog(req, { action: 'update', module: 'Night Audit', entity: 'Property', entityId: p._id, entityLabel: 'Business date advanced', oldValue: { businessDate: from }, newValue: { businessDate: next } });
  await NightAudit.updateOne({ _id: a._id }, { $push: { history: C.histEntry(req, 'business-date-advanced', `Business date advanced from ${from} to ${next}`) } });
  return { previous: from, businessDate: next };
}

module.exports = { KINDS, live, getAudit, start, applyCharges, runVerification, acknowledge, complete, generateReport, buildReport, advanceBusinessDate, syncDiscrepancies };
