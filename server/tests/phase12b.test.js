// Phase 12 (part B) - cashier closing, receivables, bank reconciliation, GST, P&L, Phase 13 boundary, migrations. Real MongoDB, real HTTP.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers');
const M = require('../models');
const F = require('../services/finance');
const { runMigrations } = require('../migrations');

let c; const key = () => ({ 'Idempotency-Key': `t-${crypto.randomUUID()}` }); const oid = () => new M.Folio()._id; let seq = 0;
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); const day = (iso) => new Date(`${iso}T00:00:00.000Z`);
const user = (who) => M.User.findOne({ email: `${who}@awadhpalace.test` });
const sync = () => F.projection.sync({ force: true });
const restCash = async (who, minor, method = 'Cash') => { const u = await user(who); return M.RestaurantPayment.create({ bill: oid(), order: oid(), billNumber: `T-RB-${++seq}`, amount: minor / 100, amountMinor: minor, method, idempotencyKey: `b${seq}-${crypto.randomUUID()}`, receivedBy: u._id, receivedByName: u.name, receivedAt: new Date(), businessDate: today() }); };
const mkFolio = async (charge = 5000, guestKey) => { const g = guestKey ? await M.Guest.findOne({ 'corporate.name': { $exists: true, $ne: null } }) : await M.Guest.findOne(); return M.Folio.create({ folioNumber: `T-FB-${++seq}`, guest: g._id, charges: [{ type: 'Room', amount: charge, description: 'Room' }], totalCharges: charge, outstanding: charge }); };
const gpay = (who, folioId, amount, method) => c.call(who, 'POST', `/bills/${folioId}/payment`, { amount, method, reference: `B${++seq}` });
let counters;

