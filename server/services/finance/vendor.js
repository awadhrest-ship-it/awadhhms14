/** Vendor payables & payments for Finance: a READ MODEL over the Phase 9 records, using Phase 9's own services (no second vendor ledger, nothing is edited). Payments / reversals are recorded in Purchase. */
const payments = require('../purchase/payments');
const { PC } = require('./core');
const proxy = (req) => ({ ...req, user: req.user, permissions: new Set([...req.permissions, 'purchase.viewAll']) });   // finance.vendor.view authorises this read
async function payables(req, q = {}) {
  const rows = await payments.payables(proxy(req), q); const by = {}; let total = 0, overdue = 0;
  for (const i of rows) { const k = i.vendorName || 'Unknown'; (by[k] ||= { vendor: k, invoices: 0, outstandingMinor: 0 }); by[k].invoices += 1; by[k].outstandingMinor += i.outstandingMinor; total += i.outstandingMinor; if (i.overdue) overdue += i.outstandingMinor; }
  const dep = {}; rows.forEach((i) => { const k = i.department || 'Unassigned'; dep[k] = (dep[k] || 0) + i.outstandingMinor; });
  return PC.expand({ rows, totalOutstandingMinor: total, overdueMinor: overdue, byVendor: Object.values(by).sort((a, b) => b.outstandingMinor - a.outstandingMinor), byDepartment: Object.entries(dep).map(([department, outstandingMinor]) => ({ department, outstandingMinor })) });
}
async function list(req, q = {}) {
  const rows = await payments.list(proxy(req), q); const net = rows.reduce((s, p) => s + (p.type === 'Payment' ? p.amountMinor : -p.amountMinor), 0);
  const methods = {}; rows.forEach((p) => { const m = p.method || 'Unspecified'; methods[m] = (methods[m] || 0) + (p.type === 'Payment' ? p.amountMinor : -p.amountMinor); });
  return PC.expand({ rows, netPaidMinor: net, byMethod: Object.entries(methods).map(([method, netMinor]) => ({ method, netMinor })) });
}
module.exports = { payables, list };
