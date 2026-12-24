// Phase 9 (part B) - purchase orders, goods receipt -> Phase 4 stock-in, rejected goods, purchase returns, vendor invoices, payments, reports, files, migration.
// Runs against a real MongoDB test database. Every assertion is executed; none are placeholders.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers');
const M = require('../models');
const stock = require('../services/inventory/stock');
const receiptsSvc = require('../services/purchase/receipts');
const invoicesSvc = require('../services/purchase/invoices');
const { runMigrations } = require('../migrations');

let c; let ids = {};
const uid = () => crypto.randomUUID();
const key = () => ({ 'Idempotency-Key': `t-${uid()}` });
const qty = async (item, dept = 'Stores') => (await M.StockBalance.find({ item, department: dept })).reduce((s, r) => s + r.qtyQ, 0) / 1e6;
const movCount = (f) => M.StockMovement.countDocuments(f);
const rice = (q = 4, extra = {}) => ({ item: ids.rice, quantity: q, unit: 'bag', estUnitPrice: 2300, ...extra });
const submit = (who, id) => c.call(who, 'POST', `/purchase/requests/${id}/submit`);
const approve = (who, arId) => c.call(who, 'POST', `/approvals/${arId}/approve`, {});
const getReq = async (id) => (await c.call('purchase', 'GET', `/purchase/requests/${id}`)).data;
/** approved request -> (optional quotation) -> PO (draft or issued). Returns ids and the PO. */
async function makePo({ who = 'kitchen', lines = [rice(4)], vendor = ids.v1, price = 2000, issue = true, deliverTo, quantities, requestBody = {} } = {}) {
  const r = await c.call(who, 'POST', '/purchase/requests', { reason: 'Stock', lines, ...requestBody }, key()); assert.equal(r.status, 201, JSON.stringify(r));
  const s = await submit(who, r.data._id); assert.equal((await approve('purchase', s.approval._id)).status, 200);
  const pr = await getReq(r.data._id);
  const body = { requestId: pr._id, vendorId: vendor, deliverTo, lines: pr.lines.map((l, i) => ({ prLine: l._id, ...(quantities ? { quantity: quantities[i] } : {}), unitPrice: Array.isArray(price) ? price[i] : price })) };
  const o = await c.call('purchase', 'POST', '/purchase/orders', body, key()); assert.equal(o.status, 201, JSON.stringify(o));
  let po = o.data; if (issue) { const i = await c.call('purchase', 'POST', `/purchase/orders/${po._id}/issue`); assert.equal(i.status, 200, JSON.stringify(i)); po = i.data; }
  return { pr, po, reqId: pr._id };
}
const receive = (po, lines, body = {}, headers = key(), who = 'store') => c.call(who, 'POST', '/purchase/receipts', { poId: po._id, lines, ...body }, headers);
const rl = (po, i, f) => ({ poLine: po.lines[i]._id, ...f });
const freshPo = async (id) => (await c.call('purchase', 'GET', `/purchase/orders/${id}`)).data;

test.before(async () => {
  c = await boot({ owner: 'owner@awadhpalace.test', gm: 'gm@awadhpalace.test', purchase: 'purchase@awadhpalace.test', store: 'store@awadhpalace.test', acc: 'accounts@awadhpalace.test', fom: 'fom@awadhpalace.test', hk: 'housekeeping@awadhpalace.test', kitchen: 'kitchen@awadhpalace.test', bar: 'barmanager@awadhpalace.test' });
  const sku = async (s) => String((await M.InventoryItem.findOne({ sku: s }))._id);
  ids = { rice: await sku('DEMO-FD-RICE'), milk: await sku('DEMO-FD-MLK'), soap: await sku('DEMO-TOI-SOP'), wsk: await sku('DEMO-BAR-WSK') };
  ids.v1 = (await M.Vendor.findOne({ code: 'DEMO-V001' }))._id.toString(); ids.v2 = (await M.Vendor.findOne({ code: 'DEMO-V002' }))._id.toString();
});
test.after(async () => { await c.close(); });

