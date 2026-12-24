// Phase 12 (part A) - revenue & payments, refunds, expenses, vendor read model, budgets, permissions. Real MongoDB, real HTTP, no placeholders.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers');
const M = require('../models');
const F = require('../services/finance');

let c; const key = () => ({ 'Idempotency-Key': `t-${crypto.randomUUID()}` }); const oid = () => new M.Folio()._id;
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const day = (iso) => new Date(`${iso}T00:00:00.000Z`);
let folio; let seq = 0;
const mkRestPayment = async (amountMinor, method = 'Cash', who = 'cashier') => { const u = await M.User.findOne({ email: `${who}@awadhpalace.test` }); const bill = oid(); return M.RestaurantPayment.create({ bill, order: oid(), billNumber: `T-RB-${++seq}`, amount: amountMinor / 100, amountMinor, method, idempotencyKey: `t${seq}-${crypto.randomUUID()}`, receivedBy: u._id, receivedByName: u.name, receivedAt: new Date(), businessDate: today() }); };
const guestPay = (who, amount, method = 'Cash') => c.call(who, 'POST', `/bills/${folio._id}/payment`, { amount, method, reference: `G${++seq}` });
const find = async (ref) => { await F.projection.sync({ force: true }); return M.FinanceTxn.findOne({ sourceRef: ref }); };

