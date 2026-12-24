const router = require('express').Router();
const { can } = require('../middleware/auth');
const { LaundryOrder, LinenBatch } = require('../models/laundry');
const Visitor = require('../models/Visitor');
const { Incident, KeyItem, PatrolRoute } = require('../models/security');
const HotelEvent = require('../models/HotelEvent');
const { Trip } = require('../models/transport');
const { HousekeepingReport, EmployeeTask } = require('../models');
const { ApiError } = require('../utils/ApiError');

const count = (rows, key) => rows.reduce((a, r) => { const k = key(r) || 'Not set'; a[k] = (a[k] || 0) + 1; return a; }, {});
const sum = (rows, key) => rows.reduce((a, r) => a + (key(r) || 0), 0);
const hours = (rows, key) => rows.reduce((a, r) => { const k = key(r) || 'Not set'; a[k] = Math.round(((a[k] || 0) + r.minutes / 60) * 10) / 10; return a; }, {});
const rs = (paise) => Math.round(paise) / 100;

const REPORTS = {
  events: ['event.view', async (range) => {
    const rows = await HotelEvent.find({ start: range });
    const tasks = await EmployeeTask.find({ 'link.id': { $in: rows.map((r) => r._id) } });
    return { totals: { Events: rows.length, 'Budget (₹)': rs(sum(rows, (r) => r.budgetPaise)), 'Recorded vendor cost (₹)': rs(sum(rows, (r) => sum(r.vendors, (v) => v.finalPaise))) }, groups: { Status: count(rows, (r) => r.status), Category: count(rows, (r) => r.category), Tasks: count(tasks, (t) => t.status) } };
  }],
  laundry: ['laundry.view', async (range) => {
    const rows = await LaundryOrder.find({ createdAt: range });
    const charged = rows.filter((r) => r.chargedAt);
    const delivered = rows.map((r) => [r.createdAt, r.history.find((h) => h.status === 'Delivered')?.at]).filter(([, at]) => at);
    const linen = (await LinenBatch.find({ createdAt: range })).flatMap((b) => b.lines);
    return { totals: { Requests: rows.length, 'Charged (₹)': rs(sum(charged, (r) => r.totalPaise)), 'Average turnaround (hours)': delivered.length ? Math.round(sum(delivered, ([a, b]) => (b - a) / 36e5) / delivered.length) : 0, 'Linen sent': sum(linen, (l) => l.sent), 'Linen damaged': sum(linen, (l) => l.damaged), 'Linen lost': sum(linen, (l) => l.lost) }, groups: { Status: count(rows, (r) => r.status) } };
  }],
  security: ['security.view', async (range) => {
    const rows = await Incident.find({ createdAt: range });
    const routes = await PatrolRoute.find();
    const checks = routes.flatMap((r) => r.history.filter((h) => (!range.$gte || h.at >= range.$gte) && (!range.$lt || h.at < range.$lt)).map(() => r.name));
    const spanHours = ((range.$lt ? +range.$lt : Date.now()) - (range.$gte ? +range.$gte : Date.now() - 30 * 864e5)) / 36e5;
    const compliance = {};
    for (const r of routes) {
      const expected = Math.floor((spanHours * 60) / r.everyMinutes) * r.checkpoints.length;
      const visits = r.history.filter((h) => (!range.$gte || h.at >= range.$gte) && (!range.$lt || h.at < range.$lt)).length;
      compliance[`${r.name} (${visits} of ${expected} expected)`] = expected ? Math.min(100, Math.round((visits / expected) * 100)) : 0;
    }
    return { totals: { Incidents: rows.length, Open: rows.filter((r) => r.status !== 'Closed').length, 'Keys out now': await KeyItem.countDocuments({ status: 'Issued' }) }, groups: { Severity: count(rows, (r) => r.severity), Category: count(rows, (r) => r.category), Status: count(rows, (r) => r.status), 'Checkpoint visits by route': count(checks, (x) => x), 'Patrol compliance (%)': compliance } };
  }],
  visitors: ['visitor.view', async (range) => {
    const rows = await Visitor.find({ createdAt: range }).populate('host', 'name');
    return { totals: { Visitors: rows.length, 'Inside now': await Visitor.countDocuments({ inside: true }) }, groups: { Category: count(rows, (r) => r.category), Status: count(rows, (r) => r.status), Host: count(rows, (r) => r.host?.name) } };
  }],
  'lost-found': ['lostfound.manage', async (range) => {
    const rows = await HousekeepingReport.find({ kind: 'Lost & Found', createdAt: range });
    return { totals: { Items: rows.length }, groups: { Status: count(rows, (r) => r.status), Department: count(rows, (r) => r.department || 'Housekeeping'), Category: count(rows, (r) => r.category), Claims: count(rows.filter((r) => r.claimState), (r) => r.claimState) } };
  }],
  transport: ['transport.view', async (range) => {
    const rows = await Trip.find({ pickupAt: range }).populate('vehicle', 'registration').populate('driver', 'name');
    const done = rows.filter((r) => r.status === 'Completed');
    return { totals: { Trips: rows.length, 'Completed fares (₹)': rs(sum(done, (r) => r.farePaise)), 'Provider costs (₹)': rs(sum(done, (r) => r.providerCostPaise)) }, groups: { Status: count(rows, (r) => r.status), Vehicle: count(done, (r) => r.vehicle?.registration), Driver: count(done, (r) => r.driver?.name), 'Vehicle hours (booked)': hours(done, (r) => r.vehicle?.registration), 'Driver hours (booked)': hours(done, (r) => r.driver?.name) } };
  }],
};

router.get('/:module', async (req, res, next) => {
  try {
    const report = REPORTS[req.params.module];
    if (!report) throw new ApiError(404, 'Unknown report');
    if (!can(req, report[0])) throw new ApiError(403, 'You cannot view this report');
    const range = {};
    for (const [key, op, extra] of [['from', '$gte', 0], ['to', '$lt', 864e5]]) {
      if (!req.query[key]) continue;
      const d = new Date(`${req.query[key]}T00:00:00+05:30`);
      if (Number.isNaN(+d)) throw new ApiError(400, 'Invalid date');
      range[op] = new Date(+d + extra);
    }
    // With no dates chosen, default to the last 30 days onwards.
    if (!Object.keys(range).length) range.$gte = new Date(Date.now() - 30 * 864e5);
    res.json({ success: true, data: await report[1](range) });
  } catch (e) { next(e); }
});
module.exports = router;