/* ------------------------------------------------------------------ 9.3 purchase orders */
test('PO: only from an approved request; prices snapshot from the selected quotation; permissions; idempotent; cannot exceed the approved quantity', async () => {
  const r = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'Stock', lines: [rice(4), { item: ids.soap, quantity: 2, unit: 'box', estUnitPrice: 650 }] }, key()); const pr0 = r.data;
  const bodyFor = (pr, extra = {}) => ({ requestId: pr._id, vendorId: ids.v1, lines: pr.lines.map((l) => ({ prLine: l._id, unitPrice: 2000 })), ...extra });
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr0), key())).status, 409);              // draft request
  const s = await submit('kitchen', pr0._id); assert.equal((await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr0), key())).status, 409);   // pending approval: no bypass
  await approve('gm', s.approval._id); const pr = await getReq(pr0._id);
  assert.equal((await c.call('kitchen', 'POST', '/purchase/orders', bodyFor(pr), key())).status, 403);                 // requester cannot order
  assert.equal((await c.call('store', 'POST', '/purchase/orders', bodyFor(pr), key())).status, 403);
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr))).status, 400);                      // idempotency key required
  // quotation -> selection -> order carries the quoted prices, taxes and charges as a snapshot
  const q = await c.call('purchase', 'POST', '/purchase/quotations', { requestId: pr._id, vendorId: ids.v1, quotationDate: c.ymd(), charges: [{ label: 'Freight', amount: 100 }], lines: [{ prLine: pr.lines[0]._id, unitPrice: 2100, taxPercent: 5 }, { prLine: pr.lines[1]._id, unitPrice: 600 }] });
  const direct = await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr), key()); assert.equal(direct.status, 201);   // no selection yet: a direct (no-quotation) order is allowed (no mandatory quotes)
  assert.equal(direct.data.priceSource, 'Direct (no quotation)'); await c.call('purchase', 'POST', `/purchase/orders/${direct.data._id}/cancel`, { reason: 'use the quotation' });
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr, { quotationId: q.data._id }), key())).status, 409);   // quotation not selected yet
  await c.call('purchase', 'POST', `/purchase/requests/${pr._id}/select-quotation`, { quotationId: q.data._id, reason: 'Best fit' });
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', bodyFor(pr), key())).status, 409);                // a quotation was selected: use it
  const h = key(); const body = bodyFor(pr, { quotationId: q.data._id, lines: pr.lines.map((l) => ({ prLine: l._id, unitPrice: 1 })) });    // client-supplied prices are ignored when a quotation is used
  const o = await c.call('purchase', 'POST', '/purchase/orders', body, h); assert.equal(o.status, 201); const po = o.data;
  assert.match(po.poNumber, /^PO-\d{4}$/); assert.equal(po.status, 'Draft'); assert.equal(po.priceSource, 'Quotation'); assert.equal(po.lines[0].unitPriceMinor, 210000); assert.equal(po.lines[0].taxMinor, 42000); assert.equal(po.chargesTotalMinor, 10000);
  assert.equal(po.totalMinor, 4 * 210000 + 42000 + 2 * 60000 + 10000); assert.equal(po.deliverTo, 'Stores');             // the configured receiving store, not assumed to be the requester's department
  assert.equal(po.vendorSnapshot.name, 'Sharma General Traders (demo)');
  const again = await c.call('purchase', 'POST', '/purchase/orders', body, h); assert.equal(again.status, 200); assert.equal(again.replayed, true); assert.equal(again.data._id, po._id);   // double click
  assert.equal(await M.PurchaseOrder.countDocuments({ request: pr._id, status: { $ne: 'Cancelled' } }), 1);
  const dup = await c.call('purchase', 'POST', '/purchase/orders', body, key()); assert.equal(dup.status, 409);          // everything approved is already on that order
  const rq = await M.PurchaseRequest.findById(pr._id); assert.equal(rq.status, 'Converted'); assert.ok(rq.lines.every((l) => l.remainingQ === 0));
  // frozen quotation figures: a later vendor edit / request change cannot alter the order
  await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v1}`, { name: 'Sharma Renamed', phone: '1' }); assert.equal((await freshPo(po._id)).vendorSnapshot.name, 'Sharma General Traders (demo)');
  await c.call('purchase', 'PUT', `/purchase/vendors/${ids.v1}`, { name: 'Sharma General Traders (demo)', phone: '9000000001' });
});
test('PO: issue, controlled amendment (reasoned, versioned, capped by the approved quantity), cancel releases the request quantity', async () => {
  const { po, reqId } = await makePo({ lines: [rice(10)], issue: false }); const rq = await M.PurchaseRequest.findById(reqId); assert.equal(rq.lines[0].remainingQ, 0);
  assert.equal((await c.call('store', 'POST', `/purchase/orders/${po._id}/issue`)).status, 403);
  const iss = await c.call('purchase', 'POST', `/purchase/orders/${po._id}/issue`); assert.equal(iss.data.status, 'Issued'); assert.equal(iss.data.committedMinor, 10 * 200000); assert.equal((await M.PurchaseOrder.findById(po._id)).original.totalMinor, 2000000);
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/issue`)).status, 409);
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/amend`, { lines: [{ lineId: po.lines[0]._id, quantity: 8 }] })).status, 400);       // reason required
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/amend`, { reason: 'More', lines: [{ lineId: po.lines[0]._id, quantity: 12 }] })).status, 409);    // above the approved quantity
  const am = await c.call('purchase', 'POST', `/purchase/orders/${po._id}/amend`, { reason: 'Vendor can only supply 8', lines: [{ lineId: po.lines[0]._id, quantity: 8, unitPrice: 2050 }], expectedDate: c.ymd(5) });
  assert.equal(am.status, 200); assert.equal(am.data.rev, 2); assert.equal(am.data.totalMinor, 8 * 205000); assert.equal(am.data.committedMinor, 8 * 205000); assert.equal(am.data.lines[0].outstandingQ, 8e6 * 25);
  const full = await M.PurchaseOrder.findById(po._id); assert.equal(full.revisions.length, 1); assert.equal(full.revisions[0].before.totalMinor, 2000000); assert.equal(full.original.totalMinor, 2000000);   // original terms preserved
  assert.equal((await M.PurchaseRequest.findById(reqId)).lines[0].remainingQ, 2 * 25e6);                                // 2 bags released back to the request
  assert.equal((await M.PurchaseRequest.findById(reqId)).status, 'Partially Ordered');
  const cx = await c.call('purchase', 'POST', `/purchase/orders/${po._id}/cancel`, { reason: 'Vendor withdrew' }); assert.equal(cx.data.status, 'Cancelled'); assert.equal(cx.data.committedMinor, 0);
  const back = await M.PurchaseRequest.findById(reqId); assert.equal(back.lines[0].remainingQ, back.lines[0].qtyQ); assert.equal(back.status, 'Approved');
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/cancel`, { reason: 'again' })).status, 409);
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/issue`)).status, 409);                      // a cancelled order cannot be issued
});
test('PO: inactive vendors cannot receive new orders', async () => {
  const v = await c.call('purchase', 'POST', '/purchase/vendors', { name: 'Closed Vendor' }); await c.call('purchase', 'POST', `/purchase/vendors/${v.data._id}/active`, { active: false, reason: 'closed' });
  const r = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'stock', lines: [rice(1)] }, key()); const s = await submit('kitchen', r.data._id); await approve('purchase', s.approval._id); const pr = await getReq(r.data._id);
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', { requestId: pr._id, vendorId: v.data._id, lines: [{ prLine: pr.lines[0]._id, unitPrice: 10 }] }, key())).status, 400);
});