test.before(async () => {
  c = await boot({ owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', acc: 'accounts@awadhpalace.test', cashier: 'cashier@awadhpalace.test', rec: 'reception@awadhpalace.test', sales: 'sales@awadhpalace.test' });
  counters = await M.CashCounter.find().lean();
});
test.after(async () => { await c.close(); });

/* ------------------------------------------------------------------ cash counters & shifts */
let shift;
test('cash: Reception and one Common counter exist; counters are configurable data (nothing hardcoded about coverage)', async () => {
  assert.deepEqual(counters.map((x) => x.code).sort(), ['COM', 'REC']);
  const l = await c.call('cashier', 'GET', '/finance/cash/counters'); assert.equal(l.status, 200); assert.equal(l.data.length, 2);
  assert.equal((await c.call('cashier', 'POST', '/finance/cash/counters', { code: 'X', name: 'X' })).status, 403);
  const n = await c.call('acc', 'POST', '/finance/cash/counters', { code: 'bar', name: 'Bar counter', kind: 'Other', departments: ['Bar'], coverageNote: 'chosen by hotel' }); assert.equal(n.status, 201); assert.equal(n.data.code, 'BAR');
  assert.equal((await c.call('acc', 'POST', '/finance/cash/counters', { code: 'BAR', name: 'dup' })).status, 409);
  assert.equal((await c.call('acc', 'PUT', `/finance/cash/counters/${n.data._id}`, { active: false })).status, 200);
});
test('cash: opening a shift - one open shift per cashier, idempotent, inactive / unassigned counters refused', async () => {
  const rec = counters.find((x) => x.code === 'REC'); const k = key();
  const s = await c.call('cashier', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 1000, label: 'Morning' }, k); assert.equal(s.status, 201); assert.equal(s.data.openingMinor, 100000); shift = s.data;
  const again = await c.call('cashier', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 1000 }, k); assert.equal(again.status, 200); assert.equal(again.data._id, shift._id);
  assert.equal((await c.call('cashier', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 5 }, key())).status, 409);
  const par = await Promise.all([1, 2, 3].map(() => c.call('acc', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 0 }, key()))); assert.equal(par.filter((x) => x.status === 201).length, 1);
  await c.call('acc', 'POST', `/finance/cash/shifts/${par.find((x) => x.status === 201).data._id}/close`, { countedAmount: 0 }, key());
  const bar = await M.CashCounter.findOne({ code: 'BAR' }); assert.equal((await c.call('acc', 'POST', '/finance/cash/shifts', { counter: String(bar._id), openingAmount: 0 }, key())).status, 400);
  assert.equal((await c.call('rec', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 0 }, key())).status, 403);
  assert.equal((await c.call('cashier', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 5 }, key())).status, 409, 'already has one open');
});
test('cash: expected cash is computed on the server from cash receipts / pay-outs only - non-cash, other cashiers, charges and pending records are excluded', async () => {
  const f = await mkFolio(9000);
  assert.equal((await gpay('cashier', f._id, 300, 'Cash')).status, 201);             // + cash in (guest)
  assert.equal((await gpay('cashier', f._id, 200, 'UPI')).status, 201);              // not cash
  assert.equal((await gpay('rec', f._id, 150, 'Cash')).status, 201);                 // another user's cash: NOT this shift
  await restCash('cashier', 12050, 'Cash');                                          // + restaurant cash 120.50
  await restCash('cashier', 7000, 'Card');                                           // not cash
  await M.Folio.updateOne({ _id: f._id }, { $push: { charges: { type: 'Room Service', amount: 999, source: 'restaurant-pos', sourceRef: `rb:${seq}:x` } } });   // posting: never cash
  const u = await user('cashier'); const v = await M.Vendor.findOne();
  const mkVp = (over) => M.VendorPayment.create({ paymentNumber: `T-VPB-${++seq}`, type: 'Payment', invoice: oid(), vendor: v._id, vendorName: v.name, department: 'Kitchen', amountMinor: 2500, paymentDate: day(today()), method: 'Cash', status: 'Posted', recordedBy: u._id, recordedByName: u.name, idempotencyKey: `vb-${seq}-${crypto.randomUUID()}`, postedAt: new Date(), ...over });
  await mkVp({});                                                                    // - cash out 25.00
  await mkVp({ status: 'Pending', amountMinor: 777700 });                            // pending: ignored
  await mkVp({ method: 'Bank Transfer', amountMinor: 88800 });                       // not cash
  const d = await c.call('cashier', 'GET', `/finance/cash/shifts/${shift._id}`); assert.equal(d.status, 200);
  assert.equal(d.data.live.cashInMinor, 30000 + 12050); assert.equal(d.data.live.cashOutMinor, 2500); assert.equal(d.data.live.expectedMinor, 100000 + 42050 - 2500);
  assert.ok(d.data.live.lines.every((l) => l.sourceRef.match(/^(gp|rp|vp|vr|rf|ex):/)));
  const un = await c.call('acc', 'GET', `/finance/cash/closing-report?from=${today()}&to=${today()}`); assert.ok(un.data.unattributedCash.rows.some((r) => r.amountMinor === 15000), 'the receptionist cash is unattributed, never guessed');
  assert.equal(un.data.unclosed.length, 1);
});
test('cash: approved adjustments change expected cash; pending ones do not; reasons are required', async () => {
  const bad = await c.call('cashier', 'POST', `/finance/cash/shifts/${shift._id}/adjustments`, { direction: 'in', amount: 10, reason: 'x' }, key()); assert.equal(bad.status, 400);
  const a = await c.call('cashier', 'POST', `/finance/cash/shifts/${shift._id}/adjustments`, { direction: 'out', amount: 40, reason: 'Petty cash for taxi' }, key()); assert.equal(a.status, 201);
  const live = async () => (await c.call('cashier', 'GET', `/finance/cash/shifts/${shift._id}`)).data.live.expectedMinor; const e0 = await live(); assert.equal(e0, 139550);
  assert.equal((await c.call('cashier', 'POST', `/finance/cash/adjustments/${a.data._id}/decide`, { approve: true })).status, 403);
  assert.equal((await c.call('acc', 'POST', `/finance/cash/adjustments/${a.data._id}/decide`, { approve: false })).status, 400);
  assert.equal((await c.call('acc', 'POST', `/finance/cash/adjustments/${a.data._id}/decide`, { approve: true, note: 'ok' })).status, 200); assert.equal(await live(), 139550 - 4000);
  assert.equal((await c.call('acc', 'POST', `/finance/cash/adjustments/${a.data._id}/decide`, { approve: true })).status, 409);
});
let closed;
test('cash: closing computes shortage / excess server-side, ignores client "expected", freezes an immutable snapshot, and is exactly-once', async () => {
  assert.equal((await c.call('rec', 'POST', `/finance/cash/shifts/${shift._id}/close`, { countedAmount: 1 }, key())).status, 403, "another user cannot close this cashier's shift");
  const k = key(); const body = { countedAmount: 1350, expectedAmount: 99999, expectedMinor: 1, note: 'Counted twice' };
  const rs = await Promise.all([1, 2, 3, 4].map((i) => c.call('cashier', 'POST', `/finance/cash/shifts/${shift._id}/close`, body, i === 1 ? k : key()))); assert.equal(rs.filter((x) => x.status === 200).length, 1); assert.equal(rs.filter((x) => x.status === 409).length, 3);
  closed = await M.CashierShift.findById(shift._id); assert.equal(closed.status, 'Closed'); assert.equal(closed.closing.expectedMinor, 135550); assert.equal(closed.closing.countedMinor, 135000); assert.equal(closed.closing.differenceMinor, -550); assert.equal(closed.closing.result, 'Shortage');
  assert.equal(closed.closing.snapshot.openingMinor, 100000); assert.equal(closed.closing.snapshot.cashInMinor, 42050); assert.equal(closed.closing.snapshot.cashOutMinor, 2500); assert.equal(closed.closing.snapshot.adjustmentsMinor, -4000); assert.equal(closed.closing.snapshot.lines.length, 3);
  const k2 = rs.find((x) => x.status === 200); assert.ok(k2); const again = await c.call('cashier', 'POST', `/finance/cash/shifts/${shift._id}/close`, { countedAmount: 1350 }, key()); assert.equal(again.status, 409);
  assert.equal(await M.CashierShift.countDocuments({ _id: shift._id, status: 'Closed' }), 1);
});
test('cash: a closed shift is never rewritten - late cash and post-close reconciliation appear beside the snapshot; original payments untouched', async () => {
  const snap = JSON.stringify((await M.CashierShift.findById(shift._id)).closing.toObject());
  const before = await M.Payment.countDocuments();
  const adj = await c.call('acc', 'POST', `/finance/cash/shifts/${shift._id}/adjustments`, { direction: 'out', amount: 5.5, reason: 'Found receipt for taxi advance' }, key()); assert.equal(adj.status, 201); assert.equal(adj.data.phase, 'post-close');
  assert.equal((await c.call('cashier', 'POST', `/finance/cash/shifts/${shift._id}/adjustments`, { direction: 'in', amount: 5, reason: 'Cashier cannot reconcile' }, key())).status, 403);
  assert.equal((await c.call('acc', 'POST', `/finance/cash/adjustments/${adj.data._id}/decide`, { approve: true })).status, 200);
  const d = await c.call('acc', 'GET', `/finance/cash/shifts/${shift._id}`); assert.equal(d.data.closing.differenceMinor, -550); assert.equal(d.data.postCloseAdjustmentsMinor, -550); assert.equal(d.data.reconciledDifferenceMinor, 0);
  assert.equal(JSON.stringify((await M.CashierShift.findById(shift._id)).closing.toObject()), snap); assert.equal(await M.Payment.countDocuments(), before);
});
test('cash: excess, balanced, manager close, cashier sees only own shifts, reports (cashier / counter / date / unclosed / history)', async () => {
  const rec = counters.find((x) => x.code === 'COM'); const s = await c.call('acc', 'POST', '/finance/cash/shifts', { counter: String(rec._id), openingAmount: 500 }, key()); await restCash('accounts', 10000, 'Cash');
  const cl = await c.call('gm', 'POST', `/finance/cash/shifts/${s.data._id}/close`, { countedAmount: 610 }, key()); assert.equal(cl.status, 200); assert.equal(cl.data.closing.result, 'Excess'); assert.equal(cl.data.closing.differenceMinor, 1000); assert.equal(cl.data.closedByManager, true);
  const mine = await c.call('cashier', 'GET', '/finance/cash/shifts'); const cid = String((await user('cashier'))._id); assert.ok(mine.data.rows.length >= 1 && mine.data.rows.every((r) => String(r.cashierId) === cid));
  assert.equal((await c.call('cashier', 'GET', `/finance/cash/shifts/${s.data._id}`)).status, 404); assert.equal((await c.call('cashier', 'GET', '/finance/cash/closing-report')).status, 403);
  const rep = await c.call('acc', 'GET', `/finance/cash/closing-report?from=${today()}&to=${today()}`); assert.equal(rep.status, 200); assert.ok(rep.data.byCashier.length >= 2 && rep.data.byCounter.length >= 2 && rep.data.byDate.length >= 1);
  assert.equal(rep.data.totals.shortageMinor, 550); assert.equal(rep.data.totals.excessMinor, 1000); assert.equal(rep.data.mismatches.length, 2);
  const st = await c.call('acc', 'GET', `/finance/cash/closing-status/${today()}`); assert.equal(st.data.allClosed, true); assert.equal(st.data.mismatch.shifts, 2); assert.equal(st.data.mismatch.netMinor, 450);
  const mm = await c.call('owner', 'GET', `/finance/cash/mismatch/${today()}`); assert.equal(mm.data.shortageMinor, 550);
  const csv = await c.raw('acc', 'GET', `/finance/export/cash-closing?from=${today()}&to=${today()}`); assert.equal(csv.status, 200); assert.ok(csv.text.includes('Shortage'));
});