test.before(async () => {
  c = await boot({ owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', acc: 'accounts@awadhpalace.test', cashier: 'cashier@awadhpalace.test', rec: 'reception@awadhpalace.test', sales: 'sales@awadhpalace.test', purchase: 'purchase@awadhpalace.test', fom: 'fom@awadhpalace.test', director: 'director@awadhpalace.test' });
  folio = await M.Folio.findOne({ outstanding: { $gt: 500 } }); assert.ok(folio, 'seed has an outstanding folio');
});
test.after(async () => { await c.close(); });

/* ------------------------------------------------------------------ revenue & payments */
test('revenue: guest + restaurant payments appear once, with exact paise, and the read model is idempotent', async () => {
  const before = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`); assert.equal(before.status, 200);
  const r = await guestPay('rec', 100.5, 'Cash'); assert.equal(r.status, 201);
  const rp = await mkRestPayment(25025, 'UPI');
  const after = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`);
  assert.equal(after.data.totals.collectedMinor - before.data.totals.collectedMinor, 10050 + 25025);
  const dept = Object.fromEntries(after.data.byDepartment.map((d) => [d.department, d.collectedMinor]));
  assert.ok(dept['Front Office'] >= 10050 && dept.Restaurant >= 25025);
  const n = await M.FinanceTxn.countDocuments(); await F.projection.sync({ force: true, deep: true }); await F.projection.sync({ force: true, deep: true }); assert.equal(await M.FinanceTxn.countDocuments(), n);   // replay creates nothing
  assert.ok(await M.FinanceTxn.findOne({ sourceRef: `rp:${rp._id}` }));
  const pm = Object.fromEntries(after.data.byMethod.map((m) => [m.method, m])); assert.equal(pm.UPI.methodClass, 'bank'); assert.equal(pm.Cash.methodClass, 'cash');
});
test('revenue: a room-service folio posting is a CHARGE, never a receipt, and the posted restaurant bill is not counted twice', async () => {
  const f = await M.Folio.create({ folioNumber: `T-F-${++seq}`, guest: folio.guest, charges: [{ type: 'Room Service', amount: 777, source: 'restaurant-pos', sourceRef: `rb:t${seq}:charge` }], totalCharges: 777, outstanding: 777 });
  const bill = await M.RestaurantBill.create({ billNumber: `T-B-${++seq}`, order: oid(), status: 'Final', settlement: 'Posted to Room', totalMinor: 77700, balanceMinor: 0, finalisedAt: new Date(), totals: { net: 777, total: 777 }, posting: { state: 'Posted', folio: f._id } });
  const base = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`);
  assert.equal(await M.FinanceTxn.countDocuments({ 'link.folio': f._id }), 0);                                   // no receipt exists for the posting
  assert.ok(base.data.chargesRaised.folio.byType['Room Service'] >= 77700); assert.ok(base.data.chargesRaised.restaurantDirect.postedToRoomExcluded >= 77700);
  assert.ok(base.data.outstanding.guestFolioMinor >= 77700, 'the owed amount is outstanding, not revenue');
  await M.RestaurantBill.deleteOne({ _id: bill._id });
});
test('revenue: outstanding / pending payments are separate from collected revenue; bar sales are not revenue', async () => {
  const p = await c.call('acc', 'GET', '/finance/pending'); assert.equal(p.status, 200); assert.ok(p.data.rows.some((r) => r.type === 'Guest folio')); assert.ok(p.data.totalMinor > 0);
  const o = await c.call('acc', 'GET', `/finance/revenue`); assert.ok(/not revenue yet|not decided/i.test(o.data.notes.join(' '))); assert.equal(o.data.chargesRaised.bar.billed, false);
  assert.equal(o.data.basis, 'cash'); assert.ok(o.data.outstanding.guestFolioMinor > 0);
});
test('revenue: daily / weekly / monthly summaries add up to the totals', async () => {
  const o = await c.call('acc', 'GET', `/finance/revenue?from=${today().slice(0, 7)}-01&to=${today()}`); const t = o.data.totals.collectedMinor;
  assert.equal(o.data.daily.reduce((s, d) => s + d.collectedMinor, 0), t); assert.equal(o.data.weekly.reduce((s, d) => s + d.collectedMinor, 0), t); assert.equal(o.data.monthly.reduce((s, d) => s + d.collectedMinor, 0), t);
  assert.equal(o.data.byDepartment.reduce((s, d) => s + d.collectedMinor, 0), t); assert.equal(o.data.byMethod.reduce((s, d) => s + d.collectedMinor, 0), t);
  const bad = await c.call('acc', 'GET', '/finance/revenue?from=2026-05-02&to=2026-05-01'); assert.equal(bad.status, 400);
});

/* ------------------------------------------------------------------ refunds */
let payRef;
test('refund: requires approval, links the original, and never edits the original payment', async () => {
  const pay = await guestPay('rec', 400, 'UPI'); assert.equal(pay.status, 201); const p = await M.Payment.findOne({ folio: folio._id }).sort({ createdAt: -1 }); payRef = `gp:${p._id}`; await find(payRef);
  const before = JSON.stringify(p.toObject());
  const noKey = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 100, reason: 'Guest overcharged' }); assert.equal(noKey.status, 400);
  const k = key(); const r = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 100, reason: 'Guest overcharged' }, k); assert.equal(r.status, 201); assert.equal(r.data.status, 'Pending Approval'); assert.ok(r.data.approval);
  const again = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 100, reason: 'Guest overcharged' }, k); assert.equal(again.status, 200); assert.equal(again.replayed, true); assert.equal(again.data._id, r.data._id);
  assert.equal(await M.Refund.countDocuments({ sourceRef: payRef }), 1);
  const ex = await c.call('acc', 'POST', `/finance/refunds/${r.data._id}/execute`, { method: 'UPI' }); assert.equal(ex.status, 409);          // pending is not executable
  assert.equal(await M.FinanceTxn.countDocuments({ sourceRef: `rf:${r.data._id}` }), 0);
  const ar = await M.ApprovalRequest.findById(r.data.approval); assert.equal(ar.type, 'Refund'); assert.ok(ar.approverRoles.includes('general_manager'));
  assert.equal(JSON.stringify((await M.Payment.findById(p._id)).toObject()), before);
  globalThis.__refund = r.data;
});
test('refund: only an approver can approve (API-level); approval ≠ payout; execution is exactly-once and creates a traceable outflow', async () => {
  const r = globalThis.__refund; const bad = await c.call('acc', 'POST', `/approvals/${r.approval}/approve`, {}); assert.equal(bad.status, 403);
  assert.equal((await M.Refund.findById(r._id)).status, 'Pending Approval');
  const ok = await c.call('gm', 'POST', `/approvals/${r.approval}/approve`, {}); assert.equal(ok.status, 200); const a = await M.Refund.findById(r._id); assert.equal(a.status, 'Approved'); assert.ok(a.decidedBy);
  assert.equal(await M.FinanceTxn.countDocuments({ sourceRef: `rf:${r._id}` }), 0, 'approved is not paid out');
  const noPerm = await c.call('cashier', 'POST', `/finance/refunds/${r._id}/execute`, { method: 'UPI' }); assert.equal(noPerm.status, 403);
  const results = await Promise.all([1, 2, 3, 4].map(() => c.call('acc', 'POST', `/finance/refunds/${r._id}/execute`, { method: 'UPI', reference: 'UTR1' })));
  assert.ok(results.every((x) => x.status === 200)); assert.equal(results.filter((x) => !x.replayed).length, 1);
  const t = await M.FinanceTxn.find({ sourceRef: `rf:${r._id}` }); assert.equal(t.length, 1); assert.equal(t[0].direction, 'out'); assert.equal(t[0].amountMinor, 10000); assert.equal(t[0].link.refundOf, payRef);
  const orig = await M.Payment.findOne({ _id: payRef.slice(3) }); assert.equal(orig.amount, 400);
  const bad2 = await c.call('gm', 'POST', `/approvals/${r.approval}/approve`, {}); assert.equal(bad2.status, 400);
});
test('refund: cannot exceed the refundable amount - including pending requests and concurrent ones; rejection releases the reservation', async () => {
  const over = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 301, reason: 'Too much refund' }, key()); assert.equal(over.status, 409);            // 400 original - 100 already
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => c.call('acc', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 100, reason: 'Concurrent attempt' }, key())));
  const won = rs.filter((x) => x.status === 201); assert.equal(won.length, 3); assert.equal(rs.filter((x) => x.status === 409).length, 2);            // 300 left => exactly three
  const led = await M.RefundLedger.findOne({ sourceRef: payRef }); assert.equal(led.reservedMinor, 40000);
  const rej = await c.call('gm', 'POST', `/approvals/${won[0].data.approval}/reject`, { reason: 'Not justified' }); assert.equal(rej.status, 200);
  assert.equal((await M.RefundLedger.findOne({ sourceRef: payRef })).reservedMinor, 30000); assert.equal((await M.Refund.findById(won[0].data._id)).status, 'Rejected');
  const cx = await c.call('acc', 'POST', `/finance/refunds/${won[1].data._id}/cancel`, { reason: 'Raised by mistake' }); assert.equal(cx.status, 200); assert.equal((await M.RefundLedger.findOne({ sourceRef: payRef })).reservedMinor, 20000);
  const x2 = await c.call('acc', 'POST', `/finance/refunds/${won[1].data._id}/cancel`, { reason: 'Raised by mistake' }); assert.equal(x2.status, 409); assert.equal((await M.RefundLedger.findOne({ sourceRef: payRef })).reservedMinor, 20000);
});
test('refund: net collections subtract EXECUTED refunds only; an unapproved refund is not money movement', async () => {
  const o = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`); assert.equal(o.data.totals.refundedMinor, 10000); assert.equal(o.data.totals.netCollectionsMinor, o.data.totals.collectedMinor - 10000);
  assert.ok(o.data.refunds.pendingApprovalMinor >= 10000);
  const l = await c.call('acc', 'GET', '/finance/refunds'); assert.ok(l.data.rows.length >= 4); assert.equal(l.data.summary.executedMinor, 10000);
  const none = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: 'gp:000000000000000000000000', amount: 1, reason: 'Nothing here' }, key()); assert.equal(none.status, 404);
  const rp = await mkRestPayment(5000, 'Cash'); const rr = await c.call('acc', 'POST', '/finance/refunds', { sourceRef: `rp:${rp._id}`, amount: 50.01, reason: 'More than paid' }, key()); assert.equal(rr.status, 409);
});

