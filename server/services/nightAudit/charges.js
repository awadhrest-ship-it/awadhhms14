/**
 * Nightly room charges (Phase 13, Module 13.1).
 *
 * Reuses the pricing the reservation already holds (Phase 2/3: rateBreakdown / nightlyRate / extraBedAmount / taxAmount). No new rate formula exists here:
 *   - room charge of a night  = that night's entry of Reservation.rateBreakdown (or nightlyRate when the reservation never had a breakdown - exactly what check-in uses)
 *   - extra bed of a night    = Reservation.extraBedAmount spread over its nights (whole paise, remainder allocated deterministically)
 *   - tax of a night          = Reservation.taxAmount spread over its nights in proportion to each night's subtotal (sums back to the reservation's tax exactly)
 * Anything that cannot be determined is reported as "Unresolvable" with a reason. A price is never invented.
 *
 * Exactly-once posting (no transactions needed, standalone MongoDB is enough):
 *   1. NightAuditRoomCharge has a UNIQUE (reservation, businessDate) index -> one guard row per night, however many requests race.
 *   2. The guard row is claimed with an atomic conditional update (Pending/Failed -> Posting, with a lease that expires after a crash).
 *   3. The folio charges are pushed with ONE atomic conditional update: { _id: folio, 'charges.sourceRef': { $ne: ref } } -> all three lines (room / extra bed / tax)
 *      or none, and never twice. If the process dies after the push but before the guard row says Posted, the retry sees the sourceRef on the folio and just marks it Posted.
 *   4. Nights the folio already carries (e.g. prepaid at check-in by Phase 3) are recorded as "AlreadyOnFolio" and NOT charged again.
 */
const { Reservation, Folio, NightAuditRoomCharge, Room, Guest } = require('../../models');
const M = require('../restaurant/money');
const { toDate, fmt, DAY } = require('../../utils/dates');
const { audit } = require('../audit');
const { refreshPaymentStatus } = require('../reservations');
const { dateIn, histEntry } = require('./core');

const LEASE_MS = 60000;
const baseRef = (reservationId, date) => `na:${reservationId}:${date}`;
const mn = (v) => M.toMinor(v || 0);

/** Reservations that may have been in-house on the NIGHT that starts on `date`. */
async function candidates(date) {
  const d = toDate(date);
  return Reservation.find({ checkIn: { $lte: d }, $or: [{ status: 'Checked In' }, { status: 'Checked Out', checkOut: { $gt: d } }] })
    .populate('guest', 'firstName lastName guestId').populate('room', 'roomNumber').sort({ checkIn: 1 });
}

function nightRates(r) {
  const n = r.numberOfNights || 0;
  if (r.rateBreakdown?.length) return r.rateBreakdown.map((b) => ({ date: fmt(b.date), minor: mn(b.rate) }));
  return Array.from({ length: n }, (_, i) => ({ date: fmt(new Date(toDate(r.checkIn).getTime() + i * DAY)), minor: mn(r.nightlyRate), fallback: true }));
}

