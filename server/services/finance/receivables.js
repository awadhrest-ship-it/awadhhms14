/**
 * Module 12.4 - corporate & travel-agent receivables.
 * Phase 3 has NO company / agent master record and no "bill to" field (only free-text names on the guest profile: Guest.corporate.name / Guest.travelAgent.name). So:
 *   - no master record is created: the party is the NAME on the existing guest profile (partyKey = normalised name);
 *   - an Accounts user explicitly BILLS a folio to the party (ReceivableLink: billed amount, date, optional invoice reference). Nothing is assumed automatically;
 *   - when the party pays, the money is recorded as a normal Phase 3 Payment on that folio (so folio history, revenue and the guest ledger stay truthful and the receipt
 *     is counted exactly once) and a ReceivableSettlement points at it. Partial payments are supported; overpayment is impossible (atomic reservation on the link).
 * Credit terms and billing cycle are TBC: with no configured credit days NO due date is produced - the row is simply "Outstanding", aged by days since billing.
 * No commission is calculated (not requested).
 */
const { z } = require('zod');
const { ReceivableLink, ReceivableSettlement, Folio, Guest, Payment, Reservation, Counter } = require('../../models');
const { audit } = require('../audit');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, conflict, forbidden, notFound } = require('../../utils/ApiError');
const { toMinor, rupees, isDup, financeSettings, todayStr, addTo, PC, M } = require('./core');