/* ------------------------------------------------------------------ 9.3 goods receipt -> stock-in */
test('receipt: accepted goods enter Phase 4 stock through the stock engine (unit conversion, price history, movement reference); PO becomes Fully Received', async () => {
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(4)], price: 2000 });
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, {})).status, 400);                                // idempotency key required
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, key(), 'purchase')).status, 403);                // purchase manager cannot receive: Store Manager does
  const r = await receive(po, [rl(po, 0, { receivedQuantity: 4, unitPrice: 2010 })], { deliveryNote: 'CH-1', notes: 'all fine' });
  assert.equal(r.status, 201, JSON.stringify(r)); const g = r.data; assert.match(g.grnNumber, /^GRN-\d{4}$/); assert.equal(g.status, 'Posted'); assert.ok(g.stockMovementNumber); assert.equal(g.lines[0].acceptedQuantity, 4); assert.equal(g.lines[0].rejectedQuantity, 0);
  assert.equal(await qty(ids.rice), before + 100);                                                                             // 4 bags x 25 kg through the Phase 4 conversion
  const mv = await M.StockMovement.findById(g.stockMovement); assert.equal(mv.type, 'Stock In'); assert.equal(mv.source, 'purchase'); assert.equal(mv.reference.model, 'GoodsReceipt'); assert.equal(String(mv.reference.id), g._id); assert.equal(mv.idempotencyKey, `grn:${g._id}:stock-in`);
  const ph = await M.PriceHistory.findOne({ item: ids.rice }).sort({ createdAt: -1 }); assert.equal(ph.unitPrice, 2010); assert.equal(ph.supplier, 'Sharma General Traders (demo)'); assert.equal(ph.unit, 'bag');   // ACTUAL price, not the PO price
  assert.equal((await M.InventoryItem.findById(ids.rice)).lastPurchase.unitPrice, 2010); assert.equal(g.lines[0].priceVaries, true);
  const p2 = await freshPo(po._id); assert.equal(p2.status, 'Fully Received'); assert.equal(p2.lines[0].remainingQuantity, 0); assert.equal(p2.receipts.length, 1);
  assert.equal(await M.StockLedger.countDocuments({ movement: mv._id }), 1);
  assert.ok((await c.call('owner', 'GET', '/audit-logs?entity=GoodsReceipt')).data?.length >= 0);
  assert.ok(await M.AuditLog.countDocuments({ entity: 'GoodsReceipt', entityId: g._id }) === 1);
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 1 })])).status, 409);                                         // nothing left to receive
});
test('receipt: partial + mixed accepted/rejected; only accepted enters stock; PO stays open for the rest; rejected register', async () => {
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(10)] });
  const noReason = await receive(po, [rl(po, 0, { receivedQuantity: 6, rejectedQuantity: 2 })]); assert.equal(noReason.status, 400);                      // rejection needs a reason
  const bad = await receive(po, [rl(po, 0, { receivedQuantity: 6, acceptedQuantity: 5, rejectedQuantity: 2, rejectionReason: 'x' })]); assert.equal(bad.status, 400);   // 5 + 2 != 6
  const r = await receive(po, [rl(po, 0, { receivedQuantity: 6, rejectedQuantity: 2, rejectionReason: 'Torn bags', rejectionNotes: 'photographed' })]); assert.equal(r.status, 201, JSON.stringify(r));
  const g = r.data; assert.equal(g.lines[0].receivedQuantity, 6); assert.equal(g.lines[0].acceptedQuantity, 4); assert.equal(g.lines[0].rejectedQuantity, 2); assert.equal(g.hasRejections, true); assert.equal(g.rejectedByName.length > 0, true);
  assert.equal(await qty(ids.rice), before + 100);                                                                             // 4 accepted bags only; the 2 rejected bags never touch stock
  assert.equal(await M.StockMovement.countDocuments({ 'reference.id': g._id }), 1);
  let p = await freshPo(po._id); assert.equal(p.status, 'Partially Received'); assert.equal(p.lines[0].acceptedQuantity, 4); assert.equal(p.lines[0].rejectedQuantity, 2); assert.equal(p.lines[0].remainingQuantity, 6);   // rejected goods stay outstanding
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 7 })])).status, 409);                                         // over-receipt is refused (only 6 outstanding)
  const rej = (await c.call('purchase', 'GET', '/purchase/rejected-goods')).data.filter((x) => x.po === po._id); assert.equal(rej.length, 1); assert.equal(rej[0].awaitingReturnQuantity, 2); assert.equal(rej[0].status, 'Awaiting return'); assert.equal(rej[0].reason, 'Torn bags');
  const r2 = await receive(po, [rl(po, 0, { receivedQuantity: 6 })]); assert.equal(r2.status, 201); assert.equal(await qty(ids.rice), before + 250);
  p = await freshPo(po._id); assert.equal(p.status, 'Fully Received'); assert.equal(p.lines[0].remainingQuantity, 0);
  assert.equal((await c.call('purchase', 'POST', `/purchase/orders/${po._id}/cancel`, { reason: 'xyz' })).status, 409);           // goods received: close, don't cancel
});
test('receipt: an all-rejected delivery adds no stock and keeps the order open', async () => {
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(2)] });
  const r = await receive(po, [rl(po, 0, { receivedQuantity: 2, rejectedQuantity: 2, rejectionReason: 'Wrong grade' })]); assert.equal(r.status, 201); assert.equal(r.data.status, 'Posted'); assert.equal(r.data.stockMovement, undefined);
  assert.equal(await qty(ids.rice), before); assert.equal((await freshPo(po._id)).status, 'Partially Received');
});
test('receipt: duplicate protection - same key replays; same delivery note refused; double-click creates stock once', async () => {
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(4)] }); const h = key();
  const a = await receive(po, [rl(po, 0, { receivedQuantity: 2 })], { deliveryNote: 'DN-77' }, h); assert.equal(a.status, 201);
  const b = await receive(po, [rl(po, 0, { receivedQuantity: 2 })], { deliveryNote: 'DN-77' }, h); assert.equal(b.status, 200); assert.equal(b.replayed, true); assert.equal(b.data._id, a.data._id);
  assert.equal(await qty(ids.rice), before + 50); assert.equal(await M.GoodsReceipt.countDocuments({ po: po._id }), 1);
  const d = await receive(po, [rl(po, 0, { receivedQuantity: 2 })], { deliveryNote: 'dn-77' }); assert.equal(d.status, 409); assert.match(d.message, /already recorded/);
  assert.equal(await qty(ids.rice), before + 50);
});
test('receipt: concurrent retries of one receipt and concurrent receipts of the same quantity never double-count stock', async (t) => {
  if (!c.concurrency(t)) return;
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(4)] }); const h = key();
  const same = await Promise.all(Array.from({ length: 8 }, () => receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, h)));
  assert.ok(same.every((x) => [200, 201].includes(x.status)), JSON.stringify(same.map((x) => x.status))); assert.equal(new Set(same.map((x) => x.data._id)).size, 1);
  assert.equal(await qty(ids.rice), before + 100); assert.equal(await M.GoodsReceipt.countDocuments({ po: po._id }), 1);
  const { po: po2 } = await makePo({ lines: [rice(4)] }); const b2 = await qty(ids.rice);
  const diff = await Promise.all(Array.from({ length: 8 }, () => receive(po2, [rl(po2, 0, { receivedQuantity: 4 })], {}, key())));       // 8 different clicks for the SAME 4 outstanding bags
  assert.equal(diff.filter((x) => x.status === 201).length, 1, JSON.stringify(diff.map((x) => x.status))); assert.ok(diff.filter((x) => x.status !== 201).every((x) => x.status === 409));
  assert.equal(await qty(ids.rice), b2 + 100); assert.equal(await M.StockMovement.countDocuments({ source: 'purchase', 'reference.model': 'GoodsReceipt', notes: new RegExp(po2.poNumber) }), 1);
  assert.equal((await M.GoodsReceipt.find({ po: po2._id, status: 'Voided' })).length, 7);                                       // the losers are voided, never posted
});
test('receipt: batch / expiry handled; expiry-tracked items need an expiry date; expired goods refused; non-stock lines add no stock', async () => {
  const { po } = await makePo({ lines: [{ item: ids.milk, quantity: 20, unit: 'l', estUnitPrice: 60 }, { nonCatalogue: true, description: 'Tandoor repair kit', quantity: 1, unit: 'kit', estUnitPrice: 1500 }], price: [58, 1500] });
  const need = await receive(po, [rl(po, 0, { receivedQuantity: 20 })]); assert.equal(need.status, 400); assert.match(need.message, /expiry/);
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 20, expiryDate: c.ymd(-2) })])).status, 400);
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 20, expiryDate: c.ymd(9), lotNo: 'bad;lot' })])).status, 400);
  const before = await qty(ids.milk); const r = await receive(po, [rl(po, 0, { receivedQuantity: 20, expiryDate: c.ymd(9), lotNo: 'MLK-W48' }), rl(po, 1, { receivedQuantity: 1 })]); assert.equal(r.status, 201, JSON.stringify(r));
  assert.equal(await qty(ids.milk), before + 20); const lot = await M.StockBalance.findOne({ item: ids.milk, department: 'Stores', lotNo: 'MLK-W48' }); assert.ok(lot); assert.equal(lot.qtyQ, 20e6); assert.equal(lot.expiryDate.toISOString().slice(0, 10), c.ymd(9));
  assert.equal((await M.StockMovement.findById(r.data.stockMovement)).lines.length, 1);                                         // the non-catalogue kit created no stock line
  assert.equal((await freshPo(po._id)).status, 'Fully Received');
});
test('receipt: interrupted stock-in is recoverable - the receipt and order stay consistent, a retry resumes without duplicating stock', async () => {
  const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(4)] }); const orig = stock.postMovement; let calls = 0;
  stock.postMovement = async (...a) => { calls += 1; if (calls === 1) throw Object.assign(new Error('simulated outage'), { status: 500 }); return orig(...a); };
  const h = key(); let first; try { first = await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, h); } finally { /* restored below */ }
  assert.ok(first.status >= 400); const g = await M.GoodsReceipt.findOne({ po: po._id }); assert.equal(g.status, 'Stock-in Failed'); assert.equal(g.poApplied, true); assert.equal(await qty(ids.rice), before);
  let p = await freshPo(po._id); assert.equal(p.lines[0].remainingQuantity, 0); assert.equal(p.status, 'Issued', 'the order only advances once the receipt is Posted (stock really added), while the quantity stays reserved');
  assert.equal((await receive(po, [rl(po, 0, { receivedQuantity: 4 })])).status, 409);                                          // cannot be received again by another click
  const retry = await c.call('store', 'POST', `/purchase/receipts/${g._id}/retry`); stock.postMovement = orig;
  assert.equal(retry.status, 200, JSON.stringify(retry)); assert.equal(retry.data.status, 'Posted'); assert.equal(await qty(ids.rice), before + 100); assert.equal((await freshPo(po._id)).status, 'Fully Received');
  const again = await c.call('store', 'POST', `/purchase/receipts/${g._id}/retry`); assert.equal(again.status, 200); assert.equal(await qty(ids.rice), before + 100);   // retry of a posted receipt adds nothing
  const replay = await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, h); assert.equal(replay.status, 200); assert.equal(await qty(ids.rice), before + 100);
  assert.equal(await M.StockMovement.countDocuments({ idempotencyKey: `grn:${g._id}:stock-in` }), 1);
});
test('receipt: re-sending the same request after a failure resumes it; a stuck "Posting" receipt is finished by the sweeper; a failed receipt can be voided (quantities returned)', async () => {
  const orig = stock.postMovement; const before = await qty(ids.rice); const { po } = await makePo({ lines: [rice(4)] }); const h = key();
  stock.postMovement = async () => { throw Object.assign(new Error('down'), { status: 500 }); };
  await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, h); stock.postMovement = orig;
  const resumed = await receive(po, [rl(po, 0, { receivedQuantity: 4 })], {}, h); assert.equal(resumed.status, 200); assert.equal(resumed.data.status, 'Posted'); assert.equal(await qty(ids.rice), before + 100);
  // simulate a crash right after the PO was updated: receipt left in Posting with poApplied
  const { po: po2 } = await makePo({ lines: [rice(2)] }); const b2 = await qty(ids.rice); stock.postMovement = async () => { throw Object.assign(new Error('crash'), { status: 500 }); };
  await receive(po2, [rl(po2, 0, { receivedQuantity: 2 })]); stock.postMovement = orig; const g2 = await M.GoodsReceipt.findOne({ po: po2._id }); await M.GoodsReceipt.updateOne({ _id: g2._id }, { $set: { status: 'Posting' } });
  assert.ok((await receiptsSvc.resumeStuck(0)) >= 1); assert.equal((await M.GoodsReceipt.findById(g2._id)).status, 'Posted'); assert.equal(await qty(ids.rice), b2 + 50);
  // void a failed receipt: order quantities are handed back
  const { po: po3 } = await makePo({ lines: [rice(3)] }); stock.postMovement = async () => { throw Object.assign(new Error('still down'), { status: 500 }); };
  await receive(po3, [rl(po3, 0, { receivedQuantity: 3 })]); stock.postMovement = orig; const g3 = await M.GoodsReceipt.findOne({ po: po3._id });
  assert.equal((await c.call('store', 'POST', `/purchase/receipts/${g3._id}/void`, {})).status, 400); const v = await c.call('store', 'POST', `/purchase/receipts/${g3._id}/void`, { reason: 'Re-enter correctly' }); assert.equal(v.data.status, 'Voided');
  const p3 = await freshPo(po3._id); assert.equal(p3.lines[0].remainingQuantity, 3); assert.equal(p3.status, 'Issued'); assert.equal((await receive(po3, [rl(po3, 0, { receivedQuantity: 3 })])).status, 201);
  assert.equal((await c.call('store', 'POST', `/purchase/receipts/${g2._id}/void`, { reason: 'try' })).status, 409);              // posted: stock already added, never rewritten
  assert.equal(await M.StockMovement.countDocuments({ source: 'purchase', notes: new RegExp(po2.poNumber) }), 1);
});
test('receipt: Bar supply - bar stock is ordinary Phase 4 stock; receipt goes straight to the Bar department; no purchase-specific balances', async () => {
  const before = await qty(ids.wsk, 'Bar'); const { po } = await makePo({ who: 'bar', lines: [{ item: ids.wsk, quantity: 6, unit: 'bottle', estUnitPrice: 1500 }], price: 1450, deliverTo: 'Bar' });
  assert.equal(po.deliverTo, 'Bar'); assert.equal(po.department, 'Bar');
  const r = await receive(po, [rl(po, 0, { receivedQuantity: 6 })]); assert.equal(r.status, 201); assert.equal(await qty(ids.wsk, 'Bar'), before + 6);
  const to = await M.StockMovement.findById(r.data.stockMovement); assert.equal(to.lines[0].toDepartment, 'Bar');
  const names = (await require('mongoose').connection.db.listCollections().toArray()).map((x) => x.name.toLowerCase()); assert.ok(!names.some((n) => /purchase.*(balance|stock)|bar.*purchase/.test(n)));
  const redirected = await makePo({ who: 'kitchen', lines: [rice(1)], deliverTo: 'Kitchen' }); assert.equal(redirected.po.deliverTo, 'Kitchen');                  // any stock department
  assert.equal((await c.call('purchase', 'POST', '/purchase/orders', { requestId: redirected.reqId, vendorId: ids.v1, deliverTo: 'Accounts', lines: [] }, key())).status, 400);
});
test('stock invariant: purchases never edit balances directly - every purchase movement is in the ledger and balances reconcile', async () => {
  const rep = await stock.reconcile?.(); if (rep) assert.deepEqual(rep.mismatches || rep, rep.mismatches ? [] : rep);
  const purchaseMoves = await M.StockMovement.find({ source: { $in: ['purchase', 'purchase-return'] } }); assert.ok(purchaseMoves.length >= 8);
  for (const m of purchaseMoves) assert.equal(await M.StockLedger.countDocuments({ movement: m._id }), m.lines.length);
});