/* ------------------------------------------------------------------ receivables */
let link; let rf;
test('receivables: reuse guest-profile names (no master record); bill a folio; no due date without configured credit terms', async () => {
  rf = await mkFolio(8000, true); const cand = await c.call('acc', 'GET', '/finance/receivables/candidates'); assert.ok(cand.data.some((x) => x.folioNumber === rf.folioNumber && x.corporate));
  assert.equal((await c.call('sales', 'GET', '/finance/receivables')).status, 403);
  const ta = await c.call('acc', 'POST', '/finance/receivables', { folio: String(rf._id), partyType: 'travel-agent' }, key()); assert.equal(ta.status, 400, 'no agent on the profile -> name required');
  const l = await c.call('acc', 'POST', '/finance/receivables', { folio: String(rf._id), partyType: 'corporate', invoiceRef: 'INV-77' }, key()); assert.equal(l.status, 201); link = l.data; assert.equal(link.billedMinor, 800000); assert.ok(link.partyName);
  assert.equal((await c.call('acc', 'POST', '/finance/receivables', { folio: String(rf._id), partyType: 'corporate' }, key())).status, 409);
  const list = await c.call('acc', 'GET', '/finance/receivables'); const row = list.data.rows.find((r) => r._id === link._id); assert.equal(row.dueDate, null); assert.match(row.dueStatus, /no credit terms/i); assert.equal(row.outstandingMinor, 800000);
  assert.equal(list.data.totals.corporateOutstandingMinor >= 800000, true);
  const pend = await c.call('acc', 'GET', '/finance/pending'); assert.ok(pend.data.rows.some((r) => r.type === 'Corporate receivable') && !pend.data.rows.some((r) => r.type === 'Guest folio' && r.ref === rf.folioNumber), 'not counted as a guest balance too');
});
test('receivables: partial payments become ONE Phase 3 payment each; no overpayment, even concurrently; revenue counts the receipt once', async () => {
  const k = key(); const p1 = await c.call('acc', 'POST', `/finance/receivables/${link._id}/payments`, { amount: 3000, method: 'Bank Transfer', reference: 'NEFT1' }, k); assert.equal(p1.status, 201); assert.ok(p1.data.payment);
  const rep = await c.call('acc', 'POST', `/finance/receivables/${link._id}/payments`, { amount: 3000, method: 'Bank Transfer', reference: 'NEFT1' }, k); assert.equal(rep.status, 200); assert.equal(rep.replayed, true);
  assert.equal(await M.Payment.countDocuments({ folio: rf._id }), 1); const f1 = await M.Folio.findById(rf._id); assert.equal(f1.totalPaid, 3000); assert.equal(f1.outstanding, 5000);
  const par = await Promise.all([1, 2, 3, 4].map(() => c.call('acc', 'POST', `/finance/receivables/${link._id}/payments`, { amount: 2000, method: 'Bank Transfer' }, key()))); assert.equal(par.filter((x) => x.status === 201).length, 2); assert.equal(par.filter((x) => x.status === 409).length, 2);
  const over = await c.call('acc', 'POST', `/finance/receivables/${link._id}/payments`, { amount: 1000.01, method: 'Bank Transfer' }, key()); assert.equal(over.status, 409);
  const d = await c.call('acc', 'GET', `/finance/receivables/${link._id}`); assert.equal(d.data.receivedMinor, 700000); assert.equal(d.data.outstandingMinor, 100000); assert.equal(d.data.payments.length, 3);
  await sync(); assert.equal(await M.FinanceTxn.countDocuments({ 'link.folio': rf._id, kind: 'guest-receipt' }), 3, 'one receipt per payment - the same money is not a second revenue event');
  assert.equal((await c.call('acc', 'POST', `/finance/receivables/${link._id}/cancel`, { reason: 'Billed in error' })).status, 409, 'cannot cancel with payments');
  const bad = await c.call('acc', 'POST', `/finance/receivables/${link._id}/payments`, { amount: 10, method: 'Bitcoin' }, key()); assert.equal(bad.status, 400);
});
test('receivables: ageing buckets; due dates appear only when credit days are configured; travel-agent vs corporate totals', async () => {
  const g = await M.Guest.findOne(); await M.Guest.updateOne({ _id: g._id }, { $set: { 'travelAgent.name': 'Sky Travels' } });
  const f2 = await M.Folio.create({ folioNumber: `T-FB-${++seq}`, guest: g._id, charges: [{ type: 'Room', amount: 4000 }], totalCharges: 4000, outstanding: 4000 });
  const l2 = await c.call('acc', 'POST', '/finance/receivables', { folio: String(f2._id), partyType: 'travel-agent', billedAmount: 2500 }, key()); assert.equal(l2.status, 201); assert.equal(l2.data.partyName, 'Sky Travels');
  await M.ReceivableLink.updateOne({ _id: l2.data._id }, { $set: { billedDate: day(new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10)) } });
  let r = await c.call('acc', 'GET', '/finance/receivables?partyType=travel-agent'); const row = r.data.rows.find((x) => x._id === l2.data._id); assert.equal(row.ageDays, 45); assert.equal(row.ageBucket, '31-60'); assert.equal(row.dueDate, null);
  assert.ok(r.data.ageing.find((a) => a.bucket === '31-60').travelAgentMinor >= 250000);
  await c.call('owner', 'PUT', '/finance/settings', { receivables: { creditDays: { 'travel-agent': 30 } } });
  r = await c.call('acc', 'GET', '/finance/receivables?partyType=travel-agent'); const r2 = r.data.rows.find((x) => x._id === l2.data._id); assert.ok(r2.dueDate); assert.equal(r2.dueStatus, 'Overdue');
  const co = await c.call('acc', 'GET', '/finance/receivables?partyType=corporate'); assert.ok(co.data.rows.every((x) => x.partyType === 'corporate'));
  await c.call('owner', 'PUT', '/finance/settings', { receivables: { creditDays: { 'travel-agent': null } } });
  const gr = await M.Role.findOne({ key: 'sales_manager' }); await M.Role.updateOne({ _id: gr._id }, { $addToSet: { permissions: 'finance.receivables.view' } });
  assert.equal((await c.call('sales', 'GET', '/finance/receivables')).status, 200, 'access is a documented permission decision, grantable per role'); await M.Role.updateOne({ _id: gr._id }, { $pull: { permissions: 'finance.receivables.view' } });
});