/* ------------------------------------------------------------------ expenses */
test('expense: requires approval; unapproved never counts as paid; approved is not paid; paid is exactly-once', async () => {
  const body = { department: 'Housekeeping', description: 'Mop heads', amount: 1250.5, expenseDate: today(), paymentMethod: 'Cash', category: 'Supplies' };
  const e = await c.call('acc', 'POST', '/finance/expenses', body, key()); assert.equal(e.status, 201); assert.equal(e.data.status, 'Requested'); assert.equal(e.data.amountMinor, 125050);
  assert.equal((await M.ApprovalRequest.findById(e.data.approval)).type, 'Expense');
  const pre = await c.call('acc', 'POST', `/finance/expenses/${e.data._id}/pay`, { method: 'Cash' }); assert.equal(pre.status, 409);
  assert.equal(await M.FinanceTxn.countDocuments({ sourceRef: `ex:${e.data._id}` }), 0);
  assert.equal((await c.call('acc', 'POST', `/approvals/${e.data.approval}/approve`, {})).status, 403);
  assert.equal((await c.call('gm', 'POST', `/approvals/${e.data.approval}/approve`, {})).status, 200); assert.equal((await M.Expense.findById(e.data._id)).status, 'Approved');
  assert.equal(await M.FinanceTxn.countDocuments({ sourceRef: `ex:${e.data._id}` }), 0, 'approved is not paid');
  assert.equal((await c.call('cashier', 'POST', `/finance/expenses/${e.data._id}/pay`, { method: 'Cash' })).status, 403);
  const rs = await Promise.all([1, 2, 3].map(() => c.call('acc', 'POST', `/finance/expenses/${e.data._id}/pay`, { method: 'Cash', reference: 'V-1' }))); assert.ok(rs.every((x) => x.status === 200)); assert.equal(rs.filter((x) => !x.replayed).length, 1);
  const t = await M.FinanceTxn.find({ sourceRef: `ex:${e.data._id}` }); assert.equal(t.length, 1); assert.equal(t[0].methodClass, 'cash'); assert.equal(t[0].direction, 'out');
  const rep = await c.call('acc', 'GET', '/finance/expenses'); assert.ok(rep.data.summary.byStatus.find((s) => s.status === 'Paid'));
});
test('expense: idempotent create, validation, rejection, cancellation, no future dates, configured categories enforced', async () => {
  const k = key(); const b = { department: 'Kitchen', description: 'Gas refill', amount: 900, expenseDate: today() };
  const a = await c.call('acc', 'POST', '/finance/expenses', b, k); const a2 = await c.call('acc', 'POST', '/finance/expenses', b, k); assert.equal(a.data._id, a2.data._id); assert.equal(await M.Expense.countDocuments({ description: 'Gas refill' }), 1);
  assert.equal((await c.call('acc', 'POST', '/finance/expenses', { ...b, amount: 0 }, key())).status, 400); assert.equal((await c.call('acc', 'POST', '/finance/expenses', { ...b, amount: 10.123 }, key())).status, 400);
  assert.equal((await c.call('acc', 'POST', '/finance/expenses', { ...b, expenseDate: '2999-01-01' }, key())).status, 400); assert.equal((await c.call('acc', 'POST', '/finance/expenses', { ...b, department: 'Nowhere' }, key())).status, 400);
  assert.equal((await c.call('gm', 'POST', `/approvals/${a.data.approval}/reject`, { reason: 'Not needed' })).status, 200); assert.equal((await M.Expense.findById(a.data._id)).status, 'Rejected');
  assert.equal((await c.call('acc', 'POST', `/finance/expenses/${a.data._id}/pay`, { method: 'Cash' })).status, 409);
  assert.equal((await c.call('owner', 'PUT', '/finance/settings', { expenses: { categories: ['Supplies', 'Repairs'] } })).status, 200);
  assert.equal((await c.call('acc', 'POST', '/finance/expenses', { ...b, category: 'Bogus' }, key())).status, 400); assert.equal((await c.call('acc', 'POST', '/finance/expenses', b, key())).status, 400, 'category required once configured');
  const ok = await c.call('acc', 'POST', '/finance/expenses', { ...b, category: 'Repairs' }, key()); assert.equal(ok.status, 201);
  const cx = await c.call('acc', 'POST', `/finance/expenses/${ok.data._id}/cancel`, { reason: 'Duplicate entry' }); assert.equal(cx.status, 200); assert.equal((await M.ApprovalRequest.findById(ok.data.approval)).status, 'Rejected');
  await c.call('owner', 'PUT', '/finance/settings', { expenses: { categories: [] } });
});
test('expense: receipts are attached through the protected file route; others cannot read them', async () => {
  const e = await c.call('acc', 'POST', '/finance/expenses', { department: 'Maintenance', description: 'Pipe fittings', amount: 300, expenseDate: today() }, key());
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${c.base}/api/finance/expenses/${e.data._id}/files?name=r.png`, { method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${c.tokens.acc}` }, body: png }); assert.equal(up.status, 201); const att = (await up.json()).data;
  const get = (who) => fetch(`${c.base}/api/files/${att._id}`, { headers: { Authorization: `Bearer ${c.tokens[who]}` } });
  assert.equal((await get('acc')).status, 200); assert.equal((await get('gm')).status, 200); assert.equal((await get('rec')).status, 403); assert.equal((await get('cashier')).status, 403);
  assert.equal((await fetch(`${c.base}/api/files/${att._id}`)).status, 401);
  const bad = await fetch(`${c.base}/api/finance/expenses/${e.data._id}/files`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', Authorization: `Bearer ${c.tokens.acc}` }, body: Buffer.from('not a pdf') }); assert.equal(bad.status, 400);
  const detail = await c.call('acc', 'GET', `/finance/expenses/${e.data._id}`); assert.equal(detail.data.attachments.length, 1);
});

