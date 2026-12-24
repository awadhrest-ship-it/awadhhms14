import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Wallet, Trash2 } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, useStaffMeta, withId, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { fmtDateTime, fmtHotelDate, money } from '../../utils/format';

const inr = (n) => (n == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n));

function RevisionModal({ open, onClose, onDone, employeeId, rev }) {
  const meta = useStaffMeta(); const [run, busy] = useAction(); const [err, setErr] = useState(null); const types = meta.data?.settings?.salary?.types || [];
  const [f, setF] = useState({ salaryType: rev?.salaryType || '', amount: rev ? String(rev.amount) : '', effectiveFrom: rev?.effectiveFrom || ymdOf(), notes: rev?.notes || '', components: (rev?.components || []).map((c) => ({ label: c.label, amount: String(c.amount) })) });
  const save = async () => {
    setErr(null); const body = { salaryType: f.salaryType || types[0], amount: f.amount, effectiveFrom: f.effectiveFrom, notes: f.notes || undefined, components: f.components.filter((c) => c.label && c.amount !== '') };
    try { await run(() => (rev ? api.put(`/staff/salary/${rev._id}`, body) : api.post(`/staff/employees/${employeeId}/salary`, body))); toast.success(rev ? 'Salary revision updated' : 'Salary revision added'); onDone(); onClose(); } catch (e) { setErr(e); }
  };
  const setC = (i, k, v) => setF({ ...f, components: f.components.map((c, j) => (j === i ? { ...c, [k]: v } : c)) });
  return (
    <Modal open={open} onClose={onClose} title={rev ? 'Edit salary revision' : 'New salary revision'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!f.amount}>Save</Button></>}>
      <div className="space-y-3"><div className="grid grid-cols-2 gap-3"><Field label="Salary type" required><Select value={f.salaryType || types[0] || ''} onChange={(e) => setF({ ...f, salaryType: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</Select></Field><Field label="Amount (₹)" required hint="Up to 2 decimals"><Input inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field></div>
        <Field label="Effective from" required><Input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
        <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">Structure (optional)</p>{f.components.map((c, i) => <div key={i} className="flex gap-2"><Input placeholder="Component (e.g. Basic)" value={c.label} onChange={(e) => setC(i, 'label', e.target.value)} /><Input className="w-32" inputMode="decimal" placeholder="Amount" value={c.amount} onChange={(e) => setC(i, 'amount', e.target.value)} /><Button size="sm" variant="ghost" aria-label="Remove component" onClick={() => setF({ ...f, components: f.components.filter((_, j) => j !== i) })}><Trash2 size={14} /></Button></div>)}<Button size="sm" variant="secondary" onClick={() => setF({ ...f, components: [...f.components, { label: '', amount: '' }] })}><Plus size={13} /> Add component</Button></div>
        <Field label="Compensation notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <p className="text-xs text-slate-500">This stores salary information only. Payroll, deductions, payslips, payments and overtime pay are not part of this system.</p><ConflictList error={err} /></div>
    </Modal>
  );
}
/** Salary information for one employee. Rendered only for people holding staff.salary.view; revision history needs staff.salary.history. */
export function SalaryPanel({ employeeId }) {
  const can = useCan(); const s = useGet(`/staff/employees/${employeeId}/salary`); const [modal, setModal] = useState(null);
  return (
    <Async state={s} isEmpty={() => false}>{(d) => (
      <div className="space-y-4">
        <Card title="Current salary" action={can('staff.salary.create') && <Button size="sm" onClick={() => setModal({})}><Plus size={14} /> New revision</Button>}>
          {d.current ? <div className="flex flex-wrap items-end gap-6"><div><p className="text-3xl font-extrabold text-slate-900">{inr(d.current.amount)}</p><p className="text-sm text-slate-500">{d.current.salaryType} · effective {fmtHotelDate(d.current.effectiveFrom)}</p></div>{d.current.components.length > 0 && <ul className="text-sm text-slate-600">{d.current.components.map((c) => <li key={c.label}>{c.label}: {inr(c.amount)}</li>)}</ul>}{d.current.notes && <p className="text-sm text-slate-600">{d.current.notes}</p>}</div> : <EmptyState icon={Wallet} title="No salary information recorded" text="Add the first revision to hold salary details with this employee's record." />}
          {d.upcoming.length > 0 && <p className="mt-3 text-sm text-amber-700">Upcoming: {d.upcoming.map((u) => `${inr(u.amount)} from ${fmtHotelDate(u.effectiveFrom)}`).join(', ')}</p>}
        </Card>
        {d.revisions ? <Card title="Revision history" pad={false}><Table dense rows={d.revisions} columns={[{ header: 'Effective', render: (r) => fmtHotelDate(r.effectiveFrom) }, { header: 'Type', key: 'salaryType' }, { header: 'Amount', render: (r) => <b>{inr(r.amount)}</b> }, { header: 'Last change', render: (r) => { const h = r.history.at(-1); return <span className="text-xs text-slate-500">{h ? `${h.action} by ${h.byName || '—'} · ${fmtDateTime(h.at)}` : '—'}{h?.changes?.amount ? ` (₹${h.changes.amount.from} → ₹${h.changes.amount.to})` : ''}</span>; } }, { header: '', className: 'text-right', render: (r) => can('staff.salary.edit') && <Button size="sm" variant="secondary" onClick={() => setModal({ rev: r })}>Edit</Button> }]} /></Card>
          : <p className="text-xs text-slate-500">Revision history is shown only to people with the “View salary revision history” permission.</p>}
        {modal && <RevisionModal open onClose={() => setModal(null)} onDone={s.reload} employeeId={employeeId} rev={modal.rev} />}
      </div>)}</Async>
  );
}
export default function Salary() {
  const [department, setDepartment] = useState(''); const list = useGet('/staff/salary', { department: department || undefined });
  return (
    <div className="space-y-4"><PageHeader title="Salary information" subtitle="Held with the employee record. Information only - no payroll calculation" actions={<DeptSelect value={department} onChange={setDepartment} />} />
      <Card pad={false}><Async state={list} empty={<EmptyState icon={Wallet} title="No employees" />}>{(rows) => <Table dense rows={withId(rows)} columns={[{ header: 'Employee', render: (r) => <Link className="font-semibold text-brand-700" to={`/staff/employees/${r.employee._id}?tab=salary`}>{r.employee.fullName}</Link> }, { header: 'Department', render: (r) => r.employee.department }, { header: 'Type', render: (r) => r.current?.salaryType || '—' }, { header: 'Amount', render: (r) => (r.current ? <b>{inr(r.current.amount)}</b> : <Badge tone="amber">Not recorded</Badge>) }, { header: 'Effective', render: (r) => (r.current ? fmtHotelDate(r.current.effectiveFrom) : '—') }]} />}</Async></Card></div>
  );
}