/* ------------------------------------------------------------------ bank reconciliation */
let acct; const csv = (rows) => `date,description,reference,debit,credit,balance\n${rows.join('\n')}`;
test('bank: accounts are plain configuration (last 4 digits only); import validates the whole file and rejects duplicates', async () => {
  assert.equal((await c.call('rec', 'POST', '/finance/bank/accounts', { name: 'X' })).status, 403);
  const a = await c.call('acc', 'POST', '/finance/bank/accounts', { name: 'Main current account', bankName: 'Demo Bank', accountLast4: '4321', openingBalance: 10000, linkedMethods: ['UPI'] }); assert.equal(a.status, 201); acct = a.data; assert.equal(acct.openingBalanceMinor, 1000000);
  assert.equal((await c.call('acc', 'POST', '/finance/bank/accounts', { name: 'Y', accountLast4: '12345678' })).status, 400); assert.equal((await c.call('acc', 'POST', '/finance/bank/accounts', { name: 'Main current account' })).status, 409);
  const imp = (csvText, id = acct._id) => c.call('acc', 'POST', `/finance/bank/accounts/${id}/import`, { csv: csvText, fileName: 's.csv' });
  assert.equal((await imp('date,debit\n2026-01-01,5')).status, 400);
  const bad = await imp(csv(['2026-01-05,ok,R1,0,100,', '2026-13-45,bad date,R2,0,50,'])); assert.equal(bad.status, 400); assert.equal(await M.BankStatementLine.countDocuments({ account: acct._id }), 0, 'nothing partial');
  assert.equal((await imp(csv(['2026-01-05,both,R3,10,10,']))).status, 400); assert.equal((await imp(csv(['2026-01-05,neg,R3,-5,0,']))).status, 400);
  const good = csv([`${today()},UPI settlement,UTR1,0,400.00,10400.00`, `${today()},UPI settlement,UTR2,0,400.00,10800.00`, `${today()},Bank charges,CHG,15.50,0,10784.50`, `${today()},Transfer to savings,TRF,2000,0,8784.50`]);
  const ok = await imp(good); assert.equal(ok.status, 201); assert.equal(ok.data.added, 4); assert.equal((await imp(good)).status, 409, 'same statement twice');
  const overlap = await imp(csv([`${today()},UPI settlement,UTR1,0,400.00,10400.00`, `${today()},UPI settlement,UTR2,0,400.00,10800.00`, `${today()},New row,UTR9,0,10,`])); assert.equal(overlap.status, 201); assert.equal(overlap.data.added, 1); assert.equal(overlap.data.duplicates, 2);
  assert.equal(await M.BankStatementLine.countDocuments({ account: acct._id }), 5, 'two identical rows inside one statement are both kept, overlaps are not repeated');
});
let upiTxn; let lines;
test('bank: matching is manual and exact; suggestions never auto-reconcile; one transaction can be reconciled once, even concurrently', async () => {
  const f = await mkFolio(3000); assert.equal((await gpay('rec', f._id, 400, 'UPI')).status, 201); assert.equal((await gpay('rec', f._id, 400, 'UPI')).status, 201); assert.equal((await gpay('rec', f._id, 400, 'Cash')).status, 201);
  await sync(); const txns = await M.FinanceTxn.find({ 'link.folio': f._id }).sort({ occurredAt: 1 }); upiTxn = txns.filter((t) => t.method === 'UPI'); const cashTxn = txns.find((t) => t.method === 'Cash');
  lines = await M.BankStatementLine.find({ account: acct._id, creditMinor: 40000 }).sort({ _id: 1 }); assert.equal(lines.length, 2);
  const sg = await c.call('acc', 'GET', `/finance/bank/lines/${lines[0]._id}/suggestions`); assert.equal(sg.status, 200); assert.ok(sg.data.suggestions.length >= 2); assert.equal((await M.BankStatementLine.findById(lines[0]._id)).status, 'Unmatched');
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${lines[0]._id}/match`, { sourceRefs: [cashTxn.sourceRef] })).status, 400, 'cash is not a bank transaction');
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${lines[0]._id}/match`, { sourceRefs: [upiTxn[0].sourceRef, upiTxn[1].sourceRef] })).status, 400, 'amounts must add up exactly');
  const race = await Promise.all([c.call('acc', 'POST', `/finance/bank/lines/${lines[0]._id}/match`, { sourceRefs: [upiTxn[0].sourceRef] }), c.call('acc', 'POST', `/finance/bank/lines/${lines[1]._id}/match`, { sourceRefs: [upiTxn[0].sourceRef] })]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]); assert.equal(await M.BankMatchItem.countDocuments({ sourceRef: upiTxn[0].sourceRef, active: true }), 1);
  const loser = race.findIndex((r) => r.status === 409); assert.equal((await M.BankStatementLine.findById(lines[loser]._id)).status, 'Unmatched', 'the loser is rolled back');
  const won = race.find((r) => r.status === 201); assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${lines[race.indexOf(won)]._id}/match`, { sourceRefs: [upiTxn[1].sourceRef] })).status, 409, 'row already matched');
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${lines[loser]._id}/match`, { sourceRefs: [upiTxn[1].sourceRef] })).status, 201);
  const un = await c.call('acc', 'GET', `/finance/bank/system-unmatched?account=${acct._id}&from=${today()}&to=${today()}`); assert.ok(!un.data.rows.some((r) => upiTxn.some((t) => t.sourceRef === r.sourceRef)));
});
test('bank: internal transfers / charges are excluded explicitly (never revenue or expense); undo needs a reason; reconciliation snapshots + locks and shows exceptions', async () => {
  const all = await M.BankStatementLine.find({ account: acct._id }).lean(); const trf = all.find((l) => l.description === 'Transfer to savings'); const chg = all.find((l) => l.description === 'Bank charges');
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${trf._id}/exclude`, { kind: 'internal-transfer', note: '' })).status, 400);
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${trf._id}/exclude`, { kind: 'internal-transfer', note: 'To savings account' })).status, 200); assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${chg._id}/exclude`, { kind: 'bank-charge', note: 'Monthly charge' })).status, 200);
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${trf._id}/exclude`, { kind: 'other', note: 'again' })).status, 409);
  const m = await M.BankMatch.findOne({ status: 'Active' }); assert.equal((await c.call('acc', 'POST', `/finance/bank/matches/${m._id}/undo`, { reason: 'x' })).status, 400);
  const net = 40000 + 40000 + 1000 - 1550 - 200000;  // credits 800+10 ; debits 15.50 + 2000
  const key1 = `r-${crypto.randomUUID()}`; const body = { from: today(), to: today(), statementClosing: (1000000 + net) / 100, note: 'Dec' };
  const r = await c.call('acc', 'POST', `/finance/bank/accounts/${acct._id}/reconcile`, body, { 'Idempotency-Key': key1 }); assert.equal(r.status, 201); assert.equal(r.data.differenceMinor, 0); assert.equal(r.data.snapshot.matched, 2); assert.equal(r.data.snapshot.excluded, 2); assert.equal(r.data.snapshot.unmatchedLines, 1); assert.equal(r.data.withExceptions, true, 'one unmatched row remains visible');
  const again = await c.call('acc', 'POST', `/finance/bank/accounts/${acct._id}/reconcile`, body, { 'Idempotency-Key': key1 }); assert.equal(again.replayed, true); assert.equal(await M.BankReconciliation.countDocuments({ account: acct._id }), 1);
  assert.equal((await c.call('acc', 'POST', `/finance/bank/matches/${m._id}/undo`, { reason: 'Matched wrongly' })).status, 409, 'locked by the completed reconciliation');
  const diff = await c.call('acc', 'POST', `/finance/bank/accounts/${acct._id}/reconcile`, { ...body, statementClosing: 1 }, key()); assert.equal(diff.data.differenceMinor !== 0, true); assert.equal(diff.data.withExceptions, true);
  const rep = await c.call('acc', 'GET', '/finance/bank/report'); assert.ok(rep.data.accounts[0].reconciliations.length >= 2);
  const l = await c.call('acc', 'GET', `/finance/bank/lines?account=${acct._id}&status=Unmatched`); assert.equal(l.data.rows.length, 1);
  const ex = await c.raw('acc', 'GET', `/finance/export/bank-unmatched?from=${today()}&to=${today()}&account=${acct._id}`); assert.equal(ex.status, 200);
});
test('bank: matches can be undone before reconciliation and the transaction becomes available again', async () => {
  const f = await mkFolio(500); await gpay('rec', f._id, 77, 'UPI'); await sync(); const t = await M.FinanceTxn.findOne({ 'link.folio': f._id });
  const imp = await c.call('acc', 'POST', `/finance/bank/accounts/${acct._id}/import`, { csv: csv([`${today()},UPI settlement,UTR77,0,77.00,`]) }); assert.equal(imp.status, 201);
  const line = await M.BankStatementLine.findOne({ account: acct._id, reference: 'UTR77' }); const m = await c.call('acc', 'POST', `/finance/bank/lines/${line._id}/match`, { sourceRefs: [t.sourceRef] }, key()); assert.equal(m.status, 201);
  assert.equal((await c.call('acc', 'POST', `/finance/bank/matches/${m.data._id}/undo`, { reason: 'Wrong settlement' })).status, 200); assert.equal((await M.BankStatementLine.findById(line._id)).status, 'Unmatched'); assert.equal(await M.BankMatchItem.countDocuments({ sourceRef: t.sourceRef, active: true }), 0);
  assert.equal((await c.call('acc', 'POST', `/finance/bank/lines/${line._id}/match`, { sourceRefs: [t.sourceRef] }, key())).status, 201);
});