/* ------------------------------------------------------------------ vendor payments & budgets (Phase 9 read model) */
let inv;
test('vendor: Phase 9 payments / reversals are read as-is (no second ledger); reversal stays a traceable inflow, never revenue', async () => {
  const v = await M.Vendor.findOne({ code: 'DEMO-V001' }); const u = await M.User.findOne({ email: 'purchase@awadhpalace.test' });
  inv = await M.VendorInvoice.create({ invoiceNumber: `T-VIN-${++seq}`, vendorInvoiceNumber: `V-${seq}`, activeKey: `t${seq}`, vendor: v._id, vendorSnapshot: { name: v.name }, department: 'Kitchen', invoiceDate: day(today()), lines: [{ description: 'Rice', quantity: 1, unitPriceMinor: 500000, subtotalMinor: 500000, totalMinor: 500000 }], totalMinor: 500000, paidMinor: 200000, outstandingMinor: 300000, status: 'Recorded', paymentStatus: 'Part-paid', idempotencyKey: `t-inv-${seq}` });
  const p = await M.VendorPayment.create({ paymentNumber: `T-VPY-${++seq}`, type: 'Payment', invoice: inv._id, invoiceNumber: inv.invoiceNumber, vendor: v._id, vendorName: v.name, department: 'Kitchen', amountMinor: 200000, paymentDate: day(today()), method: 'Bank Transfer', status: 'Posted', recordedBy: u._id, recordedByName: u.name, idempotencyKey: `t-vp-${seq}`, postedAt: new Date() });
  await M.VendorPayment.create({ paymentNumber: `T-VPY-${++seq}`, type: 'Payment', invoice: inv._id, vendor: v._id, vendorName: v.name, department: 'Kitchen', amountMinor: 999900, paymentDate: day(today()), method: 'Cash', status: 'Pending', idempotencyKey: `t-vp-${seq}` });
  const before = JSON.stringify((await M.VendorInvoice.findById(inv._id)).toObject());
  const pay = await c.call('acc', 'GET', '/finance/vendor/payments'); assert.equal(pay.status, 200); assert.ok(pay.data.rows.some((r) => r.paymentNumber === p.paymentNumber)); assert.ok(!pay.data.rows.some((r) => r.amountMinor === 999900), 'pending is not shown');
  const pb = await c.call('acc', 'GET', '/finance/vendor/payables'); assert.ok(pb.data.rows.some((r) => r.invoiceNumber === inv.invoiceNumber && r.outstandingMinor === 300000));
  const rev = await M.VendorPayment.create({ paymentNumber: `T-VPY-${++seq}`, type: 'Reversal', invoice: inv._id, vendor: v._id, vendorName: v.name, department: 'Kitchen', amountMinor: 50000, paymentDate: day(today()), method: 'Bank Transfer', reversalOf: p._id, status: 'Posted', recordedBy: u._id, idempotencyKey: `t-vp-${++seq}`, postedAt: new Date() });
  const vp = await find(`vp:${p._id}`); const vr = await find(`vr:${rev._id}`); assert.equal(vp.direction, 'out'); assert.equal(vr.direction, 'in'); assert.equal(vr.kind, 'vendor-reversal'); assert.equal(vr.link.refundOf, `vp:${p._id}`);
  assert.equal(await M.FinanceTxn.countDocuments({ sourceModel: 'VendorPayment', sourceId: { $in: [] } }), 0);
  const o = await c.call('acc', 'GET', `/finance/revenue?from=${today()}&to=${today()}`); assert.ok(!o.data.byDepartment.some((d) => d.department === 'Kitchen'), 'vendor money is never revenue');
  assert.equal(JSON.stringify((await M.VendorInvoice.findById(inv._id)).toObject()), before, 'Phase 9 invoice untouched'); assert.equal((await M.VendorInvoice.findById(inv._id)).outstandingMinor, 300000);
  assert.ok(!(await c.call('acc', 'GET', '/finance/vendor/payments')).data.rows.find((r) => r.type === 'Payment' && r.amountMinor !== 200000 && r._id === String(p._id)));
});
test('budgets: reuse Phase 9 budgets; purchase commitment and expenses stay separate; utilisation / over-budget / owner are configurable', async () => {
  const pb = await c.call('purchase', 'GET', '/purchase/budgets/overview'); const b = await c.call('gm', 'POST', '/purchase/budgets', { department: 'Housekeeping', name: 'HK test', amount: 1000, startDate: `${today().slice(0, 7)}-01`, endDate: `${today().slice(0, 4)}-12-31`, periodLabel: 'Custom' }); assert.equal(b.status, 201, JSON.stringify(b));
  const ov = await c.call('acc', 'GET', '/finance/budgets?department=Housekeeping'); const row = ov.data.rows.find((r) => r.name === 'HK test'); assert.ok(row);
  assert.equal(row.expenses.paidMinor, 125050); assert.equal(row.overBudget, true); assert.equal(row.utilisedMinor, row.purchase.commitmentMinor + row.expenses.approvedUnpaidMinor + row.expenses.paidMinor); assert.ok(row.utilisationPercent > 100); assert.equal(row.remainingMinor, 100000 - row.utilisedMinor);
  const after = await c.call('purchase', 'GET', '/purchase/budgets/overview'); const figs = (r) => JSON.stringify(r.data.budgets.filter((x) => x.name !== 'HK test').map((x) => x.figures)); assert.equal(figs(after), figs(pb), 'Phase 9 figures unchanged by finance');
  assert.equal((await c.call('acc', 'PUT', `/finance/budgets/${b.data._id}/meta`, { ownerName: 'Housekeeping Manager', note: 'Monthly' })).status, 200);
  assert.equal((await c.call('acc', 'GET', '/finance/budgets?department=Housekeeping')).data.rows.find((r) => r.name === 'HK test').owner.name, 'Housekeeping Manager');
  assert.ok((await c.call('acc', 'GET', '/finance/budgets')).data.notConfigured.length > 0);
});

