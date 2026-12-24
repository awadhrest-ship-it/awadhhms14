import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Landmark } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Table } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { FinNav, Notice, mn, dd } from './shared';

export default function Budgets() {
  const can = useAuth((s) => s.can); const g = useGet('/finance/budgets'); const [edit, setEdit] = useState(null);
  return (
    <div><FinNav />
      <PageHeader title="Budget utilisation" subtitle="Phase 9 department budgets with purchase commitments and approved / paid expenses side by side" />
      <Notice tone="blue" title="Budgets are managed in Purchase">Amounts, departments and periods come from <Link to="/purchase/budgets" className="underline">Purchase → Department budgets</Link>. Purchase commitment (request → order → invoice → payment of the same purchase) is counted once; expenses are added separately. Periods and owners are not assumed.</Notice>
      <Async state={g} empty={<Card><EmptyState icon={Landmark} title="Budget not configured" text="No department budget exists yet. Create one under Purchase → Department budgets." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
        <Card pad={false}><Table rows={d.rows} columns={[{ header: 'Budget', render: (r) => <span><b>{r.name}</b><span className="block text-xs text-slate-500">{r.department} · {r.periodLabel || 'period label not set'} · {dd(r.startDate)} – {dd(r.endDate)}</span></span> }, { header: 'Budget', render: (r) => mn(r.amountMinor) },
          { header: 'Purchase commitment', render: (r) => <span>{mn(r.purchase.commitmentMinor)}<span className="block text-xs text-slate-500">invoiced {mn(r.purchase.invoicedMinor)} · paid {mn(r.purchase.paidMinor)} (of which)</span></span> },
          { header: 'Expenses', render: (r) => <span>{mn(r.expenses.paidMinor + r.expenses.approvedUnpaidMinor)}<span className="block text-xs text-slate-500">paid {mn(r.expenses.paidMinor)} · approved unpaid {mn(r.expenses.approvedUnpaidMinor)}</span></span> },
          { header: 'Used / remaining', render: (r) => <span><b className={r.overBudget ? 'text-red-600' : ''}>{r.utilisationPercent ?? '—'}%</b> {r.overBudget && <Badge tone="red">over budget</Badge>}<span className="block text-xs text-slate-500">remaining {mn(r.remainingMinor)}</span></span> },
          { header: 'Owner', render: (r) => <span className="text-xs">{r.owner?.name || <span className="text-slate-400">not assigned</span>}{can('finance.budget.manage') && <button className="ml-2 underline text-brand-700" onClick={() => setEdit(r)}>set</button>}</span> }]} /></Card>
        {d.notConfigured.length > 0 && <p className="mt-3 text-xs text-slate-500">No budget configured for: {d.notConfigured.join(', ')}.</p>}</>)}</Async>
      {edit && <OwnerModal row={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); g.reload(); }} />}
    </div>
  );
}
function OwnerModal({ row, onClose, onDone }) {
  const [ownerName, setName] = useState(row.owner?.name || ''); const [note, setNote] = useState(row.owner?.note || ''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const go = async () => { setErr(''); try { await run(() => api.put(`/finance/budgets/${row._id}/meta`, { ownerName, note })); toast.success('Saved'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title={`Budget owner — ${row.name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>Save</Button></>}>
    <p className="mb-3 text-sm text-slate-600">Budget owners are a hotel decision. This only records a name for reference; it grants no financial authority.</p>
    <Field label="Owner (name)"><Input value={ownerName} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field><Field label="Note" className="mt-3"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>{err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}</Modal>;
}
