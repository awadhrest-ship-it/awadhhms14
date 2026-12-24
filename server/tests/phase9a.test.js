// Phase 9 (part A) - purchase requests, approval framework integration, budgets, vendors, quotations & comparison.
// Runs against a real MongoDB test database (see tests/helpers.js). Every assertion is executed; none are placeholders.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers');
const M = require('../models');

let c; let ids = {};
const key = () => ({ 'Idempotency-Key': `t-${crypto.randomUUID()}` });
const setSettings = (body) => c.call('owner', 'PUT', '/purchase/settings', body);
const rice = (q = 4, extra = {}) => ({ item: ids.rice, quantity: q, unit: 'bag', estUnitPrice: 2300, ...extra });
const newReq = (who = 'kitchen', lines = [rice()], body = {}) => c.call(who, 'POST', '/purchase/requests', { reason: 'Weekly stock', lines, ...body }, key());
const submit = (who, id) => c.call(who, 'POST', `/purchase/requests/${id}/submit`);
const approve = (who, arId) => c.call(who, 'POST', `/approvals/${arId}/approve`, {});
async function pending(who = 'kitchen', lines, body) { const r = await newReq(who, lines, body); assert.equal(r.status, 201, JSON.stringify(r)); const s = await submit(who, r.data._id); assert.equal(s.status, 200, JSON.stringify(s)); return { id: r.data._id, ar: s.approval._id, number: r.data.requestNumber, res: s }; }
async function approved(who, lines, body, approver = 'purchase') { const p = await pending(who, lines, body); const a = await approve(approver, p.ar); assert.equal(a.status, 200, JSON.stringify(a)); return p; }

