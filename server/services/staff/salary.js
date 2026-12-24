/** Phase 11.3 salary INFORMATION (record only - no payroll, deductions, payslips, overtime conversion or payments exist). Four separate permissions; nobody can create or edit their OWN salary record.
 *  The audit log records WHAT CHANGED (field names, effective date) but never the amounts, so audit.view alone cannot reveal salary; the before / after amounts live in the revision's own
 *  history, readable only with staff.salary.history. */
const { SalaryRecord, Employee } = require('../../models');
const { staffSettings } = require('../settings');
const { audit } = require('../audit');
const { bad, forbidden, conflict, notFound } = require('../../utils/ApiError');
const C = require('./core');

const out = (r, { history = false } = {}) => { const o = r.toObject ? r.toObject() : { ...r }; const x = { _id: o._id, employee: o.employee, salaryType: o.salaryType, amount: C.minorToRupees(o.amountMinor), currency: o.currency, components: (o.components || []).map((c) => ({ label: c.label, amount: C.minorToRupees(c.amountMinor) })), effectiveFrom: o.effectiveFrom, notes: o.notes, createdAt: o.createdAt, updatedAt: o.updatedAt };
  if (history) x.history = (o.history || []).map((h) => ({ at: h.at, byName: h.byName, action: h.action, note: h.note, changes: h.changes })); return x; };
const safeAudit = (o) => ({ salaryType: o.salaryType, effectiveFrom: o.effectiveFrom, componentCount: (o.components || []).length });
async function assertNotSelf(req, emp) { if (await C.isOwn(req, emp)) throw forbidden('You cannot create or change your own salary information'); }
async function parts(b) {
  const s = await staffSettings(); if (b.salaryType !== undefined && !s.salary.types.includes(b.salaryType)) throw bad(`Salary type must be one of: ${s.salary.types.join(', ')}`);
  const comps = b.components?.map((c) => ({ label: c.label.trim(), amountMinor: C.toMinor(c.amount, `Component "${c.label}"`) }));
  return { ...(b.salaryType !== undefined ? { salaryType: b.salaryType } : {}), ...(b.amount !== undefined ? { amountMinor: C.toMinor(b.amount, 'Salary amount') } : {}), ...(comps ? { components: comps } : {}), ...(b.effectiveFrom ? { effectiveFrom: C.ymd(b.effectiveFrom, 'Effective from') } : {}), ...(b.notes !== undefined ? { notes: b.notes } : {}) };
}
async function create(req, empId, b) {
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.salary.create' }); await assertNotSelf(req, emp);
  if (await SalaryRecord.exists({ employee: emp._id, effectiveFrom: b.effectiveFrom })) throw conflict(`A salary revision effective ${b.effectiveFrom} already exists - edit it or choose another date`);
  const r = await SalaryRecord.create({ employee: emp._id, ...(await parts(b)), createdBy: req.user._id, updatedBy: req.user._id, history: [C.entry(req, 'created')] });
  await audit(req, { action: 'create', module: 'Staff', entity: 'SalaryRecord', entityId: r._id, entityLabel: `${emp.employeeCode} salary revision ${r.effectiveFrom}`, newValue: safeAudit(r), note: 'Amounts are not written to the audit log' }); return out(r);
}
async function update(req, id, b) {
  const r = await SalaryRecord.findById(C.needId(id, 'Salary record')); if (!r) throw notFound('Salary record not found'); const emp = await C.loadEmployee(req, r.employee, { perm: 'staff.salary.edit' }); await assertNotSelf(req, emp);
  const p = await parts(b); if (p.effectiveFrom && p.effectiveFrom !== r.effectiveFrom && await SalaryRecord.exists({ employee: r.employee, effectiveFrom: p.effectiveFrom, _id: { $ne: r._id } })) throw conflict('Another revision already has that effective date');
  const before = r.toObject(); const changes = {}; for (const [k, v] of Object.entries(p)) if (JSON.stringify(before[k] ?? null) !== JSON.stringify(v)) changes[k === 'amountMinor' ? 'amount' : k] = { from: k === 'amountMinor' ? C.minorToRupees(before[k]) : before[k] ?? null, to: k === 'amountMinor' ? C.minorToRupees(v) : v };
  if (!Object.keys(changes).length) return out(r); Object.assign(r, p); r.updatedBy = req.user._id; r.history.push(C.entry(req, 'edited', { changes })); await r.save();
  await audit(req, { action: 'update', module: 'Staff', entity: 'SalaryRecord', entityId: r._id, entityLabel: `${emp.employeeCode} salary revision ${r.effectiveFrom}`, oldValue: { fieldsChanged: Object.keys(changes) }, newValue: safeAudit(r), note: 'Amounts are not written to the audit log' }); return out(r);
}
async function forEmployee(req, empId) {            // current revision (+ all revisions only with the history permission)
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.salary.view' }); const all = await SalaryRecord.find({ employee: emp._id }).sort({ effectiveFrom: -1 }); const today = C.todayYmd();
  const current = all.find((r) => r.effectiveFrom <= today) || null; const canHist = C.has(req, 'staff.salary.history');
  return { employee: { _id: emp._id, fullName: emp.fullName, employeeCode: emp.employeeCode }, current: current ? out(current) : null, upcoming: all.filter((r) => r.effectiveFrom > today).map((r) => out(r)), revisions: canHist ? all.map((r) => out(r, { history: true })) : undefined, canViewHistory: canHist };
}
async function listCurrent(req, q) {
  const ids = await C.scopedEmployeeIds(req, 'staff.salary.view'); if (ids && !ids.length) return []; const f = { ...C.empFilter(ids, '_id'), employmentStatus: q.status || 'Active' }; if (q.department) f.department = q.department;
  const emps = await Employee.find(f).sort({ department: 1, fullName: 1 }).limit(500).lean(); const today = C.todayYmd();
  const recs = await SalaryRecord.find({ employee: { $in: emps.map((e) => e._id) }, effectiveFrom: { $lte: today } }).sort({ effectiveFrom: -1 }).lean(); const cur = new Map(); for (const r of recs) if (!cur.has(String(r.employee))) cur.set(String(r.employee), r);
  return emps.map((e) => ({ employee: { _id: e._id, fullName: e.fullName, employeeCode: e.employeeCode, department: e.department, designation: e.designation }, current: cur.has(String(e._id)) ? out(cur.get(String(e._id))) : null }));
}
module.exports = { create, update, forEmployee, listCurrent };