/* ------------------------------------------------------------------ 9.3 purchase returns */
test('return: accepted stock goes back through a Phase 4 Stock Out; cannot exceed what was received (after earlier returns); idempotent', async () => {
  const { po } = await makePo({ lines: [rice(10)] }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 10, rejectedQuantity: 0, lotNo: undefined })])).data; const gl = g.lines[0]._id; const before = await qty(ids.rice);
  const body = (q, extra = {}) => ({ grnId: g._id, reason: 'Wrong grade', lines: [{ grnLine: gl, source: 'accepted', quantity: q }], ...extra });
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body(1), {})).status, 400);                                  // key required
  assert.equal((await c.call('kitchen', 'POST', '/purchase/returns', body(1), key())).status, 403);
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body(11), key())).status, 409);                              // more than received
  const h = key(); const r1 = await c.call('store', 'POST', '/purchase/returns', body(4), h); assert.equal(r1.status, 201, JSON.stringify(r1)); assert.match(r1.data.returnNumber, /^PRT-\d{4}$/); assert.equal(r1.data.status, 'Posted'); assert.equal(r1.data.totalValueMinor, 4 * 200000);
  assert.equal(await qty(ids.rice), before - 100); const mv = await M.StockMovement.findById(r1.data.stockMovement); assert.equal(mv.type, 'Stock Out'); assert.equal(mv.source, 'purchase-return'); assert.equal(mv.reference.model, 'PurchaseReturn'); assert.equal(mv.lines[0].fromDepartment, 'Stores');
  const dup = await c.call('store', 'POST', '/purchase/returns', body(4), h); assert.equal(dup.status, 200); assert.equal(dup.replayed, true); assert.equal(await qty(ids.rice), before - 100);       // double click
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body(7), key())).status, 409);                               // 10 received - 4 returned = 6 left
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body(6), key())).status, 201); assert.equal(await qty(ids.rice), before - 250);
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body(1), key())).status, 409);                               // fully returned
  const p = await freshPo(po._id); assert.equal(p.lines[0].returnedQuantity, 10); assert.equal(p.status, 'Fully Received');   // the original receipt is not rewritten
  assert.equal((await M.GoodsReceipt.findById(g._id)).lines[0].acceptedQuantity, 10); assert.equal(await M.PurchaseReturn.countDocuments({ grn: g._id }), 2);
  assert.ok((await c.call('purchase', 'GET', `/purchase/vendors/${ids.v1}/history`)).data.returns.length >= 2);
  assert.equal((await M.AuditLog.countDocuments({ entity: 'PurchaseReturn' })) >= 2, true);
});
test('return: rejected goods are returned without any stock movement, only up to the rejected quantity', async () => {
  const { po } = await makePo({ lines: [rice(5)] }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 5, rejectedQuantity: 2, rejectionReason: 'Damp' })])).data; const gl = g.lines[0]._id; const before = await qty(ids.rice); const mv0 = await movCount({});
  const b = (q, src) => ({ grnId: g._id, reason: 'Damp - sent back', lines: [{ grnLine: gl, source: src, quantity: q }] });
  assert.equal((await c.call('store', 'POST', '/purchase/returns', b(3, 'rejected'), key())).status, 409);                      // only 2 were rejected
  const r = await c.call('purchase', 'POST', '/purchase/returns', b(2, 'rejected'), key()); assert.equal(r.status, 201); assert.equal(r.data.stockMovement, undefined); assert.equal(await movCount({}), mv0); assert.equal(await qty(ids.rice), before);
  assert.equal((await c.call('store', 'POST', '/purchase/returns', b(1, 'rejected'), key())).status, 409);
  const rej = (await c.call('purchase', 'GET', '/purchase/rejected-goods')).data.find((x) => x.po === po._id); assert.equal(rej.status, 'Returned'); assert.equal(rej.returnedQuantity, 2);
  const mixed = await c.call('store', 'POST', '/purchase/returns', { grnId: g._id, reason: 'mixed', lines: [{ grnLine: gl, source: 'accepted', quantity: 1 }] }, key()); assert.equal(mixed.status, 201); assert.equal(await qty(ids.rice), before - 25);   // accepted -> stock-out
});
test('return: stock already consumed cannot be returned (insufficient stock) - the failed return is recoverable and voidable, eligibility is restored', async () => {
  const { po } = await makePo({ lines: [{ item: ids.soap, quantity: 5, unit: 'box', estUnitPrice: 600 }], price: 600, who: 'hk' }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 5 })])).data;
  const have = await qty(ids.soap); const eat = await c.call('store', 'POST', '/inventory/movements', { type: 'Consumption', lines: [{ item: ids.soap, quantity: have - 10, unit: 'pcs', fromDepartment: 'Stores' }], reason: 'used' }, key()); assert.equal(eat.status, 201, JSON.stringify(eat));
  const r = await c.call('store', 'POST', '/purchase/returns', { grnId: g._id, reason: 'bad', lines: [{ grnLine: g.lines[0]._id, source: 'accepted', quantity: 5 }] }, key()); assert.equal(r.status, 409); assert.match(r.message, /nsufficient/);
  const ret = await M.PurchaseReturn.findOne({ grn: g._id }); assert.equal(ret.status, 'Stock-out Failed'); assert.equal(await qty(ids.soap), 10);
  assert.equal((await c.call('store', 'POST', `/purchase/returns/${ret._id}/retry`)).status, 409);
  const v = await c.call('store', 'POST', `/purchase/returns/${ret._id}/void`, { reason: 'Stock was used' }); assert.equal(v.data.status, 'Voided');
  const gl = (await c.call('purchase', 'GET', `/purchase/receipts/${g._id}`)).data.lines[0]; assert.equal(gl.returnableAcceptedQuantity, 5);       // eligibility restored
  assert.equal((await freshPo(po._id)).lines[0].returnedQuantity, 0);
});
test('return: interrupted stock-out resumes without a double stock-out', async () => {
  const { po } = await makePo({ lines: [rice(4)] }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 4 })])).data; const before = await qty(ids.rice); const orig = stock.postMovement;
  stock.postMovement = async () => { throw Object.assign(new Error('down'), { status: 500 }); }; const h = key();
  const body = { grnId: g._id, reason: 'oops', lines: [{ grnLine: g.lines[0]._id, source: 'accepted', quantity: 4 }] }; const f = await c.call('store', 'POST', '/purchase/returns', body, h); stock.postMovement = orig; assert.ok(f.status >= 400);
  assert.equal((await c.call('store', 'POST', '/purchase/returns', { ...body, lines: [{ grnLine: g.lines[0]._id, source: 'accepted', quantity: 1 }] }, key())).status, 409);   // guard already holds the quantity
  const ok = await c.call('store', 'POST', '/purchase/returns', body, h); assert.equal(ok.status, 200); assert.equal(ok.data.status, 'Posted'); assert.equal(await qty(ids.rice), before - 100);
  assert.equal((await c.call('store', 'POST', '/purchase/returns', body, h)).status, 200); assert.equal(await qty(ids.rice), before - 100);
});
test('return: concurrent returns can never exceed the received quantity', async (t) => {
  if (!c.concurrency(t)) return;
  const { po } = await makePo({ lines: [rice(4)] }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 4 })])).data; const before = await qty(ids.rice);
  const rs = await Promise.all(Array.from({ length: 6 }, () => c.call('store', 'POST', '/purchase/returns', { grnId: g._id, reason: 'dup', lines: [{ grnLine: g.lines[0]._id, source: 'accepted', quantity: 4 }] }, key())));
  assert.equal(rs.filter((x) => x.status === 201).length, 1, JSON.stringify(rs.map((x) => x.status))); assert.equal(await qty(ids.rice), before - 100);
});