/** Decide, for one reservation and one business date, what the night audit may do. Pure read: nothing is written. */
function plan(r, folio, date, tz) {
  const out = { reservation: r._id, date, eligible: false, kind: 'ineligible', reason: '' };
  if (r.status === 'Cancelled') return { ...out, reason: 'Reservation is cancelled' };
  if (!['Checked In', 'Checked Out'].includes(r.status)) return { ...out, reason: `Reservation is ${r.status}; only checked-in guests are charged` };
  const inD = r.checkedInAt ? dateIn(r.checkedInAt, tz) : null;
  if (inD && inD > date) return { ...out, reason: `Guest checked in on ${inD}, after this night` };
  if (r.status === 'Checked Out') {
    const outD = r.checkedOutAt ? dateIn(r.checkedOutAt, tz) : null;
    if (!outD || outD <= date) return { ...out, reason: 'Guest had already checked out before this night' };
  }
  if (fmt(r.checkIn) > date) return { ...out, reason: 'Night is before the booked arrival date' };
  const rates = nightRates(r); const idx = rates.findIndex((x) => x.date === date);
  if (fmt(r.checkOut) <= date && idx < 0) return { ...out, kind: 'unresolvable', reason: `Night ${date} is on or after the booked check-out date (${fmt(r.checkOut)}): the stay was extended or the guest has overstayed. Amend the reservation (approval rules apply) before this night can be charged.` };
  if (idx < 0) return { ...out, kind: 'unresolvable', reason: `The reservation's rate breakdown has no rate for ${date}. The price cannot be determined without inventing one.` };
  if (!folio) return { ...out, kind: 'unresolvable', reason: 'The reservation has no guest folio to post to' };

  // Already charged? (prepaid at check-in by Phase 3, or posted by an earlier night-audit attempt)
  const ref = baseRef(r._id, date);
  const mine = folio.charges.find((c) => c.sourceRef === `${ref}:room`);
  if (mine) return { ...out, eligible: true, kind: 'already', existing: { chargeId: mine._id, source: mine.source, ref: mine.sourceRef, amountMinor: mn(mine.amount), note: 'Posted by an earlier night-audit attempt' } };
  const roomCharges = folio.charges.filter((c) => c.type === 'Room');
  const dated = roomCharges.find((c) => c.date && fmt(c.date) === date);
  if (dated) return { ...out, eligible: true, kind: 'already', existing: { chargeId: dated._id, source: dated.source, ref: dated.sourceRef, amountMinor: mn(dated.amount), note: dated.source === 'check-in' ? 'Prepaid at check-in (existing Phase 3 behaviour); not charged again' : 'A room charge for this night is already on the folio' } };
  if (rates[idx].fallback && roomCharges.some((c) => c.source === 'check-in')) { const c = roomCharges.find((x) => x.source === 'check-in'); return { ...out, eligible: true, kind: 'already', existing: { chargeId: c._id, source: 'check-in', amountMinor: mn(c.amount), note: 'Stay prepaid at check-in without per-night dates; not charged again' } }; }
  if (['Closed', 'Settled'].includes(folio.status)) return { ...out, kind: 'unresolvable', reason: `The folio ${folio.folioNumber} is ${folio.status.toLowerCase()}; a charge is not posted into a settled bill. Review it with the Front Office / Accounts Manager.` };

  const n = rates.length;
  const extraAlloc = M.allocate(mn(r.extraBedAmount), Array(n).fill(1));
  const weights = rates.map((x, i) => x.minor + extraAlloc[i]);
  const taxAlloc = r.taxAmount ? M.allocate(mn(r.taxAmount), weights) : Array(n).fill(0);
  const roomMinor = rates[idx].minor, extraBedMinor = r.extraBedAmount ? extraAlloc[idx] : 0, taxMinor = taxAlloc[idx];
  return { ...out, eligible: true, kind: 'post', roomMinor, extraBedMinor, taxMinor, totalMinor: roomMinor + extraBedMinor + taxMinor, nightNumber: idx + 1, nights: n };
}

const rowOf = (r, folio, p, rec) => ({
  reservation: r._id, reservationNumber: r.reservationNumber, room: r.room?._id, roomNumber: r.room?.roomNumber, folio: folio?._id, folioNumber: folio?.folioNumber,
  guest: r.guest?._id, guestName: r.guest ? `${r.guest.firstName || ''} ${r.guest.lastName || ''}`.trim() : undefined, reservationStatus: r.status,
  eligible: p.eligible, plan: p.kind, reason: p.reason, nightNumber: p.nightNumber, nights: p.nights,
  roomMinor: p.roomMinor || 0, extraBedMinor: p.extraBedMinor || 0, taxMinor: p.taxMinor || 0, totalMinor: p.totalMinor || 0, existing: p.existing,
  record: rec ? { _id: rec._id, status: rec.status, postedAt: rec.postedAt, postedByName: rec.postedByName, error: rec.error, attempts: rec.attempts, reason: rec.reason, roomMinor: rec.roomMinor, extraBedMinor: rec.extraBedMinor, taxMinor: rec.taxMinor, totalMinor: rec.totalMinor, existing: rec.existing } : null,
  // what the audit would do next for this night
  state: rec?.status || (p.kind === 'post' ? 'Pending' : p.kind === 'already' ? 'AlreadyOnFolio' : p.kind === 'unresolvable' ? 'Unresolvable' : 'Ineligible'),
});