test.before(async () => {
  c = await boot({ owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', purchase: 'purchase@awadhpalace.test', store: 'store@awadhpalace.test', acc: 'accounts@awadhpalace.test', fom: 'fom@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', kitchen: 'kitchen@awadhpalace.test', bar: 'barmanager@awadhpalace.test', rec: 'reception@awadhpalace.test' });
  const sku = async (s) => String((await M.InventoryItem.findOne({ sku: s }))._id);
  ids = { rice: await sku('DEMO-FD-RICE'), milk: await sku('DEMO-FD-MLK'), soap: await sku('DEMO-TOI-SOP') };
  ids.v1 = (await M.Vendor.findOne({ code: 'DEMO-V001' }))._id.toString(); ids.v2 = (await M.Vendor.findOne({ code: 'DEMO-V002' }))._id.toString();
});
test.after(async () => { await c.close(); });

/* ------------------------------------------------------------------ 9.1 requests */
test('request: multi-line with catalogue + non-catalogue lines; backend validates items, units, quantities, money and computes totals', async () => {
  const r = await newReq('kitchen', [rice(4), { item: ids.soap, quantity: 2, unit: 'box', estUnitPrice: '650.50' }, { nonCatalogue: true, description: 'Tandoor repair kit', quantity: 1, unit: 'kit', estUnitPrice: 1999.99 }]);
  assert.equal(r.status, 201); assert.match(r.data.requestNumber, /^PRQ-\d{4}$/); assert.equal(r.data.status, 'Draft'); assert.equal(r.data.department, 'Kitchen'); assert.equal(r.data.lines.length, 3);
  assert.equal(r.data.estTotalMinor, 4 * 230000 + 2 * 65050 + 199999); assert.equal(r.data.estTotal, 9200 + 1301 + 1999.99);   // computed by the server, in paise, never floating point
  assert.equal(r.data.lines[2].nonCatalogue, true); assert.equal(r.data.lines[2].item, undefined);                                 // a non-catalogue line never creates an inventory item
  assert.equal(await M.InventoryItem.countDocuments({ name: /Tandoor/ }), 0);
  assert.equal((await newReq('kitchen', [rice(0)])).status, 400);                                      // zero quantity
  assert.equal((await newReq('kitchen', [rice(-3)])).status, 400);
  assert.equal((await newReq('kitchen', [rice(1, { unit: 'litre' })])).status, 400);                   // no safe conversion bag -> litre
  assert.equal((await newReq('kitchen', [rice(1, { estUnitPrice: 12.345 })])).status, 400);           // 3 decimals
  assert.equal((await newReq('kitchen', [rice(1, { estUnitPrice: -5 })])).status, 400);
  assert.equal((await newReq('kitchen', [{ quantity: 1, unit: 'pcs', description: 'x' }])).status, 400);    // neither an item nor marked non-catalogue
  assert.equal((await newReq('kitchen', [])).status, 400);
  assert.equal((await newReq('kitchen', [{ item: '123', quantity: 1 }])).status, 400);
});
test('request: idempotent create (double click) returns the same request', async () => {
  const h = key(); const a = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'x', lines: [rice()] }, h); const b = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'x', lines: [rice()] }, h);
  assert.equal(a.status, 201); assert.equal(b.status, 200); assert.equal(b.replayed, true); assert.equal(a.data._id, b.data._id);
});
test('request: department permissions - requesters stay in their own department; no access without the permission', async () => {
  assert.equal((await newReq('rec')).status, 403);                                                       // receptionist: no purchase permission
  const mine = await newReq('kitchen'); const other = await newReq('hk', [rice(1)]);
  assert.equal((await newReq('fom', [rice()], { department: 'Kitchen' })).status, 403);                  // cannot raise for another department
  const kList = (await c.call('kitchen', 'GET', '/purchase/requests')).data; assert.ok(kList.every((x) => x.department === 'Kitchen'));
  assert.equal((await c.call('kitchen', 'GET', `/purchase/requests/${other.data._id}`)).status, 403);
  assert.equal((await c.call('kitchen', 'PUT', `/purchase/requests/${other.data._id}`, { reason: 'x', lines: [rice(2)] })).status, 403);
  assert.equal((await c.call('hk', 'GET', `/purchase/requests/${mine.data._id}`)).status, 403);
  assert.equal((await c.call('purchase', 'GET', `/purchase/requests/${mine.data._id}`)).status, 200);    // purchase.viewAll
  const all = (await c.call('purchase', 'GET', '/purchase/requests')).data; assert.ok(new Set(all.map((x) => x.department)).size > 1);
  assert.equal((await c.call('kitchen', 'GET', '/purchase/vendors')).status, 403);                       // requesters do not see vendors / quotations / orders
  assert.equal((await c.call('kitchen', 'GET', '/purchase/orders')).status, 403);
  const purchaseForKitchen = await newReq('purchase', [rice()], { department: 'Kitchen' }); assert.equal(purchaseForKitchen.status, 201);   // viewAll users may choose a department
});
test('request: submit goes through the Phase 1 approval framework (type Purchase); no extra approval system', async () => {
  const noReason = await c.call('kitchen', 'POST', '/purchase/requests', { lines: [rice()] }, key()); assert.equal((await submit('kitchen', noReason.data._id)).status, 400);
  const p = await pending(); const ar = await M.ApprovalRequest.findById(p.ar);
  assert.equal(ar.type, 'Purchase'); assert.equal(ar.referenceModel, 'PurchaseRequest'); assert.equal(ar.status, 'Pending'); assert.equal(ar.amount, 9200);
  assert.deepEqual([...ar.approverRoles].sort(), ['general_manager', 'hotel_owner', 'purchase_manager']);   // the three approvers named in the PDF - nothing else invented
  assert.equal((await submit('kitchen', p.id)).status, 409);                                              // double submit
  const pr = (await c.call('kitchen', 'GET', `/purchase/requests/${p.id}`)).data; assert.equal(pr.status, 'Pending Approval'); assert.equal(pr.versions.length, 1);
  assert.equal(await M.ApprovalRequest.countDocuments({ referenceId: p.id }), 1);
  assert.ok((await c.call('purchase', 'GET', '/approvals?status=Pending')).data.some((a) => a.type === 'Purchase'));
  const rt = await c.call('kitchen', 'GET', `/purchase/requests/${p.id}`); assert.equal(rt.data.canDecide, false);
  assert.equal((await c.call('purchase', 'GET', `/purchase/requests/${p.id}`)).data.canDecide, true);
});
test('approval: Purchase Manager, General Manager and Owner can each approve; everyone else cannot', async () => {
  for (const who of ['purchase', 'gm', 'owner']) {
    const p = await pending(); const a = await approve(who, p.ar); assert.equal(a.status, 200, who);
    const pr = (await c.call('purchase', 'GET', `/purchase/requests/${p.id}`)).data; assert.equal(pr.status, 'Approved'); assert.equal(pr.decision.byName.length > 0, true); assert.equal(pr.approvalHistory.at(-1).outcome, 'Approved');
  }
  const p = await pending();
  for (const who of ['kitchen', 'hk', 'fom', 'store', 'acc', 'rec']) assert.equal((await approve(who, p.ar)).status, 403, who);
  assert.equal((await c.call('purchase', 'GET', `/purchase/requests/${p.id}`)).data.status, 'Pending Approval');                  // nothing silently approved
  assert.equal((await approve('purchase', p.ar)).status, 200);
  assert.equal((await approve('gm', p.ar)).status, 400);                                                                           // already decided (the framework refuses a second decision)
});
test('approval: rejection keeps its reason and history; a rejected request can be revised and re-submitted', async () => {
  const p = await pending(); assert.equal((await c.call('gm', 'POST', `/approvals/${p.ar}/reject`, {})).status, 400);               // reason required
  assert.equal((await c.call('gm', 'POST', `/approvals/${p.ar}/reject`, { reason: 'Too much rice' })).status, 200);
  let pr = (await c.call('kitchen', 'GET', `/purchase/requests/${p.id}`)).data; assert.equal(pr.status, 'Rejected'); assert.equal(pr.decision.reason, 'Too much rice'); assert.equal(pr.approvalHistory[0].outcome, 'Rejected'); assert.equal(pr.approvalHistory[0].reason, 'Too much rice');
  const e = await c.call('kitchen', 'PUT', `/purchase/requests/${p.id}`, { reason: 'Reduced', lines: [rice(2)] }); assert.equal(e.status, 200); assert.equal(e.data.status, 'Draft'); assert.equal(e.data.version, 2);
  const s = await submit('kitchen', p.id); assert.equal(s.status, 200);
  pr = (await c.call('kitchen', 'GET', `/purchase/requests/${p.id}`)).data; assert.equal(pr.approvalHistory.length, 1); assert.equal(pr.versions.length, 2);   // rejection still on record; both submissions preserved
});
test('approval: a material change after submission withdraws / invalidates the approval; the submitted version is preserved; notes-only changes do not', async () => {
  const p = await pending();
  const note = await c.call('kitchen', 'PUT', `/purchase/requests/${p.id}`, { reason: 'Weekly stock', notes: 'deliver early', lines: [rice()] }); assert.equal(note.status, 200); assert.equal(note.data.status, 'Pending Approval'); assert.equal(note.data.version, 1);
  const ed = await c.call('kitchen', 'PUT', `/purchase/requests/${p.id}`, { reason: 'Weekly stock', lines: [rice(10)] });
  assert.equal(ed.status, 200); assert.equal(ed.data.status, 'Draft'); assert.equal(ed.data.version, 2); assert.equal(ed.data.approvalHistory.at(-1).outcome, 'Withdrawn');
  assert.equal((await M.ApprovalRequest.findById(p.ar)).status, 'Rejected');                              // the stale approval request is closed...
  assert.equal((await approve('purchase', p.ar)).status, 400);                                            // ...so it can no longer be approved
  const full = (await c.call('purchase', 'GET', `/purchase/requests/${p.id}`)).data; assert.equal(full.versions[0].snapshot.lines[0].quantity, 4);   // original submitted content preserved
  // an APPROVED request that is edited loses its approval
  const a = await approved('kitchen'); const e2 = await c.call('kitchen', 'PUT', `/purchase/requests/${a.id}`, { reason: 'Weekly stock', lines: [rice(5)] });
  assert.equal(e2.data.status, 'Draft'); assert.equal(e2.data.approvalHistory.map((h) => h.outcome).join(), 'Approved,Invalidated'); assert.equal(e2.data.approvedAt, undefined);
  // withdraw / cancel
  const w = await pending(); const wd = await c.call('kitchen', 'POST', `/purchase/requests/${w.id}/withdraw`); assert.equal(wd.data.status, 'Draft'); assert.equal((await approve('gm', w.ar)).status, 400);
  const cx = await pending(); assert.equal((await c.call('kitchen', 'POST', `/purchase/requests/${cx.id}/cancel`, {})).status, 400);
  assert.equal((await c.call('kitchen', 'POST', `/purchase/requests/${cx.id}/cancel`, { reason: 'Not needed' })).data.status, 'Cancelled'); assert.equal((await approve('gm', cx.ar)).status, 400);
  assert.equal((await c.call('kitchen', 'PUT', `/purchase/requests/${cx.id}`, { reason: 'x', lines: [rice(7)] })).status, 409);
});
test('approval rules are configurable and unconfigured rules never auto-approve (thresholds are not invented)', async () => {
  const s0 = (await c.call('purchase', 'GET', '/purchase/settings')).data;
  assert.equal(s0.approvalRule.configured, false); assert.deepEqual(s0.approvalRule.thresholds, []); assert.equal(s0.budget.enforcement, 'off'); assert.equal(s0.quotation.minimumQuotations, null); assert.ok(s0.unconfirmed.length >= 5);
  assert.equal((await c.call('purchase', 'PUT', '/purchase/settings', { budget: { enforcement: 'warn' } })).status, 403);   // only purchase.configure (GM / Owner)
  const big = await pending('kitchen', [rice(10, { estUnitPrice: 5000 })]); assert.equal((await M.ApprovalRequest.findById(big.ar)).status, 'Pending');   // any size: still waits for a human
  assert.equal((await approve('purchase', big.ar)).status, 200);
  // configure tiers: from ₹20,000 only the GM or Owner may approve
  const set = await setSettings({ approval: { thresholds: [{ minAmount: 20000, approverRoles: ['general_manager', 'hotel_owner'] }] } }); assert.equal(set.status, 200); assert.equal(set.data.approvalRule.configured, true);
  const noEst = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'x', lines: [{ item: ids.rice, quantity: 1, unit: 'bag' }] }, key()); assert.equal((await submit('kitchen', noEst.data._id)).status, 400);   // estimate needed to pick the level
  const small = await pending('kitchen', [rice(1)]); const large = await pending('kitchen', [rice(10, { estUnitPrice: 3000 })]);
  assert.deepEqual([...(await M.ApprovalRequest.findById(small.ar)).approverRoles].sort(), ['general_manager', 'hotel_owner', 'purchase_manager']);
  assert.deepEqual([...(await M.ApprovalRequest.findById(large.ar)).approverRoles].sort(), ['general_manager', 'hotel_owner']);
  assert.equal((await approve('purchase', large.ar)).status, 403); assert.equal((await approve('gm', large.ar)).status, 200);
  assert.equal((await setSettings({ approval: { approverRoles: ['bogus'] } })).status, 400);
  await setSettings({ approval: { thresholds: [] } });
});
test('approval: self-approval block is a setting (off by default - the PDF defines no such rule)', async () => {
  const p = await pending('purchase', [rice()], { department: 'Purchase' }); assert.equal((await approve('purchase', p.ar)).status, 200);   // allowed by default
  await c.call('owner', 'PUT', '/purchase/settings', { approval: { blockSelfApproval: true } });
  const q = await pending('purchase', [rice()], { department: 'Purchase' }); const r = await approve('purchase', q.ar); assert.equal(r.status, 403); assert.match(r.message, /own purchase request/);
  assert.equal((await c.call('purchase', 'GET', `/purchase/requests/${q.id}`)).data.canDecide, false); assert.equal((await approve('gm', q.ar)).status, 200);
  await c.call('owner', 'PUT', '/purchase/settings', { approval: { blockSelfApproval: false } });
});