/* ------------------------------------------------------------------ GST */
test('gst: no rates are invented; historical bill tax snapshots are used as stored and never recalculated; incomplete data is flagged', async () => {
  const mk = (over) => M.RestaurantBill.create({ billNumber: `T-G-${++seq}`, order: oid(), status: 'Final', settlement: 'Paid', totalMinor: 0, finalisedAt: new Date(), ...over });
  await mk({ totals: { gross: 1000, net: 1000, taxable: 800, tax: 40, total: 1040, taxes: [{ code: 'GST5', name: 'GST 5%', ratePercent: 5, amount: 40 }] }, totalMinor: 104000, taxSnapshot: { configured: true, taxes: [{ code: 'GST5', name: 'GST 5%', ratePercent: 5 }] } });
  await mk({ totals: { gross: 500, net: 500, taxable: 0, tax: 0, total: 500, taxes: [] }, totalMinor: 50000, taxSnapshot: { configured: false, taxes: [] } });
  const r0 = await c.call('acc', 'GET', `/finance/gst?from=${today()}&to=${today()}&department=Restaurant`); assert.equal(r0.status, 200);
  assert.equal(r0.data.summary.taxCollectedMinor, 4000); assert.equal(r0.data.summary.taxableValueMinor, 80000); assert.equal(r0.data.summary.nonTaxableValueMinor, 20000); assert.equal(r0.data.summary.noTaxDataValueMinor, 50000); assert.equal(r0.data.incomplete.length, 1);
  assert.ok(r0.data.warnings.some((w) => /No GST rates are configured/.test(w))); assert.deepEqual(r0.data.configuredRates, []); assert.equal(r0.data.byRate[0].inConfiguration, false);
  const set = await c.call('acc', 'PUT', '/finance/settings', { tax: { rates: [{ code: 'GST5', name: 'GST 5%', type: 'GST', ratePercent: 12, effectiveFrom: '2099-01-01', department: 'Restaurant', taxable: true }] } }); assert.equal(set.status, 200);
  const r1 = await c.call('acc', 'GET', `/finance/gst?from=${today()}&to=${today()}&department=Restaurant`); assert.equal(r1.data.summary.taxCollectedMinor, 4000, 'new configuration never recalculates history'); assert.equal(r1.data.byRate[0].inConfiguration, false, 'rate / date not in the catalogue is flagged, not changed');
  await c.call('acc', 'PUT', '/finance/settings', { tax: { rates: [{ code: 'GST5', name: 'GST 5%', type: 'GST', ratePercent: 5, effectiveFrom: '2020-01-01', taxable: true }] } });
  const r2 = await c.call('acc', 'GET', `/finance/gst?from=${today()}&to=${today()}&department=Restaurant`); assert.equal(r2.data.byRate[0].inConfiguration, true); assert.equal(r2.data.byDepartment[0].department, 'Restaurant'); assert.equal(r2.data.byDate.length, 1);
  assert.match(r2.data.disclaimer, /not a GST return/); assert.equal((await c.call('acc', 'PUT', '/finance/settings', { tax: { rates: [{ code: 'X', name: 'X', ratePercent: 150 }] } })).status, 400);
  const fo = await c.call('acc', 'GET', `/finance/gst?from=${today()}&to=${today()}&department=${encodeURIComponent('Front Office')}`); assert.ok(fo.data.rows.every((x) => x.department === 'Front Office') && fo.data.rows.some((x) => x.classification === 'No tax data'), 'room charges: value only, no fabricated tax');
  const ex = await c.raw('acc', 'GET', `/finance/export/gst?from=${today()}&to=${today()}&department=Restaurant`); assert.ok(ex.text.trim().split('\r\n').pop().endsWith('40.00'));
});