/** Every in-house candidate with its plan and any posting record (read-only). Ineligible rows are included only when `includeIneligible`. */
async function preview(date, tz, { includeIneligible = false } = {}) {
  const rs = await candidates(date);
  const folios = await Folio.find({ _id: { $in: rs.map((r) => r.folio).filter(Boolean) } });
  const fm = new Map(folios.map((f) => [String(f._id), f]));
  const recs = await NightAuditRoomCharge.find({ businessDate: date, reservation: { $in: rs.map((r) => r._id) } });
  const rm = new Map(recs.map((x) => [String(x.reservation), x]));
  const rows = rs.map((r) => rowOf(r, fm.get(String(r.folio)), plan(r, fm.get(String(r.folio)), date, tz), rm.get(String(r._id))));
  return includeIneligible ? rows : rows.filter((x) => x.plan !== 'ineligible');
}

const finalStatus = (s) => ['Posted', 'AlreadyOnFolio'].includes(s);

async function ensureRecord(auditId, r, folio, p, date) {
  const base = { audit: auditId, businessDate: date, reservation: r._id, reservationNumber: r.reservationNumber, folio: folio?._id, folioNumber: folio?.folioNumber, room: r.room?._id, roomNumber: r.room?.roomNumber, guest: r.guest?._id,
    guestName: r.guest ? `${r.guest.firstName || ''} ${r.guest.lastName || ''}`.trim() : undefined, chargeRef: baseRef(r._id, date) };
  try { await NightAuditRoomCharge.updateOne({ reservation: r._id, businessDate: date }, { $setOnInsert: { ...base, status: 'Pending' } }, { upsert: true }); }
  catch (e) { if (e.code !== 11000) throw e; }           // a concurrent request created it first - fine
  return NightAuditRoomCharge.findOne({ reservation: r._id, businessDate: date });
}

/** Post (or recognise) the charge of ONE reservation-night. Always safe to call again. */
async function postOne(req, auditId, r, folio, p, date) {
  let rec = await ensureRecord(auditId, r, folio, p, date);
  if (finalStatus(rec.status)) return rec;                               // idempotent: the existing result is returned, nothing is posted again
  if (p.kind === 'already') {
    return NightAuditRoomCharge.findOneAndUpdate({ _id: rec._id, status: { $nin: ['Posted', 'AlreadyOnFolio'] } }, { $set: { status: 'AlreadyOnFolio', existing: p.existing, reason: p.existing?.note, error: undefined },
      $push: { history: histEntry(req, 'already-on-folio', p.existing?.note) } }, { new: true }) || NightAuditRoomCharge.findById(rec._id);
  }
  if (p.kind !== 'post') {
    if (p.kind === 'unresolvable') return NightAuditRoomCharge.findOneAndUpdate({ _id: rec._id, status: { $in: ['Pending', 'Failed', 'Unresolvable'] } }, { $set: { status: 'Unresolvable', reason: p.reason } }, { new: true });
    return rec;
  }
  const now = new Date();
  const claimed = await NightAuditRoomCharge.findOneAndUpdate({ _id: rec._id, $or: [{ status: { $in: ['Pending', 'Failed', 'Unresolvable'] } }, { status: 'Posting', leaseUntil: { $lt: now } }] },
    { $set: { status: 'Posting', leaseUntil: new Date(now.getTime() + LEASE_MS), reason: undefined, error: undefined, audit: auditId, folio: folio._id, folioNumber: folio.folioNumber }, $inc: { attempts: 1 } }, { new: true });
  if (!claimed) return NightAuditRoomCharge.findById(rec._id);           // somebody else holds the claim; their result is authoritative
  const ref = claimed.chargeRef;
  try {
    const lines = [{ type: 'Room', description: `Night audit room charge ${date}`, date: toDate(date), quantity: 1, unitPrice: M.fromMinor(p.roomMinor), amount: M.fromMinor(p.roomMinor), source: 'night-audit', sourceRef: `${ref}:room`, sourceModel: 'NightAuditRoomCharge', sourceId: claimed._id, postedBy: req.user._id }];
    if (p.extraBedMinor) lines.push({ type: 'Extra Bed', description: `Night audit extra bed ${date}`, date: toDate(date), quantity: 1, unitPrice: M.fromMinor(p.extraBedMinor), amount: M.fromMinor(p.extraBedMinor), source: 'night-audit', sourceRef: `${ref}:extra-bed`, sourceModel: 'NightAuditRoomCharge', sourceId: claimed._id, postedBy: req.user._id });
    if (p.taxMinor) lines.push({ type: 'Tax', description: `Night audit tax ${date}`, date: toDate(date), quantity: 1, unitPrice: M.fromMinor(p.taxMinor), amount: M.fromMinor(p.taxMinor), source: 'night-audit', sourceRef: `${ref}:tax`, sourceModel: 'NightAuditRoomCharge', sourceId: claimed._id, postedBy: req.user._id });
    const pushed = await Folio.updateOne({ _id: folio._id, 'charges.sourceRef': { $ne: `${ref}:room` } }, { $push: { charges: { $each: lines } } });   // atomic, all-or-nothing, never twice
    const f = await Folio.findById(folio._id); await f.recalc();
    await Folio.updateOne({ _id: f._id }, { $set: { totalCharges: f.totalCharges, totalPaid: f.totalPaid, outstanding: f.outstanding } });
    const res = await Reservation.findById(r._id); if (res) await refreshPaymentStatus(res).catch(() => {});
    const done = await NightAuditRoomCharge.findOneAndUpdate({ _id: claimed._id }, { $set: { status: 'Posted', roomMinor: p.roomMinor, extraBedMinor: p.extraBedMinor, taxMinor: p.taxMinor, totalMinor: p.totalMinor, postedAt: new Date(), postedBy: req.user._id, postedByName: req.user.name, error: undefined }, $unset: { leaseUntil: 1 },
      $push: { history: histEntry(req, pushed.modifiedCount ? 'posted' : 'recovered', pushed.modifiedCount ? undefined : 'The charge was already on the folio (an earlier attempt was interrupted); marked as posted without posting again') } }, { new: true });
    await audit(req, { action: 'create', module: 'Night Audit', entity: 'NightAuditRoomCharge', entityId: done._id, entityLabel: `${r.reservationNumber} ${date} room charge`, newValue: { folio: folio.folioNumber, totalMinor: p.totalMinor, recovered: !pushed.modifiedCount } });
    return done;
  } catch (e) {
    return NightAuditRoomCharge.findOneAndUpdate({ _id: claimed._id, status: 'Posting' }, { $set: { status: 'Failed', error: String(e.message || e).slice(0, 300) }, $unset: { leaseUntil: 1 }, $push: { history: histEntry(req, 'failed', String(e.message || e).slice(0, 300)) } }, { new: true });
  }
}

