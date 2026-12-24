import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Banknote, CheckCircle2, ShieldAlert } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Field, Input, Kpi, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { fmtDateTime } from '../../utils/format';
import { SubNav, Notice, Docs, InvBadge, Mono, rs, num, dateCell, today, idem, newKey, useIdemKey } from './shared';

export default function InvoiceDetail() {
  const { id } = useParams(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/invoices/${id}`); const rec = useGet(`/purchase/invoices/${id}/reconciliation`); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const [err, setErr] = useState('');
  const all = () => { g.reload(); rec.reload(); };
  const act = async (fn, ok) => { setErr(''); try { await run(fn); if (ok) toast.success(ok); setDlg(null); all(); } catch (e) { setErr(e.message); toast.error(e.message); all(); } };
  const manage = can('purchase.invoice.manage');
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(i) => (<>
        <PageHeader back={<Link to="/purchase/invoices" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Vendor invoices</Link>} title={<span className="flex flex-wrap items-center gap-2">{i.invoiceNumber}<InvBadge i={i} /></span>}
          subtitle={`${i.vendorSnapshot?.name} · vendor invoice ${i.vendorInvoiceNumber} · ${dateCell(i.invoiceDate)}${i.dueDate ? ` · due ${dateCell(i.dueDate)}` : ''}${i.poNumber ? ` · order ${i.poNumber}` : ''}`}
          actions={<>
            {can('purchase.payment.record') && i.payable && i.outstandingMinor > 0 && <Button onClick={() => setDlg('pay')}><Banknote size={14} />Record payment</Button>}
            {manage && i.status === 'Draft' && <Button loading={busy} onClick={() => act(() => api.post(`/purchase/invoices/${id}/record`), 'Invoice recorded')}>Record invoice</Button>}
            {manage && i.status === 'Pending Verification' && <Button loading={busy} onClick={() => act(() => api.post(`/purchase/invoices/${id}/verify`), 'Invoice verified')}><CheckCircle2 size={14} />Verify</Button>}
            {manage && ['Recorded', 'Pending Verification', 'Approved'].includes(i.status) && <Button variant="secondary" onClick={() => setDlg('dispute')}><ShieldAlert size={14} />Dispute</Button>}
            {manage && i.status === 'Disputed' && <Button variant="secondary" onClick={() => setDlg('resolve')}>Resolve dispute</Button>}
            {manage && i.status !== 'Cancelled' && i.paidMinor === 0 && <Button variant="danger" onClick={() => setDlg('void')}>Void invoice</Button>}</>} />
        {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
        {i.status === 'Pending Verification' && <Notice title="Needs verification before it can be paid">Payments are held until a Purchase Manager verifies this invoice (setting: Purchase → Settings).</Notice>}
        {i.status === 'Disputed' && <Notice tone="red" title="Disputed">{i.disputeReason} — payments are blocked until resolved.</Notice>}{i.status === 'Cancelled' && <Notice title="Void">{i.cancelReason}</Notice>}
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Invoice total" value={rs(i.total)} sub={`tax ${rs(i.tax)} · charges ${rs(i.chargesTotal)}`} /><Kpi label="Paid" value={rs(i.paid)} tone="green" /><Kpi label="Outstanding" value={rs(i.outstanding)} tone={i.outstandingMinor ? 'amber' : 'green'} sub={i.overdue ? 'Overdue' : undefined} /><Kpi label="Reconciliation" value={i.reconciliation?.status || 'Not checked'} tone={i.reconciliation?.status === 'Matched' ? 'green' : 'slate'} /></div>
        <Card pad={false}><Table rows={i.lines} columns={[{ header: 'Invoiced item', key: 'description' }, { header: 'Quantity', render: (l) => `${num(l.quantity)} ${l.unit || ''}` }, { header: 'Price', className: 'text-right', render: (l) => rs(l.unitPrice) }, { header: 'Tax', className: 'text-right', render: (l) => (l.taxPercent != null ? `${l.taxPercent}% · ${rs(l.tax)}` : '—') }, { header: 'Total', className: 'text-right', render: (l) => rs(l.total) }]} />
          {i.charges.length > 0 && <p className="border-t border-slate-100 px-4 py-2 text-right text-xs text-slate-600">{i.charges.map((c) => `${c.label} ${rs(c.amount)}`).join(' · ')}</p>}</Card>
        <Card className="mt-4" title="Reconciliation: order ↔ goods received ↔ invoice" badge={<Badge tone={(rec.data?.discrepancies || 0) ? 'amber' : 'green'}>{rec.data ? (rec.data.linked ? `${rec.data.discrepancies} difference(s)` : 'No order linked') : '…'}</Badge>}
          action={manage && rec.data?.linked && i.status !== 'Cancelled' && <Button size="sm" variant="secondary" onClick={() => setDlg('reconcile')}>{rec.data.discrepancies ? 'Acknowledge differences' : 'Mark as matched'}</Button>}>
          <Async state={rec} isEmpty={() => false}>{(r) => (<div className="space-y-3">
            {r.flags.map((f, k) => <p key={k} className={`rounded-lg px-3 py-1.5 text-sm ${f.level === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-600'}`}>{f.text}</p>)}
            {r.linked && <Table dense rows={r.rows.map((x) => ({ ...x, _id: x.poLine }))} columns={[{ header: 'Item', key: 'description' }, { header: 'Ordered', render: (x) => num(x.ordered) }, { header: 'Received (net)', render: (x) => num(x.netReceived) }, { header: 'Invoiced', render: (x) => num(x.invoiced) }, { header: 'Order price', className: 'text-right', render: (x) => rs(x.orderPrice) }, { header: 'Receipt price', className: 'text-right', render: (x) => (x.receiptPriceMinor != null ? rs(x.receiptPrice) : '—') }, { header: 'Invoice price', className: 'text-right', render: (x) => (x.invoicePriceMinor != null ? rs(x.invoicePrice) : '—') }, { header: '', render: (x) => (x.flags.length ? <Badge tone="amber">Check</Badge> : <Badge tone="green">OK</Badge>) }]} />}
            {r.linked && <p className="text-xs text-slate-500">Order total {rs(r.order.total)} · received value {rs(r.receivedValue)} · invoice {rs(r.invoice.total)} ({r.differenceFromOrderMinor >= 0 ? '+' : ''}{rs(r.differenceFromOrder)} vs order). The order and inventory are never changed to make an invoice match.</p>}
            {r.reconciliation?.checkedAt && <p className="text-xs text-slate-500">{r.reconciliation.status} by {r.reconciliation.checkedByName}, {fmtDateTime(r.reconciliation.checkedAt)}{r.reconciliation.note ? ` — “${r.reconciliation.note}”` : ''}</p>}</div>)}</Async></Card>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title="Payments" pad={false}>{!i.payments.length ? <p className="p-4 text-sm text-slate-500">No payments recorded.</p> : <Table dense rows={i.payments} columns={[{ header: 'Payment', render: (p) => <span><Mono>{p.paymentNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(p.paymentDate)} · {p.method || '—'}{p.reference ? ` · ${p.reference}` : ''}</span></span> }, { header: 'Amount', className: 'text-right', render: (p) => <span className={p.type === 'Reversal' ? 'text-red-700' : ''}>{p.type === 'Reversal' ? '−' : ''}{rs(p.amount)}</span> },
              { header: '', render: (p) => (p.type === 'Reversal' ? <Badge tone="amber">Reversal</Badge> : p.reversedBy ? <Badge tone="slate">Reversed</Badge> : can('purchase.payment.reverse') && p.status === 'Posted' && <Button size="sm" variant="ghost" onClick={() => setDlg({ reverse: p })}>Reverse</Button>) }]} />}</Card>
          <div className="space-y-4"><Card><Docs type="VendorInvoice" id={id} canUpload={manage} /></Card>{i.notes && <Card title="Notes"><p className="text-sm">{i.notes}</p></Card>}
            <Card title="Activity"><ul className="space-y-1 text-xs">{[...(i.history || [])].reverse().map((h, k) => <li key={k} className="flex gap-2"><span className="w-28 shrink-0 text-slate-400">{fmtDateTime(h.at)}</span><span><b>{h.action}</b>{h.byName ? ` · ${h.byName}` : ''}{h.note ? ` — ${h.note}` : ''}</span></li>)}</ul></Card></div></div>
        {dlg === 'pay' && <PayModal invoice={i} onClose={() => setDlg(null)} onDone={() => { setDlg(null); all(); }} />}
        <ConfirmDialog open={dlg === 'dispute'} onClose={() => setDlg(null)} title="Dispute this invoice?" message="Payment is blocked until the dispute is resolved." reason confirmLabel="Mark disputed" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/invoices/${id}/dispute`, { reason }), 'Marked as disputed')} />
        <ConfirmDialog open={dlg === 'resolve'} onClose={() => setDlg(null)} title="Resolve the dispute?" reason reasonLabel="How was it resolved?" confirmLabel="Resolve" busy={busy} onConfirm={(note) => act(() => api.post(`/purchase/invoices/${id}/resolve-dispute`, { note }), 'Dispute resolved')} />
        <ConfirmDialog open={dlg === 'void'} onClose={() => setDlg(null)} danger title="Void this invoice?" message="Use this for an invoice entered by mistake. The record and its history stay in the audit trail." reason confirmLabel="Void invoice" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/invoices/${id}/void`, { reason }), 'Invoice voided')} />
        <ConfirmDialog open={dlg === 'reconcile'} onClose={() => setDlg(null)} title="Record the reconciliation" message={rec.data?.discrepancies ? 'Explain why the invoice is accepted despite the differences.' : 'Everything matches.'} reason={!!rec.data?.discrepancies} reasonLabel="Note" confirmLabel="Save" busy={busy} onConfirm={(note) => act(() => api.post(`/purchase/invoices/${id}/reconcile`, { note }), 'Reconciliation recorded')} />
        <ConfirmDialog open={!!dlg?.reverse} onClose={() => setDlg(null)} danger title="Reverse this payment?" message="A reversing entry is added; the original payment stays on record." reason confirmLabel="Reverse payment" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/payments/${dlg.reverse._id}/reverse`, { reason }, idem(newKey())), 'Payment reversed')} />
      </>)}</Async>
    </div>
  );
}
function PayModal({ invoice, onClose, onDone }) {
  const st = useGet('/purchase/settings'); const key = useIdemKey(); const methods = st.data?.effectivePaymentMethods || []; const [f, setF] = useState({ amount: invoice.outstanding, paymentDate: today(), method: '', reference: '', note: '' }); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const go = async () => { setErr(''); try { await run(() => api.post('/purchase/payments', { invoiceId: invoice._id, ...f, method: f.method || undefined }, idem(key.get()))); key.renew(); toast.success('Payment recorded'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} size="sm" title={`Pay ${invoice.invoiceNumber}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!(Number(f.amount) > 0) || (methods.length > 0 && !f.method)} onClick={go}>Record payment</Button></>}>
    <div className="space-y-3">{err && <p className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700" role="alert">{err}</p>}<p className="text-sm text-slate-600">Outstanding <b>{rs(invoice.outstanding)}</b>. A payment cannot exceed it.</p>
      <div className="grid grid-cols-2 gap-3"><Field label="Amount ₹" required><Input type="number" min="0" step="0.01" max={invoice.outstanding} value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field><Field label="Payment date" required><Input type="date" max={today()} value={f.paymentDate} onChange={(e) => set('paymentDate', e.target.value)} /></Field></div>
      {methods.length > 0 ? <Field label="Method" required><Select value={f.method} onChange={(e) => set('method', e.target.value)}><option value="">Choose…</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select></Field> : <Field label="Method"><Input value={f.method} onChange={(e) => set('method', e.target.value)} /></Field>}
      <Field label="Reference (UTR / cheque no.)"><Input value={f.reference} onChange={(e) => set('reference', e.target.value)} /></Field><Field label="Note"><Textarea rows={2} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field></div></Modal>;
}