/* ------------------------------------------------------------------ 9.1 budgets */
test('budgets: not configured by default; create / update keep history; requesters see only their department', async () => {
  let o = (await c.call('kitchen', 'GET', '/purchase/budgets/overview')).data; assert.deepEqual(o.notConfigured, ['Kitchen']); assert.equal(o.budgets.length, 0);
  const all = (await c.call('purchase', 'GET', '/purchase/budgets/overview')).data; assert.equal(all.budgets.length, 0); assert.ok(all.notConfigured.length >= 10);
  assert.equal((await c.call('kitchen', 'POST', '/purchase/budgets', { department: 'Kitchen', name: 'x', amount: 1, startDate: c.ymd(-30), endDate: c.ymd(30) })).status, 403);
  assert.equal((await c.call('gm', 'POST', '/purchase/budgets', { department: 'Kitchen', name: 'x', amount: 1, startDate: c.ymd(30), endDate: c.ymd(-30) })).status, 400);       // end before start
  assert.equal((await c.call('gm', 'POST', '/purchase/budgets', { department: 'Kitchen', name: 'x', amount: -1, startDate: c.ymd(-30), endDate: c.ymd(30) })).status, 400);
  const b = await c.call('gm', 'POST', '/purchase/budgets', { department: 'Kitchen', name: 'Kitchen ingredients', amount: 100000, periodLabel: 'Quarter', startDate: c.ymd(-30), endDate: c.ymd(60) });
  assert.equal(b.status, 201); assert.equal(b.data.amountMinor, 10000000); ids.budget = b.data._id;
  const u = await c.call('gm', 'PUT', `/purchase/budgets/${ids.budget}`, { amount: 120000, changeNote: 'Raised' }); assert.equal(u.status, 200); assert.equal(u.data.amount, 120000); assert.equal(u.data.history.length, 1); assert.equal(u.data.history[0].before.amountMinor, 10000000);
  o = (await c.call('kitchen', 'GET', '/purchase/budgets/overview')).data; assert.equal(o.budgets.length, 1); assert.deepEqual(o.notConfigured, []);
  assert.equal((await c.call('hk', 'GET', `/purchase/budgets/${ids.budget}`)).status, 403);
  assert.ok((await M.AuditLog.countDocuments({ entity: 'PurchaseBudget' })) >= 2);
});
test('budgets: enforcement is configuration - off never blocks, warn allows with a warning, block refuses; no budget never blocks', async () => {
  await c.call('gm', 'PUT', `/purchase/budgets/${ids.budget}`, { amount: 5000 });                    // small budget so the next request exceeds it
  let p = await newReq('kitchen', [rice(10, { estUnitPrice: 1000 })]); let s = await submit('kitchen', p.data._id); assert.equal(s.status, 200); assert.equal(s.budget.state, 'ok');            // off
  await setSettings({ budget: { enforcement: 'warn' } });
  p = await newReq('kitchen', [rice(10, { estUnitPrice: 1000 })]); s = await submit('kitchen', p.data._id); assert.equal(s.status, 200); assert.equal(s.budget.state, 'warn'); assert.match(s.budget.message, /budget/);
  await setSettings({ budget: { enforcement: 'block' } });
  p = await newReq('kitchen', [rice(10, { estUnitPrice: 1000 })]); s = await submit('kitchen', p.data._id); assert.equal(s.status, 409); assert.equal((await c.call('kitchen', 'GET', `/purchase/requests/${p.data._id}`)).data.status, 'Draft');
  const hkReq = await newReq('hk', [rice(10, { estUnitPrice: 1000 })]); assert.equal((await submit('hk', hkReq.data._id)).status, 200);                       // Housekeeping has no budget -> never blocked
  await setSettings({ budget: { enforcement: 'off' } }); await c.call('gm', 'PUT', `/purchase/budgets/${ids.budget}`, { amount: 1000000 });
});