/* ------------------------------------------------------------------ P&L */
test('pnl: revenue = receipts - executed refunds; a guest settlement is one revenue event; vendor payment / invoice counted once; paid expenses only; transfers excluded', async () => {
  const p0 = await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`); assert.equal(p0.status, 200);
  const rev = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`); assert.equal(p0.data.revenue.netMinor, rev.data.totals.netCollectionsMinor); assert.equal(p0.data.revenue.refundsMinor, rev.data.totals.refundedMinor);
  const f = await mkFolio(1000); const base = p0.data.revenue.netMinor; await gpay('rec', f._id, 250, 'Cash'); await gpay('rec', f._id, 750, 'UPI');
  const p1 = await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`); assert.equal(p1.data.revenue.netMinor - base, 100000, 'settling a bill counts its cash once (no charge + payment double)');
  const v = await M.Vendor.findOne(); const inv = await M.VendorInvoice.create({ invoiceNumber: `T-VIN-${++seq}`, vendorInvoiceNumber: `PV-${seq}`, activeKey: `pv${seq}`, vendor: v._id, vendorSnapshot: { name: v.name }, department: 'Stores', invoiceDate: day(today()), lines: [{ description: 'Linen', quantity: 1, unitPriceMinor: 300000, subtotalMinor: 300000, totalMinor: 300000 }], totalMinor: 300000, paidMinor: 120000, outstandingMinor: 180000, status: 'Recorded', paymentStatus: 'Part-paid', idempotencyKey: `pv-${seq}` });
  const u = await user('purchase'); const pay = await M.VendorPayment.create({ paymentNumber: `T-VPP-${++seq}`, type: 'Payment', invoice: inv._id, vendor: v._id, vendorName: v.name, department: 'Stores', amountMinor: 120000, paymentDate: day(today()), method: 'Bank Transfer', status: 'Posted', recordedBy: u._id, idempotencyKey: `pp-${seq}`, postedAt: new Date() });
  const b = (await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`)).data; const stores = (x) => (x.purchases.byDepartment.find((d) => d.department === 'Stores') || {}).amountMinor || 0;
  assert.equal(stores(b) - stores(p1.data), 120000, 'payments basis: only the cash paid'); assert.equal(b.memo.otherPurchaseBasis, 'invoices'); assert.ok(b.memo.otherPurchaseBasisMinor >= 300000, 'the invoice is a memo, not added on top');
  await c.call('owner', 'PUT', '/finance/settings', { pnl: { purchaseBasis: 'invoices' } }); const bi = (await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`)).data; assert.equal(stores(bi) - stores(p1.data), 300000, 'invoice basis: the invoice once; the payment is not added'); await c.call('owner', 'PUT', '/finance/settings', { pnl: { purchaseBasis: 'payments' } });
  await M.VendorPayment.create({ paymentNumber: `T-VPP-${++seq}`, type: 'Reversal', invoice: inv._id, vendor: v._id, department: 'Stores', amountMinor: 20000, paymentDate: day(today()), method: 'Bank Transfer', reversalOf: pay._id, status: 'Posted', idempotencyKey: `pp-${++seq}`, postedAt: new Date() });
  assert.equal(stores((await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`)).data) - stores(p1.data), 100000, 'a reversal reduces the purchase cost');
  const ex = await c.call('acc', 'POST', '/finance/expenses', { department: 'Front Office', description: 'Courier', amount: 200, expenseDate: today(), paymentMethod: 'Cash' }, key()); const withReq = (await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`)).data;
  assert.equal(withReq.operatingExpenses.totalMinor, b.operatingExpenses.totalMinor, 'requested expense is not an expense yet'); assert.ok(withReq.memo.expensesRequestedMinor >= 20000);
  await c.call('gm', 'POST', `/approvals/${ex.data.approval}/approve`, {}); await c.call('acc', 'POST', `/finance/expenses/${ex.data._id}/pay`, { method: 'Cash' }); const paid = (await c.call('acc', 'GET', `/finance/pnl?from=${today()}&to=${today()}`)).data; assert.equal(paid.operatingExpenses.totalMinor - b.operatingExpenses.totalMinor, 20000);
  assert.equal(paid.result.netResultMinor, paid.revenue.netMinor - paid.purchases.totalMinor - paid.operatingExpenses.totalMinor - paid.repairCosts.includedMinor);
  assert.equal(paid.departments.reduce((s, d) => s + d.revenueMinor, 0), paid.revenue.netMinor); assert.ok(paid.memo.excludedBankRows.find((x) => x.kind === 'internal-transfer'), 'internal transfer is visible as excluded, not as revenue / expense');
  const lines = await c.call('acc', 'GET', `/finance/pnl/lines?section=purchases&from=${today()}&to=${today()}`); assert.ok(lines.data.rows.some((r) => r.sourceRef === `vp:${pay._id}`));
  const none = await c.call('acc', 'GET', '/finance/pnl?from=2020-01-01&to=2020-01-31'); assert.equal(none.data.revenue.netMinor, 0); assert.equal(none.data.result.netResultMinor, 0);
  assert.ok(paid.notIncluded.some((n) => /Salaries/.test(n))); assert.equal(JSON.stringify(paid).includes('salary'), true); assert.ok(!/"basicSalary"|"amountMinor":\d+,"salary/.test(JSON.stringify(paid)));
  assert.equal((await c.call('cashier', 'GET', '/finance/pnl')).status, 403);
});

/* ------------------------------------------------------------------ Phase 13 boundary, dashboard, projection recovery, migrations */
test('phase 13 boundary: stable read-only payment / revenue / closing summaries by business date; nothing is closed or posted', async () => {
  const r = await c.call('acc', 'GET', `/finance/phase13/${today()}`); assert.equal(r.status, 200);
  for (const k of ['cashierClosing', 'payments', 'revenue', 'departmentSummary', 'closingReferences']) assert.ok(k in r.data, k);
  assert.equal(r.data.cashierClosing.mismatch.shifts, 2); assert.ok(r.data.closingReferences.cashierShifts.length >= 2); assert.equal(r.data.revenue.basis, 'cash');
  const p = await c.call('acc', 'GET', `/finance/phase13/${today()}/payments`); assert.equal(p.status, 200); assert.equal(p.data.receivedMinor, r.data.revenue.receivedMinor);
  assert.equal((await c.call('acc', 'GET', '/finance/phase13/not-a-date')).status, 400); assert.equal((await c.call('rec', 'GET', `/finance/phase13/${today()}`)).status, 403);
  assert.equal(await M.RestaurantClosing.countDocuments(), 0); assert.equal((await c.call('acc', 'POST', `/finance/phase13/${today()}`, {})).status, 404);
});
test('dashboard: every section is built from real records and only for permitted users', async () => {
  const d = await c.call('acc', 'GET', '/finance/dashboard'); assert.equal(d.status, 200); const s = d.data.sections;
  for (const k of ['revenue', 'refunds', 'expenses', 'vendorPayables', 'budgets', 'cash', 'receivables', 'bank', 'gst']) assert.ok(s[k] && !s[k].error, `${k}: ${JSON.stringify(s[k])}`);
  assert.ok(s.revenue.totals.collectedMinor > 0); assert.equal(s.cash.totals.shifts >= 2, true); assert.ok(s.receivables.totals.outstandingMinor > 0);
  const gmView = await c.call('gm', 'GET', '/finance/dashboard'); assert.ok(gmView.data.sections.revenue);
});
test('projection: rebuild from persisted sources reproduces the same read model (replay / recovery); settings re-classify without touching sources', async () => {
  await sync(); const before = (await M.FinanceTxn.find().select('sourceRef amountMinor methodClass').lean()).map((x) => `${x.sourceRef}:${x.amountMinor}:${x.methodClass}`).sort();
  assert.equal((await c.call('cashier', 'POST', '/finance/admin/rebuild', { purge: true })).status, 403);
  const r = await c.call('owner', 'POST', '/finance/admin/rebuild', { purge: true }); assert.equal(r.status, 200); const after = (await M.FinanceTxn.find().select('sourceRef amountMinor methodClass').lean()).map((x) => `${x.sourceRef}:${x.amountMinor}:${x.methodClass}`).sort();
  assert.deepEqual(after, before); assert.equal(new Set(after.map((x) => x.split(':').slice(0, 2).join(':'))).size, after.length, 'unique source references');
  const pays = await M.Payment.countDocuments(); await c.call('owner', 'PUT', '/finance/settings', { methodClasses: { Cash: 'cash', Card: 'other', UPI: 'bank', 'Bank Transfer': 'bank' } }); assert.equal(await M.Payment.countDocuments(), pays);
  assert.equal((await M.FinanceTxn.findOne({ method: 'Card' }))?.methodClass ?? 'other', 'other'); await c.call('owner', 'PUT', '/finance/settings', { methodClasses: { Cash: 'cash', Card: 'bank', UPI: 'bank', 'Bank Transfer': 'bank' } });
});
test('migration: Phase 12 migration is additive and idempotent; custom roles are never touched; Expense approval is required; upgrade path from a Phase 11 database works', async () => {
  const cust = await M.Role.create({ key: 'custom_x', name: 'Custom X', department: 'Accounts', permissions: ['bills.view'] }); const rules = (await M.Property.findOne()).settings.approvalRules; assert.equal(rules.Expense.required, true); assert.equal(rules.Refund.required, true);
  const users = await M.User.countDocuments(); const roles = await M.Role.find().lean(); const r1 = await runMigrations(); const r2 = await runMigrations(); assert.equal(r2.rolePermissionGrants, 0); assert.equal(await M.User.countDocuments(), users);
  assert.deepEqual((await M.Role.findById(cust._id)).permissions, ['bills.view']); assert.equal(await M.CashCounter.countDocuments({ code: { $in: ['REC', 'COM'] } }), 2);
  // simulate a Phase 11 database: finance permissions + marker + rule + counters absent
  const acc = await M.Role.findOne({ key: 'accounts_manager' }); const keep = acc.permissions.filter((p) => !p.startsWith('finance.')); await M.Role.updateOne({ _id: acc._id }, { $set: { permissions: keep } }); await M.Migration.deleteMany({ key: /^phase12/ }); await M.CashCounter.deleteMany({});
  const p = await M.Property.findOne(); p.set('settings.approvalRules', { ...p.settings.approvalRules, Expense: { required: false, approverRoles: ['general_manager', 'hotel_owner'], thresholds: [] } }); p.markModified('settings'); await p.save(); await M.Permission.deleteMany({ code: /^finance\./ });
  const up = await runMigrations(); assert.ok(up.rolePermissionGrants > 0); assert.equal((await M.Permission.countDocuments({ code: /^finance\./ })) > 20, true); assert.ok((await M.Role.findOne({ key: 'accounts_manager' })).permissions.includes('finance.pnl.view')); assert.ok(!(await M.Role.findOne({ key: 'accounts_manager' })).permissions.includes('finance.refund.approve'));
  assert.equal((await M.Property.findOne()).settings.approvalRules.Expense.required, true); assert.equal(await M.CashCounter.countDocuments(), 2); assert.equal((await M.Role.findOne({ key: 'sales_manager' })).permissions.some((x) => x.startsWith('finance.')), false, 'Sales Manager gets no default finance access');
  assert.equal((await M.Role.findOne({ key: 'accounts_manager' })).permissions.some((x) => /salary/.test(x)), false); void roles; void r1;
});