const inr = (m) => `₹${rupees(m).toLocaleString('en-IN')}`; const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const hist = (req, action, note) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note });
const keyOf = (req, k) => { const key = String(k || req.headers?.['idempotency-key'] || req.body?.idempotencyKey || '').trim(); if (!key || key.length > 120) throw bad('An Idempotency-Key is required'); return `${req.user._id}:${key}`; };
const daysBetween = (a, b) => Math.floor((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 864e5);

function decorate(l, st, today) {
  const outstandingMinor = Math.max(0, l.billedMinor - (l.settledMinor || 0)); const billed = l.billedDate.toISOString().slice(0, 10); const age = Math.max(0, daysBetween(billed, today));
  const days = st.receivables.creditDays?.[l.partyType]; const b = st.receivables.ageBuckets; let bucket = `${b[b.length - 1]}+`; for (let i = 0; i < b.length; i++) if (age <= b[i]) { bucket = i === 0 ? `0-${b[0]}` : `${b[i - 1] + 1}-${b[i]}`; break; }
  let dueDate = null; let dueStatus = 'Outstanding (no credit terms configured)';
  if (outstandingMinor === 0) dueStatus = 'Settled';
  else if (days != null) { dueDate = new Date(new Date(`${billed}T00:00:00Z`).getTime() + days * 864e5).toISOString().slice(0, 10); dueStatus = today > dueDate ? 'Overdue' : 'Not yet due'; }
  return { ...l, outstandingMinor, receivedMinor: l.settledMinor || 0, ageDays: age, ageBucket: bucket, dueDate, dueStatus };
}

/** Folios that have a corporate / agent name on the guest profile, still owe money and are not billed to anyone yet. */
async function candidates(req, q = {}) {
  const linked = new Set((await ReceivableLink.find({ status: 'Open' }).select('folio').lean()).map((l) => String(l.folio)));
  const folios = await Folio.find({ outstanding: { $gt: 0.009 } }).populate('guest', 'firstName lastName corporate travelAgent').populate('room', 'number').lean(); const out = [];
  for (const f of folios) { if (linked.has(String(f._id)) || !f.guest) continue; const corp = f.guest.corporate?.name, ag = f.guest.travelAgent?.name; if (!corp && !ag) continue;
    out.push({ folio: f._id, folioNumber: f.folioNumber, guest: `${f.guest.firstName} ${f.guest.lastName || ''}`.trim(), room: f.room?.number, outstandingMinor: M.toMinor(f.outstanding), corporate: corp || null, travelAgent: ag || null }); }
  return PC.expand(q.search ? out.filter((r) => new RegExp(escapeRegex(q.search), 'i').test(`${r.folioNumber} ${r.guest} ${r.corporate || ''} ${r.travelAgent || ''}`)) : out);
}
async function link(req, input, key) {
  const d = parse(z.object({ folio: z.string().regex(/^[a-f0-9]{24}$/i), partyType: z.enum(['corporate', 'travel-agent']), partyName: z.string().trim().max(120).optional().or(z.literal('')), billedAmount: z.union([z.string(), z.number()]).optional().or(z.literal('')), invoiceRef: z.string().trim().max(60).optional().or(z.literal('')) }), input);
  keyOf(req, key); const f = await Folio.findById(d.folio); if (!f) throw notFound('Folio not found');
  const g = await Guest.findById(f.guest).select('firstName lastName corporate travelAgent'); const res = f.reservation ? await Reservation.findById(f.reservation).select('reservationNumber') : null;
  const profileName = d.partyType === 'corporate' ? g?.corporate?.name : g?.travelAgent?.name; const partyName = (d.partyName || profileName || '').trim(); if (!partyName) throw bad(`This guest has no ${d.partyType === 'corporate' ? 'company' : 'travel-agent'} on the profile - enter the name`);
  const outMinor = M.toMinor(f.outstanding); const billedMinor = d.billedAmount === '' || d.billedAmount == null ? outMinor : toMinor(d.billedAmount, 'Billed amount', { allowZero: false });
  if (billedMinor <= 0) throw bad('There is nothing outstanding on this folio to bill'); if (billedMinor > Math.max(outMinor, M.toMinor(f.totalCharges))) throw bad('The billed amount cannot exceed the folio charges');
  try {
    const l = await ReceivableLink.create({ linkNumber: await Counter.next('RCV', 4), folio: f._id, reservation: f.reservation, guest: f.guest, folioNumber: f.folioNumber, reservationNumber: res?.reservationNumber, guestName: g ? `${g.firstName} ${g.lastName || ''}`.trim() : '',
      partyType: d.partyType, partyName, partyKey: norm(partyName), billedMinor, billedDate: new Date(`${todayStr()}T00:00:00.000Z`), invoiceRef: d.invoiceRef || undefined, createdBy: req.user._id, createdByName: req.user.name, history: [hist(req, 'billed', `${inr(billedMinor)} to ${partyName}`)] });
    await audit(req, { action: 'create', module: 'Finance', entity: 'ReceivableLink', entityId: l._id, entityLabel: `${l.linkNumber} ${f.folioNumber} billed ${inr(billedMinor)} to ${partyName}`, newValue: l }); return l;
  } catch (e) { if (isDup(e)) { const ex = await ReceivableLink.findOne({ folio: f._id }); if (ex?.status === 'Open') throw conflict(`This folio is already billed to ${ex.partyName}`); throw conflict('This folio already has a receivable record'); } throw e; }
}
async function cancelLink(req, id, reason) {
  if (!reason || String(reason).trim().length < 5) throw bad('Give a reason');
  const l = await ReceivableLink.findOneAndUpdate({ _id: id, status: 'Open', settledMinor: 0 }, { $set: { status: 'Cancelled', cancelReason: String(reason).trim() }, $push: { history: hist(req, 'cancelled', reason) } }, { new: true });
  if (!l) throw conflict('Only an open receivable with no payments can be cancelled'); await audit(req, { action: 'update', module: 'Finance', entity: 'ReceivableLink', entityId: l._id, entityLabel: `${l.linkNumber} cancelled`, note: reason }); return l;
}

/** Record a payment received from the party: reserve -> Phase 3 Payment -> settlement Posted. Every step is retry-safe. */
async function settle(req, id, input, key) {
  const k = keyOf(req, key); const ex = await ReceivableSettlement.findOne({ idempotencyKey: k }); if (ex) return { settlement: await finish(req, ex), replayed: true };
  const st = await financeSettings(); const d = parse(z.object({ amount: z.union([z.string(), z.number()]), method: z.string().trim().min(1, 'Choose the payment method').max(40), reference: z.string().trim().max(80).optional().or(z.literal('')) }), input);
  if (st.paymentMethods.length && !st.paymentMethods.includes(d.method)) throw bad(`Payment method must be one of: ${st.paymentMethods.join(', ')}`);
  const l = await ReceivableLink.findById(id); if (!l || l.status !== 'Open') throw notFound('Open receivable not found'); const amountMinor = toMinor(d.amount, 'Amount', { allowZero: false });
  if (amountMinor > l.billedMinor - l.settledMinor) throw conflict(`The payment exceeds what ${l.partyName} owes (${inr(l.billedMinor - l.settledMinor)})`);
  let s;
  try { s = await ReceivableSettlement.create({ settlementNumber: await Counter.next('RCS', 4), link: l._id, amountMinor, method: d.method, reference: d.reference || undefined, by: req.user._id, byName: req.user.name, idempotencyKey: k, status: 'Pending' }); }
  catch (e) { if (isDup(e)) { const again = await ReceivableSettlement.findOne({ idempotencyKey: k }); if (again) return { settlement: await finish(req, again), replayed: true }; } throw e; }
  const r = await ReceivableLink.updateOne({ _id: l._id, status: 'Open', settledMinor: { $lte: l.billedMinor - amountMinor } }, { $inc: { settledMinor: amountMinor } });
  if (!r.modifiedCount) { await ReceivableSettlement.deleteOne({ _id: s._id, status: 'Pending' }); const cur = await ReceivableLink.findById(l._id); throw conflict(`The payment exceeds what ${l.partyName} owes (${inr(cur.billedMinor - cur.settledMinor)})`); }
  await ReceivableSettlement.updateOne({ _id: s._id }, { $set: { reserved: true } }); s.reserved = true;
  return { settlement: await finish(req, s), replayed: false };
}
async function finish(req, s) {
  if (s.status === 'Posted') return s; const l = await ReceivableLink.findById(s.link); const tag = `RCV ${l.linkNumber} ${s.settlementNumber}`;
  let p = await Payment.findOne({ folio: l.folio, reference: new RegExp(`^${escapeRegex(tag)}`) });                   // a retry after a crash finds the payment that was already made
  if (!p) {
    const f = await Folio.findById(l.folio); const rupeesAmt = rupees(s.amountMinor);
    p = await Payment.create({ folio: f._id, guest: f.guest, reservation: f.reservation, amount: rupeesAmt, kind: 'Payment', method: s.method, reference: `${tag}${s.reference ? ` · ${s.reference}` : ''}`, receivedBy: s.by });
    await f.recalc(); if (f.outstanding <= 0.009 && f.status === 'Open' && f.charges.length) { const r = await Reservation.findById(f.reservation); if (r?.status === 'Checked Out') f.status = 'Closed'; } await f.save();
    const r = await Reservation.findById(f.reservation); if (r) await require('../reservations').refreshPaymentStatus(r);
    if (r?.status === 'Checked Out') { const g = await Guest.findById(f.guest); if (g) { g.outstandingBalance = Math.max(0, Math.round((g.outstandingBalance - rupeesAmt) * 100) / 100); await g.save(); } }
  }
  const done = await ReceivableSettlement.findOneAndUpdate({ _id: s._id, status: 'Pending' }, { $set: { status: 'Posted', payment: p._id, receivedAt: p.receivedAt } }, { new: true }) || await ReceivableSettlement.findById(s._id);
  if (req?.user && done.status === 'Posted' && done.by && String(done.by) === String(req.user._id)) await audit(req, { action: 'create', module: 'Finance', entity: 'ReceivableSettlement', entityId: done._id, entityLabel: `${done.settlementNumber} ${inr(done.amountMinor)} from ${l.partyName} (${l.linkNumber})`, newValue: done });
  return done;
}
async function resumeStuck() {
  let n = 0; for (const s of await ReceivableSettlement.find({ status: 'Pending', createdAt: { $lt: new Date(Date.now() - 2 * 60 * 1000) } }).limit(20)) {
    try { if (s.reserved) { await finish(null, s); n += 1; } else { const l = await ReceivableLink.findById(s.link); if (l && !(await ReceivableSettlement.exists({ _id: s._id, reserved: true }))) { await ReceivableSettlement.deleteOne({ _id: s._id, status: 'Pending', reserved: { $ne: true } }); n += 1; } } } catch (e) { console.error('settlement resume failed:', e.message); }
  } return n;
}

async function list(req, q = {}) {
  const st = await financeSettings(); const today = todayStr(); const f = {}; if (q.partyType) f.partyType = q.partyType; f.status = q.status || 'Open'; if (q.status === 'all') delete f.status;
  if (q.search) { const re = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ partyName: re }, { linkNumber: re }, { folioNumber: re }, { guestName: re }, { invoiceRef: re }]; }
  let rows = (await ReceivableLink.find(f).sort({ billedDate: 1 }).lean()).map((l) => decorate(l, st, today)); if (q.outstanding !== 'false' && !q.status) rows = rows.filter((r) => r.outstandingMinor > 0);
  const tot = (t) => rows.filter((r) => !t || r.partyType === t); const ageing = {}; rows.forEach((r) => { const a = (ageing[r.ageBucket] ||= { bucket: r.ageBucket, corporateMinor: 0, travelAgentMinor: 0, totalMinor: 0 }); a[r.partyType === 'corporate' ? 'corporateMinor' : 'travelAgentMinor'] += r.outstandingMinor; a.totalMinor += r.outstandingMinor; });
  const parties = {}; rows.forEach((r) => { const p = (parties[`${r.partyType}|${r.partyKey}`] ||= { partyType: r.partyType, party: r.partyName, billedMinor: 0, receivedMinor: 0, outstandingMinor: 0, folios: 0 }); p.billedMinor += r.billedMinor; p.receivedMinor += r.receivedMinor; p.outstandingMinor += r.outstandingMinor; p.folios += 1; });
  return PC.expand({ rows, totals: { billedMinor: tot().reduce((s, r) => s + r.billedMinor, 0), receivedMinor: tot().reduce((s, r) => s + r.receivedMinor, 0), outstandingMinor: tot().reduce((s, r) => s + r.outstandingMinor, 0), corporateOutstandingMinor: tot('corporate').reduce((s, r) => s + r.outstandingMinor, 0), travelAgentOutstandingMinor: tot('travel-agent').reduce((s, r) => s + r.outstandingMinor, 0) },
    ageing: Object.values(ageing), parties: Object.values(parties).sort((a, b) => b.outstandingMinor - a.outstandingMinor),
    terms: { creditDays: st.receivables.creditDays, note: 'Credit terms and billing cycle are not confirmed by the hotel. Without configured credit days no due date is shown; ageing counts days since the folio was billed.' } });
}
async function get(req, id) { const st = await financeSettings(); const l = await ReceivableLink.findById(id).lean(); if (!l) throw notFound('Receivable not found'); const pays = await ReceivableSettlement.find({ link: id }).sort({ createdAt: 1 }).lean(); return PC.expand({ ...decorate(l, st, todayStr()), payments: pays }); }
module.exports = { candidates, link, cancelLink, settle, list, get, resumeStuck, forbidden, addTo };
