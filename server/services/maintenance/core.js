/** Phase 10 shared helpers: visibility, history entries, atomic transitions, money, hotel dates. */
const mongoose = require('mongoose');
const { MaintenanceIssue, User } = require('../../models');
const M = require('../restaurant/money');
const { bad, notFound, forbidden } = require('../../utils/ApiError');
const { toDate, todayStr } = require('../../utils/dates');

const TECH_PERMISSION = 'maintenance.repair.update';
const MAX_MINOR = 1e11;                                   // typo guard (₹1,000 million), not a policy
const has = (req, p) => !!req.permissions?.has(p);
const isId = (v) => mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(String(v));
const needId = (v, label = 'Record') => { if (!isId(v)) throw notFound(`${label} not found`); return v; };

/** Holders of any of these see EVERY issue (they have to: assigning, verifying, room status and reports all need the whole list). Everyone else sees only
 *  issues assigned to them, reported by them, or (with maintenance.issue.view) belonging to their own department. Enforced in the API, not only in the UI. */
const SEES_ALL = ['maintenance.issue.viewAll', 'maintenance.issue.assign', 'maintenance.repair.verify', 'maintenance.issue.updateStatus', 'maintenance.reports.view', 'maintenance.configure'];
const seesAll = (req) => SEES_ALL.some((p) => has(req, p));
function visibilityFilter(req) {
  if (seesAll(req)) return {};
  const uid = req.user._id; const or = [{ assignedTo: uid }, { reportedBy: uid }];
  if (has(req, 'maintenance.issue.view') && req.user.department) or.push({ department: req.user.department });
  return { $or: or };
}
function canView(req, issue) {
  if (seesAll(req)) return true;
  if (issue.assignedTo && String(issue.assignedTo) === String(req.user._id)) return true;
  if (issue.reportedBy && String(issue.reportedBy) === String(req.user._id)) return true;
  return has(req, 'maintenance.issue.view') && !!req.user.department && issue.department === req.user.department;
}
async function loadVisible(req, id, select) {
  needId(id, 'Issue');
  const q = MaintenanceIssue.findById(id); if (select) q.select(select);
  const issue = await q;
  if (!issue || !canView(req, issue)) throw notFound('Issue not found');      // 404 (not 403): the existence of another department's issue is not revealed
  return issue;
}
const isAssignee = (req, issue) => !!issue.assignedTo && String(issue.assignedTo) === String(req.user._id);
function assertAssignee(req, issue) {
  if (!isAssignee(req, issue)) throw forbidden('Only the technician this issue is assigned to can do this');
}
const entry = (req, action, extra = {}) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name || 'System', action, ...extra });

/** One guarded atomic transition: matches only while the issue is still in one of `from` (and any extra filter), so two people acting at once cannot both win. */
async function transition(id, from, set, push, extra = {}) {
  return MaintenanceIssue.findOneAndUpdate({ _id: id, status: { $in: [].concat(from) }, ...extra }, { $set: set, ...(push ? { $push: push } : {}) }, { new: true });
}
/** Rupees -> integer paise (max 2 decimals, never negative). */
function toMinor(v, label = 'Amount') {
  if (v == null || v === '') throw bad(`${label} is required`);
  const n = Number(v); if (!Number.isFinite(n)) throw bad(`${label} must be a number`);
  if (n < 0) throw bad(`${label} cannot be negative`);
  if (!M.isMoney(n)) throw bad(`${label} can have at most 2 decimal places`);
  const m = M.toMinor(n); if (m > MAX_MINOR) throw bad(`${label} is too large`);
  return m;
}
const toRupees = (minor) => (minor == null ? null : Math.round(minor) / 100);
const hotelToday = () => toDate(todayStr());
const lostRace = (what = 'This issue') => Object.assign(new Error(`${what} was changed by someone else just now. Reload and try again.`), { status: 409 });

/** Users who can be assigned: active, and their role holds maintenance.repair.update (the Technician role by default). */
async function assertAssignable(userId) {
  needId(userId, 'Technician');
  const u = await User.findById(userId).populate('role');
  if (!u || !u.active) throw bad('That person is not available');
  if (!u.role?.permissions?.includes(TECH_PERMISSION)) throw bad(`${u.name} cannot be assigned repair work: their role does not hold "${TECH_PERMISSION}". Add the permission to the role in Settings → Roles, or create the technician as a user with the Technician role.`);
  return u;
}
module.exports = { TECH_PERMISSION, has, isId, needId, seesAll, visibilityFilter, canView, loadVisible, isAssignee, assertAssignee, entry, transition, toMinor, toRupees, hotelToday, lostRace, assertAssignable };