/** Apply every eligible night of `date` (or only `reservationId`). Sequential on purpose; the caller holds the audit lease. */
async function apply(req, auditDoc, date, tz, { reservationId } = {}) {
  const rs = (await candidates(date)).filter((r) => !reservationId || String(r._id) === String(reservationId));
  const folios = await Folio.find({ _id: { $in: rs.map((r) => r.folio).filter(Boolean) } }); const fm = new Map(folios.map((f) => [String(f._id), f]));
  const tally = { posted: 0, alreadyOnFolio: 0, failed: 0, unresolvable: 0, skippedAlreadyPosted: 0, considered: 0 };
  for (const r of rs) {
    const folio = fm.get(String(r.folio)); const p = plan(r, folio, date, tz);
    if (p.kind === 'ineligible') continue;
    tally.considered += 1;
    const before = await NightAuditRoomCharge.findOne({ reservation: r._id, businessDate: date }).select('status').lean();
    const rec = await postOne(req, auditDoc._id, r, folio, p, date);
    if (before && finalStatus(before.status)) tally.skippedAlreadyPosted += 1;
    else if (rec?.status === 'Posted') tally.posted += 1; else if (rec?.status === 'AlreadyOnFolio') tally.alreadyOnFolio += 1; else if (rec?.status === 'Failed') tally.failed += 1; else if (rec?.status === 'Unresolvable') tally.unresolvable += 1;
  }
  return tally;
}

/** Posting-record totals for a date (what was actually applied, from persisted records). */
async function summary(date) {
  const rows = await NightAuditRoomCharge.find({ businessDate: date }).lean();
  const by = {}; let postedMinor = 0;
  for (const x of rows) { by[x.status] = (by[x.status] || 0) + 1; if (x.status === 'Posted') postedMinor += x.totalMinor || 0; }
  return { total: rows.length, byStatus: by, postedMinor, posted: by.Posted || 0, alreadyOnFolio: by.AlreadyOnFolio || 0, pending: (by.Pending || 0) + (by.Posting || 0), failed: by.Failed || 0, unresolvable: by.Unresolvable || 0 };
}

module.exports = { candidates, plan, preview, apply, summary, postOne, baseRef, finalStatus };
