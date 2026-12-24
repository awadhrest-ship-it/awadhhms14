/**
 * Module 12.2 (budget) - budget tracking. The budgets themselves (amount, department, period) are the Phase 9 PurchaseBudget records; Phase 12 adds NO second budget system.
 * Figures keep their stages apart: Phase 9's purchase commitment (approved-not-ordered + PO commitments + invoices without an order; invoiced / paid are "of which", never added)
 * and Phase 12 expenses (Approved + Paid, by expense date). Utilised = commitment + expenses (switchable). Budget periods and owners are configuration, not assumptions.
 */
const { PurchaseBudget, Expense, BudgetMeta, User } = require('../../models');
const budgets = require('../purchase/budgets');
const { audit } = require('../audit');
const { parse } = require('../../utils/wrap');
const { z } = require('zod');
const { notFound, bad } = require('../../utils/ApiError');
const { financeSettings, PC } = require('./core');
const { DEPARTMENTS } = require('../../config/permissions');

async function overview(req, q = {}) {
  const st = await financeSettings(); const f = { active: true }; if (q.department) f.department = q.department;
  const list = await PurchaseBudget.find(f).sort({ department: 1, startDate: -1 }).lean(); const metas = await BudgetMeta.find({ budget: { $in: list.map((b) => b._id) } }).lean(); const mm = Object.fromEntries(metas.map((m) => [String(m.budget), m]));
  const rows = [];
  for (const b of list) {
    const fig = await budgets.stageFigures(b.department, b.startDate, b.endDate);
    const ex = st.budgets.includeExpenses ? await Expense.find({ department: b.department, status: { $in: ['Approved', 'Paid'] }, expenseDate: { $gte: b.startDate, $lte: b.endDate } }).select('status amountMinor').lean() : [];
    const expApproved = ex.filter((e) => e.status === 'Approved').reduce((s, e) => s + e.amountMinor, 0); const expPaid = ex.filter((e) => e.status === 'Paid').reduce((s, e) => s + e.amountMinor, 0);
    const utilised = fig.totalCommitmentMinor + expApproved + expPaid; const m = mm[String(b._id)];
    rows.push({ _id: b._id, budgetNumber: b.budgetNumber, name: b.name, department: b.department, periodLabel: b.periodLabel, startDate: b.startDate, endDate: b.endDate, amountMinor: b.amountMinor,
      purchase: { commitmentMinor: fig.totalCommitmentMinor, requestedMinor: fig.requestedMinor, invoicedMinor: fig.invoicedMinor, paidMinor: fig.paidMinor, receivedMinor: fig.receivedMinor },
      expenses: { approvedUnpaidMinor: expApproved, paidMinor: expPaid, included: st.budgets.includeExpenses }, utilisedMinor: utilised, remainingMinor: b.amountMinor - utilised,
      utilisationPercent: b.amountMinor > 0 ? Math.round((utilised / b.amountMinor) * 1000) / 10 : null, overBudget: utilised > b.amountMinor, owner: m ? { name: m.ownerName, user: m.ownerUser, note: m.note } : null });
  }
  const covered = new Set(list.map((b) => b.department));
  return PC.expand({ rows, notConfigured: (q.department ? [q.department] : DEPARTMENTS).filter((d) => !covered.has(d)), note: 'Budgets are created in Purchase → Department budgets (Phase 9). Periods and owners are not assumed: a department without a budget shows "not configured".' });
}
async function setMeta(req, id, input) {
  const b = await PurchaseBudget.findById(id).select('name department'); if (!b) throw notFound('Budget not found');
  const d = parse(z.object({ ownerUser: z.string().regex(/^[a-f0-9]{24}$/i).optional().or(z.literal('')), ownerName: z.string().trim().max(80).optional().or(z.literal('')), note: z.string().trim().max(300).optional().or(z.literal('')) }), input);
  let ownerName = d.ownerName || undefined; if (d.ownerUser) { const u = await User.findById(d.ownerUser).select('name active'); if (!u || !u.active) throw bad('Choose an active user'); ownerName = u.name; }
  const prev = await BudgetMeta.findOne({ budget: id }).lean();
  const m = await BudgetMeta.findOneAndUpdate({ budget: id }, { $set: { ownerUser: d.ownerUser || undefined, ownerName, note: d.note || undefined, updatedBy: req.user._id }, ...(prev ? { $push: { history: { at: new Date(), by: req.user._id, before: { ownerName: prev.ownerName, note: prev.note } } } } : {}) }, { upsert: true, new: true });
  await audit(req, { action: 'update', module: 'Finance', entity: 'BudgetMeta', entityId: m._id, entityLabel: `${b.name} owner ${ownerName || 'none'}`, oldValue: prev, newValue: m }); return m;
}
module.exports = { overview, setMeta };