/* ------------------------------------------------------------------ 9.2 vendors */
test('vendors: create, duplicate validation, update, deactivate (never deleted), permissions', async () => {
  assert.equal((await c.call('store', 'POST', '/purchase/vendors', { name: 'X' })).status, 403);
  const v = await c.call('purchase', 'POST', '/purchase/vendors', { name: 'Kanpur Dairy Co', contactPerson: 'R. Singh', phone: '9811111111', email: 'Sales@Dairy.test', address: 'Kanpur' }); assert.equal(v.status, 201); assert.match(v.data.code, /^VND-\d{4}$/); assert.equal(v.data.email, 'sales@dairy.test'); ids.v3 = v.data._id;
  assert.equal(v.data.paymentTerms, undefined); assert.equal(v.data.creditDays, undefined);                // nothing invented
  assert.equal((await c.call('purchase', 'POST', '/purchase/vendors', { name: ' kanpur   DAIRY co. ' })).status, 409);                       // same name, different case / spacing / punctuation
  assert.equal((await c.call('purchase', 'POST', '/purchase/vendors', { name: 'Other', code: v.data.code })).status, 409);
  assert.equal((await c.call('purchase', 'POST', '/purchase/vendors', { name: 'Bad Email', email: 'nope' })).status, 400);
  const up = await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v3}`, { name: 'Kanpur Dairy Company', phone: '9822222222', paymentTerms: '30 days', creditDays: 30 }); assert.equal(up.status, 200); assert.equal(up.data.code, v.data.code); assert.equal(up.data.creditDays, 30);
  assert.equal((await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v3}`, { name: 'Sharma General Traders (demo)' })).status, 409);
  assert.equal((await c.call('purchase', 'POST', `/purchase/vendors/${ids.v3}/active`, { active: false })).status, 400);                      // reason needed
  const d = await c.call('purchase', 'POST', `/purchase/vendors/${ids.v3}/active`, { active: false, reason: 'No longer used' }); assert.equal(d.data.active, false);
  assert.equal((await c.call('purchase', 'DELETE', `/purchase/vendors/${ids.v3}`)).status, 404);                                            // there is no delete
  assert.equal((await c.call('purchase', 'GET', '/purchase/vendors?active=false')).data.length, 1);
  assert.ok((await M.AuditLog.countDocuments({ entity: 'Vendor' })) >= 3);
});

