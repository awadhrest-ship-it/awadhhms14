import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { FinNav, Filters, Search_, usePeriod, mn, dt, ExportButton, Mono, idem, newKey } from './shared';

export default function Payments() {
  const can = useAuth((s) => s.can); const [tab, setTab] = useState('receipts'); const [page, setPage] = useState(1);
  const [f, set, q] = usePeriod({ department: '', method: '' }); const g = useGet('/finance/payments', { ...q, page }, [tab]); const p = useGet(tab === 'pending' ? '/finance/pending' : null);
  const [ref, setRef] = useState(null);
  return (
    <div><FinNav />
      <PageHeader title="Payments & receipts" subtitle="Money actually received from guests and restaurant customers, and what is still pending" actions={<ExportButton report="payments" params={q} />} />
      <Pills items={[{ key: 'receipts', label: 'Receipts' }, { key: 'pending', label: 'Pending payments' }]} value={tab} onChange={setTab} className="mb-3" />
      {tab === 'receipts' ? (<>
        <Filters from={f.from} to={f.to} setFrom={(v) => { set('from', v); setPage(1); }} setTo={(v) => { set('to', v); setPage(1); }}>
          <Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Reference, bill, received by" />
          <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option><option>Front Office</option><option>Restaurant</option></Select></label></Filters>
        <Async state={g} empty={<Card><EmptyState icon={CreditCard} title="No payments in this period" text="Guest folio payments and restaurant bill payments appear here once recorded." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-3"><Kpi label="Received (filtered)" value={mn(d.totalMinor)} tone="green" sub={`${d.total} payment(s)`} /></div>
          <Card pad={false}><Table rows={d.rows} rowKey="sourceRef" columns={[
            { header: 'When', render: (r) => <span className="text-xs">{dt(r.occurredAt)}</span> }, { header: 'Department', key: 'department' }, { header: 'Description', render: (r) => <span>{r.label}{r.advance && <Badge tone="blue" className="ml-1">advance</Badge>}</span> },
            { header: 'Method', render: (r) => <span className="text-xs">{r.method} <span className="text-slate-400">({r.methodClass})</span>{r.reference ? ` · ${r.reference}` : ''}</span> }, { header: 'By', render: (r) => r.actorName || '—' },
            { header: 'Amount', render: (r) => <b>{mn(r.amountMinor)}</b> }, { header: 'Refund', render: (r) => (r.refundReservedMinor ? <span className="text-xs text-amber-700">{mn(r.refundReservedMinor)} requested</span> : can('finance.refund.request') && r.refundableMinor > 0 ? <Button size="sm" variant="secondary" onClick={() => setRef(r)}>Refund…</Button> : '—') }]} /></Card>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>Page {d.page} of {Math.max(1, Math.ceil(d.total / d.limit))}</span><span className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page * d.limit >= d.total} onClick={() => setPage(page + 1)}>Next</Button></span></div></>)}</Async></>) : (
        <Async state={p} empty={<Card><EmptyState icon={CreditCard} title="Nothing pending" text="No guest folio, restaurant bill or receivable has an outstanding balance." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Total pending" value={mn(d.totalMinor)} tone="amber" />{d.byType.map((t) => <Kpi key={t.type} label={t.type} value={mn(t.outstandingMinor)} />)}</div>
          <Card pad={false}><Table rows={d.rows} rowKey="id" columns={[{ header: 'Type', key: 'type' }, { header: 'Reference', render: (r) => <Link className="text-brand-700 underline" to={r.route}><Mono>{r.ref}</Mono></Link> }, { header: 'Party', render: (r) => r.party || '—' }, { header: 'Detail', render: (r) => r.subject || '—' }, { header: 'Since', render: (r) => dt(r.since) }, { header: 'Outstanding', render: (r) => <b>{mn(r.outstandingMinor)}</b> }]} /></Card></>)}</Async>)}
      <RefundModal row={ref} onClose={() => setRef(null)} />
    </div>
  );
}
export function RefundModal({ row, onClose, onDone }) {
  const [amount, setAmount] = useState(''); const [reason, setReason] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState(''); const [key] = useState(newKey());
  const submit = async () => { setErr(''); try { await run(() => api.post('/finance/refunds', { sourceRef: row.sourceRef, amount: Number(amount), reason }, idem(key))); toast.success('Refund requested — it now needs approval'); onClose(); onDone?.(); } catch (e) { setErr(e.message); } };
  if (!row) return null;
  return (
    <Modal open onClose={onClose} title="Request a refund" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!amount || reason.trim().length < 5} onClick={submit}>Send for approval</Button></>}>
      <p className="mb-3 text-sm text-slate-600">{row.label} · paid {mn(row.amountMinor)} by {row.method}. The original payment stays unchanged; the refund is a separate record that a General Manager or Owner must approve. Nothing is paid out until someone records the payout.</p>
      <Field label={`Refund amount (₹) — at most ${mn(row.refundableMinor)}`} required><Input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
      <Field label="Reason" className="mt-3" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}
