import { useState } from 'react';
import { Landmark, Plus } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Switch, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { toISO } from '../../utils/format';
import { DEPARTMENTS } from '../../utils/constants';
import { SubNav, Notice, rs, dateCell, today } from './shared';

const stages = [['requested', 'Requested (pending approval)'], ['approvedNotOrdered', 'Approved, not yet ordered'], ['poCommitted', 'Purchase-order commitments'], ['totalCommitment', 'Total commitment'], ['received', 'Received (of which)'], ['invoiced', 'Invoiced (of which)'], ['paid', 'Paid (of which)']];
export default function Budgets() {
  const can = useAuth((s) => s.can); const g = useGet('/purchase/budgets/overview'); const [form, setForm] = useState(null); const manage = can('purchase.budget.manage');
  return (
    <div><SubNav can={can} />
      <PageHeader title="Department budgets" subtitle="Configured budget compared with figures derived from real requests, orders, receipts, invoices and payments" actions={manage && <Button onClick={() => setForm({})}><Plus size={15} />Add budget</Button>} />
      <Async state={g} isEmpty={() => false}>{(d) => (
        <div className="space-y-4">
          <Notice tone="blue" title={`Budget enforcement: ${d.enforcement}`}>Budget periods, owners and amounts are still to be confirmed with the hotel, so nothing is invented here. {d.enforcement === 'off' ? 'No purchase is ever stopped or flagged because of a budget.' : d.enforcement === 'warn' ? 'A request or order that would exceed a budget shows a warning.' : 'A request or order that would exceed a budget is refused.'} Each rupee is counted once: the total commitment is approved-not-yet-ordered + order commitments + invoices without an order; received, invoiced and paid are shown as "of which".</Notice>
          {d.notConfigured.length > 0 && <Notice title="Budget not configured">{d.notConfigured.join(', ')}</Notice>}
          {!d.budgets.length ? <Card><EmptyState icon={Landmark} title="No budgets configured" text={manage ? 'Add a budget for a department with its dates and amount.' : 'Ask the General Manager or Owner to set a budget.'} /></Card>
            : d.budgets.map((b) => (
              <Card key={b._id} title={<span>{b.department} · {b.name} <span className="font-mono text-xs text-slate-500">{b.budgetNumber}</span></span>} badge={b.overBudget ? <Badge tone="red">Over budget</Badge> : <Badge tone="green">Within budget</Badge>} action={manage && <Button size="sm" variant="secondary" onClick={() => setForm(b)}>Edit</Button>}>
                <p className="mb-2 text-xs text-slate-500">{dateCell(b.startDate)} → {dateCell(b.endDate)}{b.periodLabel ? ` · ${b.periodLabel}` : ''}{b.notes ? ` · ${b.notes}` : ''}</p>
                <div className="mb-3 h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full ${b.overBudget ? 'bg-red-500' : 'bg-brand-600'}`} style={{ width: `${Math.min(100, b.usedPercent || 0)}%` }} /></div>
                <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2"><p className="flex justify-between"><span>Budget</span><b>{rs(b.amount)}</b></p><p className="flex justify-between"><span>Exposure (commitment + pending)</span><b>{rs(b.figures.exposure)} ({b.usedPercent}%)</b></p>
                  {stages.map(([k, l]) => <p key={k} className="flex justify-between text-slate-600"><span>{l}</span><span>{rs(b.figures[k])}</span></p>)}<p className="flex justify-between font-semibold sm:col-span-2"><span>Remaining</span><span className={b.remaining < 0 ? 'text-red-700' : ''}>{rs(b.remaining)}</span></p></div>
              </Card>))}
        </div>)}</Async>
      {form && <BudgetForm budget={form} onClose={() => setForm(null)} onDone={() => { setForm(null); g.reload(); }} />}
    </div>
  );
}
function BudgetForm({ budget, onClose, onDone }) {
  const edit = !!budget._id; const [f, setF] = useState({ department: budget.department || 'Kitchen', name: budget.name || '', amount: budget.amount ?? '', periodLabel: budget.periodLabel || '', startDate: toISO(budget.startDate) || today(), endDate: toISO(budget.endDate) || '', notes: budget.notes || '', active: budget.active !== false, changeNote: '' });
  const [run, busy] = useAction(); const [err, setErr] = useState(''); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const go = async () => { setErr(''); try { await run(() => (edit ? api.put(`/purchase/budgets/${budget._id}`, f) : api.post('/purchase/budgets', f))); toast.success('Budget saved'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title={edit ? 'Edit budget' : 'Add department budget'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.name || f.amount === '' || !f.endDate} onClick={go}>Save</Button></>}>
    <div className="space-y-3">{err && <p className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700" role="alert">{err}</p>}
      <div className="grid grid-cols-2 gap-3"><Field label="Department" required><Select value={f.department} onChange={(e) => set('department', e.target.value)}>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field><Field label="Budget name" required><Input value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Amount (₹)" required><Input type="number" min="0" step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field><Field label="Period label" hint="Free text, e.g. Monthly"><Input value={f.periodLabel} onChange={(e) => set('periodLabel', e.target.value)} /></Field>
        <Field label="Starts" required><Input type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field><Field label="Ends" required><Input type="date" value={f.endDate} min={f.startDate} onChange={(e) => set('endDate', e.target.value)} /></Field></div>
      <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      {edit && <Field label="What changed?" hint="Kept in the budget's history"><Input value={f.changeNote} onChange={(e) => set('changeNote', e.target.value)} /></Field>}
      <Switch checked={f.active} onChange={(v) => set('active', v)} label="Active" /></div></Modal>;
}