/* ------------------------------------------------------------------ 9.2 quotations & comparison */
test('quotations: only for approved requests; several per request; vendor snapshot; inactive vendor refused; comparison shows differences without auto-selecting', async () => {
  const unapproved = await pending(); const pl0 = (await c.call('purchase', 'GET', `/purchase/requests/${unapproved.id}`)).data.lines[0]._id;
  const qb = (reqId, prLine, vendorId, price, extra = {}) => ({ requestId: reqId, vendorId, quotationDate: c.ymd(), lines: [{ prLine, unitPrice: price }], ...extra });
  assert.equal((await c.call('purchase', 'POST', '/purchase/quotations', qb(unapproved.id, pl0, ids.v1, 2000))).status, 409);              // request not approved yet
  const a = await approved('kitchen', [rice(4), { item: ids.soap, quantity: 2, unit: 'box', estUnitPrice: 650 }]); const pr = (await c.call('purchase', 'GET', `/purchase/requests/${a.id}`)).data; ids.pr = a.id; const [l1, l2] = pr.lines.map((l) => l._id);
  assert.equal((await c.call('kitchen', 'POST', '/purchase/quotations', qb(a.id, l1, ids.v1, 2000))).status, 403);
  const q1 = await c.call('purchase', 'POST', '/purchase/quotations', { requestId: a.id, vendorId: ids.v1, vendorRef: 'SGT/22', quotationDate: c.ymd(), validUntil: c.ymd(7), terms: 'Delivery in 3 days', charges: [{ label: 'Freight', amount: 150 }],
    lines: [{ prLine: l1, unitPrice: 2200, taxPercent: 5 }, { prLine: l2, unitPrice: 640 }] });
  assert.equal(q1.status, 201); assert.equal(q1.data.requestVersion, 1); assert.equal(q1.data.subtotalMinor, 4 * 220000 + 2 * 64000); assert.equal(q1.data.taxMinor, 44000); assert.equal(q1.data.chargesTotalMinor, 15000); assert.equal(q1.data.totalMinor, 880000 + 128000 + 44000 + 15000);
  const q2 = await c.call('purchase', 'POST', '/purchase/quotations', { requestId: a.id, vendorId: ids.v2, quotationDate: c.ymd(-10), validUntil: c.ymd(-1), lines: [{ prLine: l1, unitPrice: 2100 }] }); assert.equal(q2.status, 201);   // partial coverage, already expired
  assert.equal((await c.call('purchase', 'POST', '/purchase/quotations', qb(a.id, l1, ids.v3, 1))).status, 400);                        // inactive vendor
  assert.equal((await c.call('purchase', 'POST', '/purchase/quotations', { requestId: a.id, vendorId: ids.v1, quotationDate: c.ymd(), lines: [{ prLine: l1, unitPrice: 1 }, { prLine: l1, unitPrice: 2 }] })).status, 400);   // same item twice
  assert.equal((await c.call('purchase', 'POST', '/purchase/quotations', qb(a.id, '0'.repeat(24), ids.v1, 1))).status, 400);
  ids.q1 = q1.data._id; ids.q2 = q2.data._id; ids.l1 = l1; ids.l2 = l2;
  const cmp = (await c.call('purchase', 'GET', `/purchase/requests/${a.id}/comparison`)).data;
  assert.equal(cmp.quotations.length, 2); assert.equal(cmp.rows.length, 2); assert.equal(cmp.rows[0].differs, true); assert.equal(cmp.selection, null);                       // nothing is selected for the user
  const cq2 = cmp.quotations.find((x) => x.id === ids.q2); assert.equal(cq2.expired, true); assert.equal(cq2.complete, false); assert.equal(cq2.cells[l1].isLowestUnitPrice, true); assert.equal(cq2.cells[l1].aboveLowestMinor, 0);
  assert.equal(cmp.quotations.find((x) => x.id === ids.q1).cells[l1].aboveLowestMinor, 10000); assert.equal(cmp.quotations.find((x) => x.id === ids.q1).chargesTotalMinor, 15000);
  assert.equal((await c.call('purchase', 'GET', `/purchase/requests/${a.id}`)).data.selectedQuotation, undefined);
  // vendor edits never change a recorded quotation
  await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v1}`, { name: 'Sharma Traders Renamed', phone: '1' });
  const after = (await c.call('purchase', 'GET', `/purchase/quotations/${ids.q1}`)).data; assert.equal(after.vendorSnapshot.name, 'Sharma General Traders (demo)'); assert.equal(after.totalMinor, 1067000);
  await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v1}`, { name: 'Sharma General Traders (demo)', phone: '9000000001' });
});
test('quotations: selection needs a reason, is recorded with a snapshot, can be replaced (history kept), and the cheapest is never forced', async () => {
  assert.equal((await c.call('purchase', 'POST', `/purchase/requests/${ids.pr}/select-quotation`, { quotationId: ids.q1 })).status, 400);                 // reason required
  assert.equal((await c.call('kitchen', 'POST', `/purchase/requests/${ids.pr}/select-quotation`, { quotationId: ids.q1, reason: 'x y z' })).status, 403);
  const s1 = await c.call('purchase', 'POST', `/purchase/requests/${ids.pr}/select-quotation`, { quotationId: ids.q1, reason: 'Covers every item; faster delivery' }); assert.equal(s1.status, 200); assert.match(s1.data.comparisonNumber, /^QCP-\d{4}$/);
  assert.equal(s1.data.snapshot.quotations.length, 2); assert.equal((await M.VendorQuotation.findById(ids.q1)).status, 'Selected'); assert.equal((await M.VendorQuotation.findById(ids.q2)).status, 'Not Selected');
  const s2 = await c.call('purchase', 'POST', `/purchase/requests/${ids.pr}/select-quotation`, { quotationId: ids.q2, reason: 'Changed our mind' }); assert.equal(s2.status, 200);
  const cmp = (await c.call('purchase', 'GET', `/purchase/requests/${ids.pr}/comparison`)).data; assert.equal(cmp.history.length, 2); assert.equal(cmp.selection.selectedQuotation, ids.q2); assert.equal(cmp.history.filter((h) => h.active).length, 1);
  assert.equal((await M.VendorQuotation.findById(ids.q1)).status, 'Not Selected');
  await c.call('purchase', 'POST', `/purchase/requests/${ids.pr}/select-quotation`, { quotationId: ids.q1, reason: 'Final choice' });
  // revised quotation keeps its earlier revision
  const rev = await c.call('purchase', 'PUT', `/purchase/quotations/${ids.q1}`, { requestId: ids.pr, vendorId: ids.v1, quotationDate: c.ymd(), changeReason: 'Vendor revised', lines: [{ prLine: ids.l1, unitPrice: 2150 }, { prLine: ids.l2, unitPrice: 640 }], charges: [{ label: 'Freight', amount: 150 }] });
  assert.equal(rev.status, 200); assert.equal(rev.data.rev, 2); assert.equal(rev.data.revisions.length, 1); assert.equal(rev.data.revisions[0].snapshot.lines[0].unitPriceMinor, 220000);
  assert.equal((await c.call('purchase', 'POST', `/purchase/quotations/${ids.q2}/withdraw`, {})).status, 400);
  assert.equal((await c.call('purchase', 'POST', `/purchase/quotations/${ids.q2}/withdraw`, { reason: 'Expired' })).data.status, 'Withdrawn');
  assert.ok((await M.AuditLog.countDocuments({ entity: 'QuotationComparison' })) >= 3);
});
test('quotations: editing the request after approval makes its quotations stale (cannot be selected)', async () => {
  const a = await approved('kitchen', [rice(2)]); const pl = (await c.call('purchase', 'GET', `/purchase/requests/${a.id}`)).data.lines[0]._id;
  const q = await c.call('purchase', 'POST', '/purchase/quotations', { requestId: a.id, vendorId: ids.v1, quotationDate: c.ymd(), lines: [{ prLine: pl, unitPrice: 2000 }] });
  await c.call('kitchen', 'PUT', `/purchase/requests/${a.id}`, { reason: 'Weekly stock', lines: [rice(3)] }); const s2 = await submit('kitchen', a.id); await approve('purchase', s2.approval._id);
  const cmp = (await c.call('purchase', 'GET', `/purchase/requests/${a.id}/comparison`)).data; assert.equal(cmp.quotations[0].stale, true);
  assert.equal((await c.call('purchase', 'POST', `/purchase/requests/${a.id}/select-quotation`, { quotationId: q.data._id, reason: 'try it' })).status, 409);
});
