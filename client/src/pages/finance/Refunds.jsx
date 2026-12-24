import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Undo2 } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { FinNav, Notice, Filters, Search_, usePeriod, mn, dt, Stat, ExportButton, Mono } from './shared';

export default function Refunds() {
  const can = useAuth((s) => s.can); const [f, set, q] = usePeriod({ status: '' }); const g = useGet('/finance/refunds', { ...q, from: undefined, to: undefined, status: q.status, search: q.search });
  const settings = useGet('/finance/settings'); const [exec, setExec] = useState(null); const [cancel, setCancel] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const doCancel = async (reason) => { setErr(''); try { await run(() => api.post(`/finance/refunds/${cancel._id}/cancel`, { reason })); toast.success('Refund request cancelled'); setCancel(null); g.reload(); } catch (e) { setErr(e.message); } };
  return (
    <div><FinNav />
      <PageHeader title="Refunds" subtitle="Every refund needs approval, is linked to the original payment and is never silently deleted" actions={<ExportButton report="refunds" params={{}} />} />
      <Notice tone="blue" title="Approved is not the same as paid out">Approval is decided in <Link to="/approvals" className="underline">Approvals</Link> by a General Manager or Owner. The system cannot move money: after the cash or transfer is actually paid, record the payout here. To request a refund, open <Link to="/finance/payments" className="underline">Payments</Link> and choose “Refund…” on the original payment.</Notice>
      <Filters><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Refund no., reason, requester" />
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{['Pending Approval', 'Approved', 'Executed', 'Rejected', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</Select></label></Filters>
      <Async state={g} empty={<Card><EmptyState icon={Undo2} title="No refunds" text="No refund has been requested yet." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Pending approval" value={mn(d.summary.pendingApprovalMinor)} tone="amber" /><Kpi label="Approved, not paid out" value={mn(d.summary.approvedNotPaidMinor)} tone="blue" /><Kpi label="Paid out" value={mn(d.summary.executedMinor)} tone="green" /><Kpi label="Rejected" value={mn(d.summary.rejectedMinor)} /></div>
        <Card pad={false}><Table rows={d.rows} columns={[{ header: 'Refund', render: (r) => <span><Mono>{r.refundNumber}</Mono><span className="block text-xs text-slate-500">{dt(r.requestedAt)} · {r.requestedByName}</span></span> },
          { header: 'Original payment', render: (r) => <span className="text-xs">{r.original?.label}<span className="block text-slate-500">{mn(r.original?.amountMinor)} · {r.original?.method}</span></span> }, { header: 'Reason', render: (r) => <span className="text-xs">{r.reason}</span> },
          { header: 'Amount', render: (r) => <b>{mn(r.amountMinor)}</b> }, { header: 'Status', render: (r) => <span><Stat status={r.status} />{r.decidedByName && <span className="block text-xs text-slate-500">{r.decidedByName} {dt(r.decidedAt)}</span>}{r.execution && <span className="block text-xs text-slate-500">Paid {dt(r.execution.at)} by {r.execution.byName} ({r.execution.method})</span>}</span> },
          { header: '', render: (r) => <span className="flex gap-1">{r.status === 'Approved' && can('finance.refund.execute') && <Button size="sm" onClick={() => setExec(r)}>Record payout</Button>}{['Pending Approval', 'Approved'].includes(r.status) && <Button size="sm" variant="secondary" onClick={() => setCancel(r)}>Cancel</Button>}</span> }]} /></Card></>)}</Async>
      {exec && <ExecModal refund={exec} methods={settings.data?.refunds?.methods?.length ? settings.data.refunds.methods : settings.data?.paymentMethods || []} onClose={() => setExec(null)} onDone={() => { setExec(null); g.reload(); }} />}
      <ConfirmDialog open={!!cancel} onClose={() => setCancel(null)} onConfirm={doCancel} title="Cancel this refund request?" message="The reserved amount is released. A refund that was already paid out cannot be cancelled." confirmLabel="Cancel request" danger reason busy={busy} error={err} />
    </div>
  );
}
function ExecModal({ refund, methods, onClose, onDone }) {
  const [method, setMethod] = useState(''); const [reference, setReference] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const go = async () => { setErr(''); try { await run(() => api.post(`/finance/refunds/${refund._id}/execute`, { method, reference })); toast.success('Payout recorded'); onDone(); } catch (e) { setErr(e.message); } };
  return (
    <Modal open onClose={onClose} title={`Record payout — ${refund.refundNumber}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!method} onClick={go}>I confirm {mn(refund.amountMinor)} was paid out</Button></>}>
      <p className="mb-3 text-sm text-slate-600">Record this only after the money has really been returned to the guest / customer. This screen does not transfer money.</p>
      <Field label="Paid out by" required><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Choose…</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select></Field>
      <Field label="Reference (UTR, voucher no.)" className="mt-3"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></Field>
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}
