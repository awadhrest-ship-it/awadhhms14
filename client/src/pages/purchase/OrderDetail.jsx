import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, PackageCheck, ReceiptText, Send } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { fmtDateTime, toISO } from '../../utils/format';
import { SubNav, Notice, Docs, PO_TONE, GRN_TONE, InvBadge, Tone, Mono, rs, num, dateCell } from './shared';

export default function OrderDetail() {
  const { id } = useParams(); const nav = useNavigate(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/orders/${id}`); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const act = async (fn, ok) => { setErr(''); try { const r = await run(fn); if (ok) toast.success(ok); if (r?.data?.budget?.state === 'warn') setInfo(r.data.budget.message); setDlg(null); g.reload(); } catch (e) { setErr(e.message); toast.error(e.message); g.reload(); } };
  const manage = can('purchase.order.manage');
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(o) => { const open = ['Issued', 'Partially Received'].includes(o.status); const anyReceipt = o.receipts.some((x) => x.status !== 'Voided'); const outstanding = o.lines.some((l) => l.outstandingQ > 0);
        return (<>
          <PageHeader back={<Link to="/purchase/orders" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Purchase orders</Link>}
            title={<span className="flex flex-wrap items-center gap-2">{o.poNumber}<Tone map={PO_TONE} v={o.status} /><Badge tone={o.priceSource === 'Quotation' ? 'green' : 'slate'}>{o.priceSource}</Badge>{o.rev > 1 && <Badge tone="amber">Revision {o.rev}</Badge>}</span>}
            subtitle={`${o.vendorSnapshot?.name} · ${o.department} · ordered ${dateCell(o.poDate)}${o.expectedDate ? ` · expected ${dateCell(o.expectedDate)}` : ''} · receives into ${o.deliverTo}`}
            actions={<>
              {manage && o.status === 'Draft' && <Button loading={busy} onClick={() => act(() => api.post(`/purchase/orders/${id}/issue`), 'Order issued')}><Send size={14} />Issue order</Button>}
              {manage && ['Draft', 'Issued', 'Partially Received'].includes(o.status) && <Button variant="secondary" onClick={() => setDlg('amend')}>{o.status === 'Draft' ? 'Edit' : 'Amend'}</Button>}
              {can('purchase.receive') && open && outstanding && <Link to={`/purchase/orders/${id}/receive`}><Button><PackageCheck size={14} />Receive goods</Button></Link>}
              {can('purchase.invoice.manage') && ['Issued', 'Partially Received', 'Fully Received', 'Closed'].includes(o.status) && <Link to={`/purchase/invoices/new?po=${id}`}><Button variant="secondary"><ReceiptText size={14} />Record invoice</Button></Link>}
              {manage && ['Partially Received', 'Fully Received'].includes(o.status) && <Button variant="secondary" onClick={() => setDlg('close')}>{outstanding ? 'Close short' : 'Close order'}</Button>}
              {manage && ['Draft', 'Issued'].includes(o.status) && !anyReceipt && <Button variant="danger" onClick={() => setDlg('cancel')}>Cancel order</Button>}
            </>} />
          {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}{info && <Notice title="Budget warning">{info}</Notice>}
          {o.status === 'Cancelled' && <Notice title="Cancelled">{o.cancelReason}</Notice>}{o.status === 'Closed' && <Notice tone="blue" title="Closed">{o.closeReason || 'All received.'} Commitment: {rs(o.committed)}.</Notice>}
          {o.receipts.some((x) => ['Stock-in Failed', 'Posting'].includes(x.status)) && <Notice tone="red" title="A goods receipt did not finish">Stock was not added yet. Open the receipt and use Retry — nothing is duplicated.</Notice>}
          <Card pad={false}><Table rows={o.lines} columns={[
            { header: 'Item', render: (l) => <span className="font-semibold">{l.description}<span className="block text-xs font-normal text-slate-500">{l.item ? l.sku : 'Non-catalogue (not stocked)'}</span></span> },
            { header: 'Ordered', render: (l) => `${num(l.quantity)} ${l.unit}` }, { header: 'Accepted', render: (l) => num(l.acceptedQuantity) }, { header: 'Rejected', render: (l) => (l.rejectedQuantity ? <span className="font-semibold text-amber-700">{num(l.rejectedQuantity)}</span> : '—') },
            { header: 'Outstanding', render: (l) => (l.remainingQuantity ? <b>{num(l.remainingQuantity)}</b> : <span className="text-green-700">Done</span>) }, { header: 'Returned', render: (l) => (l.returnedQuantity ? num(l.returnedQuantity) : '—') },
            { header: 'Price', className: 'text-right', render: (l) => <span>{rs(l.unitPrice)}{l.taxPercent != null && <span className="block text-xs text-slate-500">+{l.taxPercent}% tax</span>}</span> }, { header: 'Line total', className: 'text-right', render: (l) => rs(l.total) }]} />
            <div className="space-y-0.5 border-t border-slate-100 px-4 py-3 text-right text-sm"><p className="text-slate-500">Subtotal {rs(o.subtotal)} · Tax {rs(o.tax)}{o.charges.map((c) => ` · ${c.label} ${rs(c.amount)}`).join('')}</p><p className="text-lg font-extrabold">Total {rs(o.total)}</p></div></Card>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card title="Goods receipts" pad={false}>{!o.receipts.length ? <p className="p-4 text-sm text-slate-500">Nothing received yet.</p> : <Table dense rows={o.receipts} onRow={(x) => nav(`/purchase/receipts/${x._id}`)} columns={[{ header: 'Receipt', render: (x) => <Mono>{x.grnNumber}</Mono> }, { header: 'Date', render: (x) => dateCell(x.receiptDate) }, { header: 'Rejected', render: (x) => (x.hasRejections ? <Badge tone="amber">Yes</Badge> : '—') }, { header: 'Status', render: (x) => <Tone map={GRN_TONE} v={x.status} /> }]} />}</Card>
            <Card title="Invoices" pad={false}>{!o.invoices.length ? <p className="p-4 text-sm text-slate-500">No invoice recorded.</p> : <Table dense rows={o.invoices} onRow={(x) => nav(`/purchase/invoices/${x._id}`)} columns={[{ header: 'Invoice', render: (x) => <span><Mono>{x.invoiceNumber}</Mono><span className="block text-xs text-slate-500">{x.vendorInvoiceNumber}</span></span> }, { header: 'Total', className: 'text-right', render: (x) => rs(x.total) }, { header: 'Outstanding', className: 'text-right', render: (x) => rs(x.outstanding) }, { header: 'Status', render: (x) => <InvBadge i={x} /> }]} />}</Card>
            {o.returns.length > 0 && <Card title="Purchase returns" pad={false}><Table dense rows={o.returns} columns={[{ header: 'Return', render: (x) => <Mono>{x.returnNumber}</Mono> }, { header: 'Date', render: (x) => dateCell(x.returnDate) }, { header: 'Value', className: 'text-right', render: (x) => rs(x.totalValue) }, { header: 'Status', render: (x) => <Tone map={GRN_TONE} v={x.status} /> }]} /></Card>}
            <Card><Docs type="PurchaseOrder" id={id} canUpload={manage} /></Card>
            <Card title="Terms & notes"><p className="text-sm text-slate-700">{o.terms || '—'}</p>{o.notes && <p className="mt-1 text-xs text-slate-500">{o.notes}</p>}{o.requestNumber && <p className="mt-2 text-xs">Request <Link className="font-semibold text-brand-700 underline" to={`/purchase/requests/${o.request}`}>{o.requestNumber}</Link>{o.quotationNumber && ` · quotation ${o.quotationNumber}`}</p>}</Card>
            <Card title="Activity & amendments"><ul className="space-y-1 text-xs">{[...(o.history || [])].reverse().map((h, i) => <li key={i} className="flex gap-2"><span className="w-28 shrink-0 text-slate-400">{fmtDateTime(h.at)}</span><span><b>{h.action}</b>{h.byName ? ` · ${h.byName}` : ''}{h.note ? ` — ${h.note}` : ''}</span></li>)}</ul>
              {(o.revisions || []).length > 0 && <div className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-600">{o.original && <p>Original order total: <b>{rs(o.original.total)}</b> (kept as issued).</p>}{o.revisions.map((v) => <p key={v.rev}>Rev {v.rev}: {rs(v.before.total)} → {rs(v.after.total)} — “{v.reason}” ({v.byName})</p>)}</div>}</Card>
          </div>
          <AmendModal open={dlg === 'amend'} o={o} onClose={() => setDlg(null)} onSave={(b) => act(() => api.post(`/purchase/orders/${id}/amend`, b), 'Order updated')} busy={busy} error={err} />
          <ConfirmDialog open={dlg === 'cancel'} onClose={() => setDlg(null)} danger title="Cancel this order?" message="The quantities go back to the purchase request." reason confirmLabel="Cancel order" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/orders/${id}/cancel`, { reason }), 'Order cancelled')} />
          <ConfirmDialog open={dlg === 'close'} onClose={() => setDlg(null)} title={outstanding ? 'Close this order short?' : 'Close this order?'} message={outstanding ? 'Part of the order was never received. The commitment shrinks to what was accepted.' : 'Everything was received.'} reason={outstanding} confirmLabel="Close order" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/orders/${id}/close`, { reason }), 'Order closed')} />
        </>); }}</Async>
    </div>
  );
}
function AmendModal({ open, o, onClose, onSave, busy, error }) {
  const [rows, setRows] = useState({}); const [f, setF] = useState({ reason: '', expectedDate: toISO(o.expectedDate), notes: o.notes || '' });
  if (!open) return null; const row = (id, p) => setRows((r) => ({ ...r, [id]: { ...(r[id] || {}), ...p } })); const draft = o.status === 'Draft';
  const changes = o.lines.map((l) => ({ lineId: l._id, quantity: rows[l._id]?.quantity, unitPrice: rows[l._id]?.unitPrice })).filter((c) => (c.quantity ?? '') !== '' || (c.unitPrice ?? '') !== '');
  return <Modal open onClose={onClose} size="lg" title={draft ? `Edit ${o.poNumber}` : `Amend ${o.poNumber}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={f.reason.trim().length < 3} onClick={() => onSave({ reason: f.reason, lines: changes, expectedDate: f.expectedDate || null, notes: f.notes })}>Save change</Button></>}>
    <div className="space-y-3">{!draft && <Notice title="Controlled change">The original terms are kept. Quantities can be reduced down to what was accepted, or raised only up to what the request approved.</Notice>}{error && <p className="text-sm font-semibold text-red-700" role="alert">{error}</p>}
      {o.lines.map((l) => <div key={l._id} className="grid items-end gap-2 rounded-xl bg-slate-50 p-2.5 sm:grid-cols-12"><p className="text-sm font-semibold sm:col-span-5">{l.description}<span className="block text-xs font-normal text-slate-500">{num(l.quantity)} {l.unit} @ {rs(l.unitPrice)} · accepted {num(l.acceptedQuantity)}</span></p>
        <Field label="New quantity" className="sm:col-span-3"><Input type="number" min="0" step="any" value={rows[l._id]?.quantity ?? ''} onChange={(e) => row(l._id, { quantity: e.target.value })} placeholder={String(l.quantity)} /></Field><Field label="New price ₹" className="sm:col-span-4"><Input type="number" min="0" step="0.01" value={rows[l._id]?.unitPrice ?? ''} onChange={(e) => row(l._id, { unitPrice: e.target.value })} placeholder={String(l.unitPrice)} /></Field></div>)}
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Expected delivery"><Input type="date" value={f.expectedDate} onChange={(e) => setF((x) => ({ ...x, expectedDate: e.target.value }))} /></Field><Field label="Notes"><Input value={f.notes} onChange={(e) => setF((x) => ({ ...x, notes: e.target.value }))} /></Field></div>
      <Field label="Reason for the change" required><Textarea rows={2} value={f.reason} onChange={(e) => setF((x) => ({ ...x, reason: e.target.value }))} /></Field></div></Modal>;
}