/* ------------------------------------------------------------------ security */
test('security: finance APIs are permission-gated; Sales / Receptionist / Director get nothing by default; salary stays hidden from Accounts', async () => {
  for (const who of ['sales', 'rec', 'director', 'fom']) for (const path of ['/finance/dashboard', '/finance/revenue', '/finance/payments', '/finance/refunds', '/finance/expenses', '/finance/bank/accounts', '/finance/gst', '/finance/pnl', '/finance/receivables']) { const r = await c.call(who, 'GET', path); assert.equal(r.status, 403, `${who} ${path}`); }
  assert.equal((await c.call(null, 'GET', '/finance/revenue')).status, 401);
  const cash = await c.call('cashier', 'GET', '/finance/revenue'); assert.equal(cash.status, 403); assert.equal((await c.call('cashier', 'GET', '/finance/pnl')).status, 403); assert.equal((await c.call('cashier', 'POST', '/finance/refunds', { sourceRef: payRef, amount: 1, reason: 'Not mine to ask' }, key())).status, 403);
  const accRole = await M.Role.findOne({ key: 'accounts_manager' }); assert.ok(!accRole.permissions.some((p) => p.startsWith('staff.salary')), 'no salary permission'); assert.ok(!accRole.permissions.includes('finance.refund.approve')); assert.ok(accRole.permissions.includes('finance.pnl.view'));
  const gm = await M.Role.findOne({ key: 'general_manager' }); assert.ok(gm.permissions.includes('finance.refund.approve') && gm.permissions.includes('finance.expense.approve'));
  assert.equal((await c.call('acc', 'PUT', '/finance/settings', { tax: { rates: [] } })).status, 200);
  assert.equal((await c.call('cashier', 'PUT', '/finance/settings', { tax: { rates: [] } })).status, 403);
  const body = JSON.stringify((await c.call('acc', 'GET', '/finance/dashboard')).data); assert.ok(!/salary/i.test(body));
});
test('security: approval decisions and finance actions are audited', async () => {
  const a = await M.AuditLog.find({ module: 'Finance' }); assert.ok(a.length >= 6); assert.ok(a.some((x) => x.entity === 'Refund')); assert.ok(await M.AuditLog.findOne({ module: 'Approvals', action: 'approve', entityLabel: /Refund/ }));
});
test('security: CSV exports need the matching permission, escape formulas, and totals equal the screen', async () => {
  assert.equal((await c.raw('rec', 'GET', '/finance/export/payments')).status, 403); assert.equal((await c.raw('cashier', 'GET', '/finance/export/payments')).status, 403);
  const t = await c.raw('acc', 'GET', `/finance/export/payments?from=${today()}&to=${today()}`); assert.equal(t.status, 200); assert.match(t.headers['content-type'], /text\/csv/);
  const lines = t.text.replace('\uFEFF', '').trim().split('\r\n'); const total = lines[lines.length - 1].split(',').pop(); const screen = await c.call('acc', 'GET', `/finance/payments?from=${today()}&to=${today()}&limit=200`);
  assert.equal(Number(total), screen.data.rows.reduce((s, r) => s + r.amountMinor, 0) / 100);
  await M.FinanceTxn.updateOne({ sourceRef: payRef }, { $set: { reference: '=HYPERLINK("http://x")' } }); const t2 = await c.raw('acc', 'GET', `/finance/export/payments?from=${today()}&to=${today()}`); assert.ok(t2.text.includes(`'=HYPERLINK`)); assert.ok(!/,=HYPERLINK/.test(t2.text));
});
