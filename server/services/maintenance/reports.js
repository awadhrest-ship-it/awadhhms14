/** Dashboard counts and the repair-cost read model. Everything is derived from persisted records; no performance metric or SLA is invented. */
const { MaintenanceIssue } = require('../../models');
const { OPEN_STATUSES } = require('../../models/maintenance');
const C = require('./core');
const preventive = require('./preventive');

async function overview(req) {
  const vis = C.visibilityFilter(req); const count = (f) => MaintenanceIssue.countDocuments({ ...vis, ...f });
  const [open, urgent, unassigned, inProgress, awaiting, verified, reopened, holdingRooms, mine, byCategory, recentUrgent] = await Promise.all([
    count({ status: { $in: OPEN_STATUSES } }), count({ status: { $in: OPEN_STATUSES }, 'urgent.flag': true }), count({ status: 'Reported' }), count({ status: 'In Progress' }),
    count({ status: 'Awaiting Verification' }), count({ status: 'Verified' }), count({ status: 'Reopened' }), count({ 'roomImpact.state': 'Active' }), MaintenanceIssue.countDocuments({ assignedTo: req.user._id, status: { $in: ['Assigned', 'In Progress', 'Reopened'] } }),
    MaintenanceIssue.aggregate([{ $match: { ...vis, status: { $in: OPEN_STATUSES } } }, { $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    MaintenanceIssue.find({ ...vis, status: { $in: OPEN_STATUSES }, 'urgent.flag': true }).select('reference title category roomNumber equipmentCode status assignedToName reportedAt').sort({ reportedAt: -1 }).limit(10).lean()]);
  const out = { open, urgent, unassigned, inProgress, awaitingVerification: awaiting, verified, reopened, roomsOnHold: holdingRooms, myAssigned: mine, openByCategory: byCategory.map((c) => ({ category: c._id, count: c.n })), recentUrgent };
  if (C.has(req, 'maintenance.schedule.view') || C.has(req, 'maintenance.reports.view')) { const d = await preventive.due(); out.preventive = { overdue: d.overdue.length, dueToday: d.dueToday.length, upcoming: d.upcoming.length, upcomingDays: d.upcomingDays, incomplete: d.incomplete.length }; }
  return out;
}
/** Phase 12 boundary (read only): verified repairs with their cost in integer paise. Nothing is posted to finance; `issueId` is the stable key a future Finance module should de-duplicate on. */
async function repairCosts(req, q) {
  const f = { status: 'Verified', 'cost.amountMinor': { $ne: null } };
  if (q.from || q.to) { f.closedAt = {}; if (q.from) f.closedAt.$gte = new Date(`${q.from}T00:00:00+05:30`); if (q.to) f.closedAt.$lte = new Date(`${q.to}T23:59:59.999+05:30`); }
  const rows = await MaintenanceIssue.find(f).select('reference title category department roomNumber equipmentCode cost closedAt verification.at verification.byName').sort({ closedAt: -1 }).limit(1000).lean();
  const totals = {}; rows.forEach((r) => { totals[r.cost.currency] = (totals[r.cost.currency] || 0) + r.cost.amountMinor; });
  return { rows: rows.map((r) => ({ issueId: r._id, reference: r.reference, title: r.title, category: r.category, department: r.department, room: r.roomNumber, equipment: r.equipmentCode, amountMinor: r.cost.amountMinor, currency: r.cost.currency, description: r.cost.description, costRecordedAt: r.cost.recordedAt, verifiedAt: r.verification?.at || r.closedAt, verifiedBy: r.verification?.byName })), totalsMinorByCurrency: totals,
    note: 'Read-only listing for a future Finance phase. Repair cost is not an expense yet: whether it flows to expenses is still to be confirmed (PDF Module 10.2).' };
}
module.exports = { overview, repairCosts };