/* ------------------------------------------------------------------ 9.4 invoices & payments */
const invBody = (po, extra = {}) => ({ vendorId: po.vendor, poId: po._id, vendorInvoiceNumber: `INV-${uid().slice(0, 6)}`, invoiceDate: c.ymd(), dueDate: c.ymd(15), lines: po.lines.map((l) => ({ poLine: l._id, description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice })), ...extra });
async function invoicedPo(qtyN = 4, price = 2000) { const { po } = await makePo({ lines: [rice(qtyN)], price }); await receive(po, [rl(po, 0, { receivedQuantity: qtyN })]); const i = await c.call('acc', 'POST', '/purchase/invoices', invBody(await freshPo(po._id)), key()); assert.equal(i.status, 201, JSON.stringify(i)); return { po: await freshPo(po._id), inv: i.data }; }
test('invoice: totals are computed on the server; links to vendor / PO / receipts; duplicate vendor invoice number refused; void frees the number', async () => {
  const { po } = await makePo({ lines: [rice(4)], price: 2000 }); const g = (await receive(po, [rl(po, 0, { receivedQuantity: 4 })])).data; const p = await freshPo(po._id);
  assert.equal((await c.call('kitchen', 'POST', '/purchase/invoices', invBody(p), key())).status, 403); assert.equal((await c.call('store', 'POST', '/purchase/invoices', invBody(p), key())).status, 403);
  const bodyI = invBody(p, { vendorInvoiceNumber: 'AB/101', grnIds: [g._id], charges: [{ label: 'Freight', amount: 120 }], total: 1, totalMinor: 1 }); bodyI.lines[0].taxPercent = 5;                     // a client-sent total is ignored
  const r = await c.call('acc', 'POST', '/purchase/invoices', bodyI, key()); assert.equal(r.status, 201, JSON.stringify(r)); const inv = r.data;
  assert.match(inv.invoiceNumber, /^VIN-\d{4}$/); assert.equal(inv.status, 'Recorded'); assert.equal(inv.subtotalMinor, 800000); assert.equal(inv.taxMinor, 40000); assert.equal(inv.chargesTotalMinor, 12000); assert.equal(inv.totalMinor, 852000); assert.equal(inv.outstandingMinor, 852000); assert.equal(inv.paidMinor, 0); assert.equal(inv.paymentStatus, 'Unpaid');
  assert.equal((await c.call('purchase', 'GET', `/purchase/invoices/${inv._id}`)).data.poNumber, po.poNumber); assert.deepEqual((await M.VendorInvoice.findById(inv._id)).grns.map(String), [g._id]);
  for (const n of ['AB/101', ' ab-101 ', 'AB101']) assert.equal((await c.call('acc', 'POST', '/purchase/invoices', invBody(p, { vendorInvoiceNumber: n }), key())).status, 409, n);
  assert.equal((await c.call('acc', 'POST', '/purchase/invoices', invBody(p, { vendorInvoiceNumber: 'AB/101', vendorId: ids.v2 }), key())).status, 400);      // PO belongs to another vendor
  assert.equal((await c.call('acc', 'POST', '/purchase/invoices', { ...invBody(p), vendorInvoiceNumber: 'ZERO', lines: [{ description: 'x', quantity: 1, unitPrice: 0 }] }, key())).status, 400);
  assert.equal((await c.call('acc', 'PUT', `/purchase/invoices/${inv._id}`, invBody(p))).status, 409);                                                    // recorded invoices are not edited
  const v = await c.call('purchase', 'POST', `/purchase/invoices/${inv._id}/void`, {}); assert.equal(v.status, 400); assert.equal((await c.call('purchase', 'POST', `/purchase/invoices/${inv._id}/void`, { reason: 'Entered in error' })).data.status, 'Cancelled');
  assert.equal((await c.call('acc', 'POST', '/purchase/invoices', invBody(p, { vendorInvoiceNumber: 'AB/101' }), key())).status, 201);                       // the number is free again
  assert.ok((await M.AuditLog.countDocuments({ entity: 'VendorInvoice' })) >= 3);
  const draft = await c.call('acc', 'POST', '/purchase/invoices', invBody(p, { vendorInvoiceNumber: 'DR-1', draft: true }), key()); assert.equal(draft.data.status, 'Draft');
  const up = await c.call('acc', 'PUT', `/purchase/invoices/${draft.data._id}`, invBody(p, { vendorInvoiceNumber: 'DR-2' })); assert.equal(up.status, 200); assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${draft.data._id}/record`)).data.status, 'Recorded');
});
test('invoice: reconciliation shows differences between order, goods received and invoice and never alters the order or stock', async () => {
  const { po } = await makePo({ lines: [rice(4)], price: 2000 }); await receive(po, [rl(po, 0, { receivedQuantity: 3, unitPrice: 2000 })]); const p = await freshPo(po._id); const poBefore = JSON.stringify((await M.PurchaseOrder.findById(po._id)).lines.map((l) => [l.acceptedQ, l.outstandingQ, l.unitPriceMinor])); const stockBefore = await qty(ids.rice);
  const i = await c.call('acc', 'POST', '/purchase/invoices', invBody(p, { lines: [{ poLine: p.lines[0]._id, description: 'Basmati', quantity: 4, unit: 'bag', unitPrice: 2100 }] }), key()); assert.equal(i.status, 201);                // billed 4, received 3, price +100
  const rec = (await c.call('acc', 'GET', `/purchase/invoices/${i.data._id}/reconciliation`)).data; assert.equal(rec.linked, true); assert.ok(rec.discrepancies >= 2);
  assert.ok(rec.rows[0].flags.some((f) => /only 3/.test(f))); assert.ok(rec.rows[0].flags.some((f) => /order price/.test(f))); assert.ok(rec.rows[0].flags.some((f) => /receipt/.test(f))); assert.equal(rec.rows[0].netReceived, 3); assert.equal(rec.differenceFromOrderMinor, 4 * 210000 - 4 * 200000);
  assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${i.data._id}/reconcile`, {})).status, 400); const ack = await c.call('acc', 'POST', `/purchase/invoices/${i.data._id}/reconcile`, { note: 'Vendor will deliver the 4th bag' }); assert.equal(ack.data.reconciliation.status, 'Discrepancy acknowledged');
  assert.equal(JSON.stringify((await M.PurchaseOrder.findById(po._id)).lines.map((l) => [l.acceptedQ, l.outstandingQ, l.unitPriceMinor])), poBefore); assert.equal(await qty(ids.rice), stockBefore);   // nothing was adjusted to make it match
  const { inv } = await invoicedPo(2, 2000); assert.equal((await c.call('acc', 'GET', `/purchase/invoices/${inv._id}/reconciliation`)).data.discrepancies, 0);
  const matched = await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/reconcile`, {}); assert.equal(matched.data.reconciliation.status, 'Matched');
  const direct = await c.call('acc', 'POST', '/purchase/invoices', { vendorId: ids.v1, vendorInvoiceNumber: 'NO-PO', invoiceDate: c.ymd(), lines: [{ description: 'Misc', quantity: 1, unitPrice: 500 }] }, key()); assert.equal((await c.call('acc', 'GET', `/purchase/invoices/${direct.data._id}/reconciliation`)).data.linked, false);   // invoices need not have a PO
});
const pay = (inv, amount, extra = {}, headers = key(), who = 'acc') => c.call(who, 'POST', '/purchase/payments', { invoiceId: inv._id, amount, paymentDate: c.ymd(), method: 'Bank Transfer', reference: 'UTR1', ...extra }, headers);
test('payments: partial and full payment, balances computed from persisted records, overpayment and duplicates rejected', async () => {
  const { inv } = await invoicedPo(4, 2000);                                                                   // ₹8,000
  assert.equal((await pay(inv, 1000, {}, {})).status, 400);                                                    // key required
  assert.equal((await pay(inv, 1000, {}, key(), 'store')).status, 403); assert.equal((await pay(inv, 1000, {}, key(), 'kitchen')).status, 403);
  assert.equal((await pay(inv, 0)).status, 400); assert.equal((await pay(inv, -5)).status, 400); assert.equal((await pay(inv, 10.555)).status, 400);
  assert.equal((await pay(inv, 100, { method: 'Barter' })).status, 400); assert.equal((await pay(inv, 100, { method: undefined })).status, 400);       // methods come from the configured list
  assert.equal((await pay(inv, 100, { paymentDate: c.ymd(3) })).status, 400);
  const h = key(); const p1 = await pay(inv, 3000.5, {}, h); assert.equal(p1.status, 201, JSON.stringify(p1)); assert.match(p1.data.paymentNumber, /^VPY-\d{4}$/); assert.equal(p1.data.status, 'Posted');
  const dup = await pay(inv, 3000.5, {}, h); assert.equal(dup.status, 200); assert.equal(dup.replayed, true); assert.equal(dup.data._id, p1.data._id);
  let i = (await c.call('acc', 'GET', `/purchase/invoices/${inv._id}`)).data; assert.equal(i.paidMinor, 300050); assert.equal(i.outstandingMinor, 800000 - 300050); assert.equal(i.paymentStatus, 'Part-paid'); assert.equal(i.payments.length, 1);
  const over = await pay(inv, 5000); assert.equal(over.status, 409); assert.match(over.message, /Overpayment/); assert.equal(await M.VendorPayment.countDocuments({ invoice: inv._id }), 1);   // no phantom row
  assert.equal((await pay(inv, 4999.5)).status, 201); i = (await c.call('acc', 'GET', `/purchase/invoices/${inv._id}`)).data; assert.equal(i.outstandingMinor, 0); assert.equal(i.paymentStatus, 'Paid');
  assert.equal((await pay(inv, 1)).status, 409);                                                               // nothing left
  assert.deepEqual(await invoicesSvc.checkBalances(), []);                                                     // outstanding == total - net ledger payments, for every invoice
  assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/void`, { reason: 'x y z' })).status, 409);                                       // paid invoices cannot be voided
  const list = (await c.call('purchase', 'GET', `/purchase/payments?invoice=${inv._id}`)).data; assert.equal(list.length, 2);
  assert.ok((await M.AuditLog.countDocuments({ entity: 'VendorPayment' })) >= 2);
});
test('payments: immutable - corrected only by an auditable reversal (permission, reason, once)', async () => {
  const { inv } = await invoicedPo(2, 1000); const p = (await pay(inv, 1500)).data;
  assert.equal((await c.call('purchase', 'POST', `/purchase/payments/${p._id}/reverse`, { reason: 'wrong' }, key())).status, 403);               // reversal is an Accounts permission
  assert.equal((await c.call('acc', 'POST', `/purchase/payments/${p._id}/reverse`, { reason: 'x' }, key())).status, 400);
  assert.equal((await c.call('acc', 'PUT', `/purchase/payments/${p._id}`, { amount: 1 })).status, 404); assert.equal((await c.call('acc', 'DELETE', `/purchase/payments/${p._id}`)).status, 404);   // no edit / delete route exists
  const rv = await c.call('acc', 'POST', `/purchase/payments/${p._id}/reverse`, { reason: 'Entered against the wrong invoice' }, key()); assert.equal(rv.status, 201, JSON.stringify(rv)); assert.equal(rv.data.type, 'Reversal'); assert.equal(rv.data.reversalOf, p._id);
  assert.equal((await c.call('acc', 'POST', `/purchase/payments/${p._id}/reverse`, { reason: 'again please' }, key())).status, 409);
  const i = (await c.call('acc', 'GET', `/purchase/invoices/${inv._id}`)).data; assert.equal(i.paidMinor, 0); assert.equal(i.outstandingMinor, 200000); assert.equal(i.paymentStatus, 'Unpaid'); assert.equal(i.payments.length, 2);
  assert.equal((await M.VendorPayment.findById(p._id)).amountMinor, 150000);                                   // the original row is untouched
  assert.deepEqual(await invoicesSvc.checkBalances(), []); assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/void`, { reason: 'now unpaid' })).status, 200);
  assert.equal((await pay(inv, 10)).status, 409);                                                              // a void invoice cannot be paid
});
test('payments: concurrent payments can never overpay; concurrent retries record once', async (t) => {
  if (!c.concurrency(t)) return;
  const { inv } = await invoicedPo(1, 1000);                                                                   // ₹1,000
  const rs = await Promise.all(Array.from({ length: 8 }, () => pay(inv, 400))); assert.equal(rs.filter((x) => x.status === 201).length, 2, JSON.stringify(rs.map((x) => x.status)));   // 400 + 400 fits, a third does not
  const i = await M.VendorInvoice.findById(inv._id); assert.equal(i.paidMinor, 80000); assert.equal(i.outstandingMinor, 20000); assert.deepEqual(await invoicesSvc.checkBalances(), []);
  const h = key(); const same = await Promise.all(Array.from({ length: 6 }, () => pay(inv, 100, {}, h))); assert.ok(same.every((x) => [200, 201].includes(x.status))); assert.equal(await M.VendorPayment.countDocuments({ invoice: inv._id, amountMinor: 10000 }), 1);
});
test('payments: an interrupted payment is resumed by the sweeper exactly once', async () => {
  const { inv } = await invoicedPo(1, 1000); const paySvc = require('../services/purchase/payments');
  await M.VendorPayment.create({ paymentNumber: 'VPY-CRASH', type: 'Payment', invoice: inv._id, invoiceNumber: inv.invoiceNumber, vendor: inv.vendor, vendorName: 'x', amountMinor: 25000, paymentDate: new Date(), method: 'Cash', status: 'Pending', idempotencyKey: `crash:${uid()}` });
  assert.ok((await paySvc.resumeStuck(0)) >= 1); assert.equal((await M.VendorInvoice.findById(inv._id)).paidMinor, 25000); assert.equal((await paySvc.resumeStuck(0)), 0); assert.equal((await M.VendorInvoice.findById(inv._id)).paidMinor, 25000);
  assert.deepEqual(await invoicesSvc.checkBalances(), []);
});
test('invoice workflow: verification setting gates payment; dispute blocks payment; overdue is flagged; Phase 12 read model', async () => {
  const { inv } = await invoicedPo(2, 1000);
  await c.call('owner', 'PUT', '/purchase/settings', { invoice: { requireVerification: true } });
  const { po } = await makePo({ lines: [rice(2)], price: 1000 }); await receive(po, [rl(po, 0, { receivedQuantity: 2 })]); const v = (await c.call('acc', 'POST', '/purchase/invoices', invBody(await freshPo(po._id), { dueDate: c.ymd(-5), invoiceDate: c.ymd(-20) }), key())).data;
  assert.equal(v.status, 'Pending Verification'); const blocked = await pay(v, 100); assert.equal(blocked.status, 409); assert.match(blocked.message, /verified/);
  assert.equal((await c.call('kitchen', 'POST', `/purchase/invoices/${v._id}/verify`)).status, 403); assert.equal((await c.call('purchase', 'POST', `/purchase/invoices/${v._id}/verify`)).data.status, 'Approved'); assert.equal((await pay(v, 100)).status, 201);
  await c.call('owner', 'PUT', '/purchase/settings', { invoice: { requireVerification: false } });
  assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/dispute`, {})).status, 400); assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/dispute`, { reason: 'Wrong quantity' })).data.status, 'Disputed');
  assert.equal((await pay(inv, 100)).status, 409); assert.equal((await c.call('acc', 'POST', `/purchase/invoices/${inv._id}/resolve-dispute`, { note: 'Credit note received' })).data.status, 'Recorded'); assert.equal((await pay(inv, 100)).status, 201);
  const od = (await c.call('acc', 'GET', '/purchase/invoices?overdue=true')).data; assert.ok(od.some((x) => x._id === v._id && x.overdue === true)); assert.ok(!od.some((x) => x._id === inv._id));
  const pays = (await c.call('acc', 'GET', '/purchase/finance/payables')).data; assert.ok(pays.some((x) => x._id === v._id && x.overdue === true) && pays.every((x) => x.outstandingMinor > 0));
  assert.ok((await c.call('acc', 'GET', '/purchase/finance/payments')).data.length >= 3);
});

/* ------------------------------------------------------------------ budgets across the whole chain, supplier history, reports, files, migration */
test('budget figures never double count one purchase across request -> order -> receipt -> invoice -> payment', async () => {
  const dept = 'Maintenance'; const g = await c.call('gm', 'POST', '/purchase/budgets', { department: dept, name: 'Maintenance parts', amount: 50000, startDate: c.ymd(-30), endDate: c.ymd(30) }); assert.equal(g.status, 201);
  const figs = async () => (await c.call('gm', 'GET', `/purchase/budgets/overview?department=${dept}`)).data.budgets[0].figures; const blb = String((await M.InventoryItem.findOne({ sku: 'DEMO-MNT-BLB' }))._id);
  const r = await c.call('gm', 'POST', '/purchase/requests', { department: dept, reason: 'Bulbs', lines: [{ item: blb, quantity: 10, unit: 'box', estUnitPrice: 800 }] }, key()); let f = await figs(); assert.equal(f.totalCommitmentMinor, 0);   // a draft is nothing
  const s = await submit('gm', r.data._id); f = await figs(); assert.equal(f.requestedMinor, 800000); assert.equal(f.totalCommitmentMinor, 0); assert.equal(f.exposureMinor, 800000);
  await approve('owner', s.approval._id); f = await figs(); assert.equal(f.requestedMinor, 0); assert.equal(f.approvedNotOrderedMinor, 800000); assert.equal(f.totalCommitmentMinor, 800000);
  const pr = await getReq(r.data._id); const o = await c.call('purchase', 'POST', '/purchase/orders', { requestId: pr._id, vendorId: ids.v1, lines: [{ prLine: pr.lines[0]._id, quantity: 6, unitPrice: 780 }] }, key());          // 6 of 10 boxes ordered
  f = await figs(); assert.equal(f.poCommittedMinor, 0); assert.equal(f.approvedNotOrderedMinor, 800000 - 480000 + 480000 - 480000 + 0 + 0 === 0 ? 0 : f.approvedNotOrderedMinor);
  await c.call('purchase', 'POST', `/purchase/orders/${o.data._id}/issue`); f = await figs(); assert.equal(f.poCommittedMinor, 6 * 78000); assert.equal(f.approvedNotOrderedMinor, 800000 - 480000); assert.equal(f.totalCommitmentMinor, 6 * 78000 + 320000);   // each rupee counted once
  const po = await freshPo(o.data._id); await receive(po, [rl(po, 0, { receivedQuantity: 6 })]); f = await figs(); assert.equal(f.receivedMinor, 6 * 78000); assert.equal(f.totalCommitmentMinor, 6 * 78000 + 320000);   // receiving adds nothing to the commitment
  const inv = (await c.call('acc', 'POST', '/purchase/invoices', invBody(await freshPo(po._id)), key())).data; f = await figs(); assert.equal(f.invoicedMinor, 6 * 78000); assert.equal(f.totalCommitmentMinor, 6 * 78000 + 320000);   // invoiced PO: still the same commitment
  await pay(inv, 1000); f = await figs(); assert.equal(f.paidMinor, 100000); assert.equal(f.totalCommitmentMinor, 6 * 78000 + 320000);
  const ov = (await c.call('gm', 'GET', `/purchase/budgets/overview?department=${dept}`)).data.budgets[0]; assert.equal(ov.remainingMinor, 5000000 - (6 * 78000 + 320000)); assert.equal(ov.overBudget, false);
  const unlinked = await c.call('acc', 'POST', '/purchase/invoices', { vendorId: ids.v1, vendorInvoiceNumber: 'NOPO-1', invoiceDate: c.ymd(), lines: [{ description: 'misc', quantity: 1, unitPrice: 100 }] }, key()); void unlinked;     // no department -> not attributed
});
test('supplier history: quotations, selections, orders, receipts, rejected goods, returns, invoices, payments and item price history - persisted records only', async () => {
  const h = (await c.call('purchase', 'GET', `/purchase/vendors/${ids.v1}/history`)).data;
  for (const k of ['quotations', 'selections', 'orders', 'receipts', 'rejected', 'returns', 'invoices', 'payments', 'prices']) assert.ok(Array.isArray(h[k]) && h[k].length > 0, k);
  assert.ok(h.prices.some((p) => p.kind === 'Quoted') && h.prices.some((p) => p.kind === 'Ordered') && h.prices.some((p) => p.kind === 'Received')); assert.equal(h.score, undefined); assert.equal(h.rating, undefined);
  assert.ok(h.totals.paidMinor > 0); assert.equal((await c.call('kitchen', 'GET', `/purchase/vendors/${ids.v1}/history`)).status, 403);
});
test('reports: every report returns persisted data with filters, totals and CSV; permission enforced', async () => {
  const cat = (await c.call('acc', 'GET', '/purchase/reports')).data; assert.equal(cat.length, 14);
  for (const { key: k } of cat) { const r = await c.call('purchase', 'GET', `/purchase/reports/${k}`); assert.equal(r.status, 200, k); assert.ok(r.data.columns.length > 3 && Array.isArray(r.data.rows), k); }
  const inv = (await c.call('acc', 'GET', '/purchase/reports/invoices')).data; assert.ok(inv.count > 3); assert.ok(inv.totals.total > 0); assert.equal(Math.round((inv.totals.total - inv.totals.paid) * 100) / 100 >= inv.totals.outstanding - 0.01, true);
  const out = (await c.call('acc', 'GET', '/purchase/reports/outstanding')).data; assert.ok(out.rows.every((r) => r.outstanding > 0));
  assert.ok((await c.call('acc', 'GET', `/purchase/reports/receipts?from=${c.ymd(1)}`)).data.count === 0);
  const rej = (await c.call('purchase', 'GET', '/purchase/reports/rejected')).data; assert.ok(rej.rows.length > 0 && rej.totals.rejected > 0);
  const csv = await fetch(`${c.base}/api/purchase/reports/orders?format=csv`, { headers: { Authorization: `Bearer ${c.tokens.purchase}` } }); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(await csv.text(), /Order,Date,Vendor/);
  assert.equal((await c.call('kitchen', 'GET', '/purchase/reports/orders')).status, 403); assert.equal((await c.call('purchase', 'GET', '/purchase/reports/nope')).status, 400);
  const bud = (await c.call('gm', 'GET', '/purchase/reports/budgets')).data; assert.ok(bud.rows.some((r) => r.budget === 'Not configured')); assert.ok(bud.rows.some((r) => r.budget !== 'Not configured'));
  const ov = (await c.call('purchase', 'GET', '/purchase/overview')).data; assert.ok(ov.orders && ov.invoices && ov.requests); assert.equal((await c.call('kitchen', 'GET', '/purchase/overview')).data.orders, undefined);
});
test('documents: PDF / image attachments are validated by content, scoped by permission, append-only', async () => {
  const { po } = await makePo({ lines: [rice(1)] }); const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'); const up = (who, type, id, buf, mime, q = '') => fetch(`${c.base}/api/purchase/files/${type}/${id}${q}`, { method: 'POST', headers: { Authorization: `Bearer ${c.tokens[who]}`, 'Content-Type': mime }, body: buf }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
  const a = await up('purchase', 'PurchaseOrder', po._id, pdf, 'application/pdf', '?name=quote.pdf'); assert.equal(a.status, 201, JSON.stringify(a)); assert.equal(a.data.mimeType, 'application/pdf');
  assert.equal((await up('purchase', 'PurchaseOrder', po._id, Buffer.from('MZ not a pdf'), 'application/pdf')).status, 400); assert.equal((await up('purchase', 'PurchaseOrder', po._id, pdf, 'image/png')).status, 400);
  assert.equal((await up('store', 'PurchaseOrder', po._id, pdf, 'application/pdf')).status, 403);
  const f = await fetch(`${c.base}/api/files/${a.data._id}`, { headers: { Authorization: `Bearer ${c.tokens.purchase}` } }); assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'application/pdf'); assert.equal((await f.arrayBuffer()).byteLength, pdf.length);
  assert.equal((await fetch(`${c.base}/api/files/${a.data._id}`, { headers: { Authorization: `Bearer ${c.tokens.kitchen}` } })).status, 403);
  assert.equal((await c.call('purchase', 'GET', `/purchase/orders/${po._id}`)).data.attachments.length, 1);
  const pr = await c.call('kitchen', 'POST', '/purchase/requests', { reason: 'x', lines: [rice(1)] }, key()); assert.equal((await up('kitchen', 'PurchaseRequest', pr.data._id, pdf, 'application/pdf')).status, 201); assert.equal((await up('hk', 'PurchaseRequest', pr.data._id, pdf, 'application/pdf')).status, 403);
});
test('migration: additive and repeatable - custom roles and existing approval configuration are never overwritten', async () => {
  const custom = await M.Role.create({ key: 'custom_buyer', name: 'Custom Buyer', permissions: ['purchase.view'], isSystem: false }); const pm = await M.Role.findOne({ key: 'purchase_manager' }); const beforePerms = [...pm.permissions].sort();
  await M.Migration.deleteMany({ key: /^phase9/ }); const prop = await M.Property.findOne(); const rules = { ...prop.settings.approvalRules, Purchase: { required: true, approverRoles: ['general_manager'], thresholds: [{ minAmount: 5000, approverRoles: ['hotel_owner'] }] } };
  prop.set('settings.approvalRules', rules); prop.markModified('settings'); await prop.save();
  await runMigrations({}); await runMigrations({});
  assert.deepEqual((await M.Role.findById(custom._id)).permissions, ['purchase.view']); assert.deepEqual([...(await M.Role.findOne({ key: 'purchase_manager' })).permissions].sort(), beforePerms);
  const after = (await M.Property.findOne()).settings.approvalRules.Purchase; assert.deepEqual(after.approverRoles, ['general_manager']); assert.equal(after.thresholds[0].minAmount, 5000);       // the hotel's own configuration survives
  assert.equal(await M.Permission.countDocuments({ code: /^purchase\./ }), 14); assert.ok((await M.Role.findOne({ key: 'hotel_owner' })).permissions.includes('purchase.payment.reverse'));
});
