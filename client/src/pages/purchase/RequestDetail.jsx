import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Pencil, Scale, Send, ShoppingBag, X } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, EmptyState, PageHeader, Table } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { toast } from '../../store/toast';
import { fmtDateTime } from '../../utils/format';
import { SubNav, Notice, Docs, PR_TONE, QT_TONE, Tone, Mono, rs, num, dateCell } from './shared';
import { QuotationForm } from './Quotations';

const OUTCOME = { Approved: 'green', Rejected: 'red', Withdrawn: 'slate', Invalidated: 'amber' };
export default function RequestDetail() {
  const { id } = useParams(); const nav = useNavigate(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/requests/${id}`);
  const quotes = useGet(can('purchase.viewAll') ? '/purchase/quotations' : null, { request: id }); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const [qf, setQf] = useState(false); const [err, setErr] = useState('');
  const act = async (fn, ok) => { setErr(''); try { await run(fn); if (ok) toast.success(ok); setDlg(null); g.reload(); quotes.reload?.(); } catch (e) { setErr(e.message); toast.error(e.message); g.reload(); } };
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(r) => {
        const own = can('purchase.request.create'); const quotable = ['Approved', 'Partially Ordered'].includes(r.status); const ar = r.approvalDetail;
        return (<>
          <PageHeader back={<Link to="/purchase/requests" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />All requests</Link>}
            title={<span className="flex flex-wrap items-center gap-2">{r.requestNumber}<Tone map={PR_TONE} v={r.status} />{r.version > 1 && <Badge tone="slate">Version {r.version}</Badge>}</span>}
            subtitle={`${r.department} · requested by ${r.requestedByName} on ${dateCell(r.requestDate)}${r.requiredBy ? ` · needed by ${dateCell(r.requiredBy)}` : ''}`}
            actions={<>
              {own && ['Draft', 'Rejected', 'Pending Approval', 'Approved'].includes(r.status) && <Link to={`/purchase/requests/${id}/edit`}><Button variant="secondary"><Pencil size={14} />Edit</Button></Link>}
              {own && r.status === 'Draft' && <Button loading={busy} onClick={() => act(() => api.post(`/purchase/requests/${id}/submit`), 'Submitted for approval')}><Send size={14} />Submit for approval</Button>}
              {own && r.status === 'Pending Approval' && <Button variant="secondary" loading={busy} onClick={() => act(() => api.post(`/purchase/requests/${id}/withdraw`), 'Withdrawn - back to draft')}>Withdraw</Button>}
              {own && !['Cancelled', 'Converted'].includes(r.status) && <Button variant="danger" onClick={() => setDlg('cancel')}>Cancel request</Button>}
              {r.canDecide && <><Button loading={busy} onClick={() => act(() => api.post(`/approvals/${ar._id}/approve`, {}), 'Approved')}><Check size={14} />Approve</Button><Button variant="danger" onClick={() => setDlg('reject')}><X size={14} />Reject</Button></>}
            </>} />
          {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
          {r.status === 'Pending Approval' && ar && <Notice tone="blue" title="Waiting for approval">Approvers: {(ar.approverRoles || []).map((x) => x.replace(/_/g, ' ')).join(', ')}. {r.canDecide ? 'You can decide here.' : <>Decisions are made in <Link to="/approvals" className="font-semibold underline">Approvals</Link>.</>}</Notice>}
          {r.status === 'Rejected' && <Notice tone="red" title="Rejected">{r.decision?.reason}{r.decision?.byName && <> — {r.decision.byName}</>}. Edit the request and submit it again.</Notice>}
          {r.status === 'Cancelled' && <Notice tone="amber" title="Cancelled">{r.cancelReason}</Notice>}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Items" className="lg:col-span-2" pad={false}><Table rows={r.lines} columns={[
              { header: 'Item', render: (l) => <span className="font-semibold">{l.description}<span className="block text-xs font-normal text-slate-500">{l.nonCatalogue ? 'Not in catalogue' : l.sku}{l.note ? ` · ${l.note}` : ''}</span></span> },
              { header: 'Quantity', render: (l) => `${num(l.quantity)} ${l.unit}` },
              { header: 'Est. price', className: 'text-right', render: (l) => (l.estUnitPriceMinor != null ? rs(l.estUnitPrice) : '—') },
              { header: 'Est. total', className: 'text-right', render: (l) => (l.estUnitPriceMinor != null ? rs(l.estTotal) : '—') },
              { header: 'Ordered', render: (l) => (l.qtyQ ? `${Math.round(((l.qtyQ - l.remainingQ) / l.qtyQ) * 100)}%` : '—') }]} />
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm"><span className="text-slate-500">{r.estimatesComplete ? 'Estimated total' : 'Estimated total (some prices not given)'}</span><span className="text-lg font-extrabold">{rs(r.estTotal)}</span></div></Card>
            <div className="space-y-4">
              <Card title="Justification"><p className="text-sm text-slate-700">{r.reason || '—'}</p>{r.notes && <p className="mt-2 text-xs text-slate-500">Notes: {r.notes}</p>}</Card>
              <Card><Docs type="PurchaseRequest" id={id} canUpload={own} /></Card>
            </div>
          </div>
          {can('purchase.viewAll') && (quotable || (quotes.data || []).length > 0) && <Card className="mt-4" title="Vendor quotations" action={<div className="flex gap-2">{(quotes.data || []).length > 1 && <Link to={`/purchase/requests/${id}/compare`}><Button size="sm" variant="secondary"><Scale size={14} />Compare</Button></Link>}{quotable && can('purchase.quote.manage') && <Button size="sm" onClick={() => setQf(true)}>Record quotation</Button>}{quotable && can('purchase.order.manage') && <Link to={`/purchase/orders/new?request=${id}`}><Button size="sm"><ShoppingBag size={14} />Create purchase order</Button></Link>}</div>}>
            {!(quotes.data || []).length ? <p className="text-sm text-slate-500">No quotations yet. A purchase order can be created directly, or record vendor quotations first and compare them.</p>
              : <Table dense rows={quotes.data} columns={[{ header: 'Quotation', render: (x) => <span><Mono>{x.quotationNumber}</Mono><span className="block text-xs text-slate-500">{x.vendorSnapshot?.name}{x.vendorRef ? ` · ${x.vendorRef}` : ''}</span></span> }, { header: 'Total', className: 'text-right', render: (x) => rs(x.total) }, { header: 'Valid until', render: (x) => dateCell(x.validUntil) }, { header: 'Status', render: (x) => <Tone map={QT_TONE} v={x.status} /> }, { header: 'Version', render: (x) => (x.requestVersion !== r.version ? <Badge tone="amber">Earlier version</Badge> : '') }]} />}</Card>}
          {(r.orders || []).length > 0 && <Card className="mt-4" title="Purchase orders" pad={false}><Table dense rows={r.orders} onRow={(o) => nav(`/purchase/orders/${o._id}`)} columns={[{ header: 'Order', render: (o) => <Mono>{o.poNumber}</Mono> }, { header: 'Vendor', render: (o) => o.vendorSnapshot?.name }, { header: 'Total', className: 'text-right', render: (o) => rs(o.total) }, { header: 'Status', key: 'status' }]} /></Card>}
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card title="Approval history" pad={false}>{!(r.approvalHistory || []).length ? <EmptyState title="No decisions yet" /> : <Table dense rows={r.approvalHistory} rowKey="at" columns={[{ header: 'Version', render: (h) => `v${h.version}` }, { header: 'Outcome', render: (h) => <Badge tone={OUTCOME[h.outcome]}>{h.outcome}</Badge> }, { header: 'By', render: (h) => h.byName || '—' }, { header: 'When', render: (h) => fmtDateTime(h.at) }, { header: 'Reason', render: (h) => h.reason || '' }]} />}</Card>
            <Card title="Activity"><ul className="space-y-1.5 text-xs">{[...(r.history || [])].reverse().map((h, i) => <li key={i} className="flex gap-2"><span className="w-28 shrink-0 text-slate-400">{fmtDateTime(h.at)}</span><span><b>{h.action}</b>{h.byName ? ` · ${h.byName}` : ''}{h.note ? ` — ${h.note}` : ''}</span></li>)}</ul>
              {(r.versions || []).length > 0 && <p className="mt-3 text-xs text-slate-500">{r.versions.length} submitted version(s) are preserved: {r.versions.map((v) => `v${v.version} (${rs(v.snapshot.estTotal)})`).join(', ')}.</p>}</Card>
          </div>
          <ConfirmDialog open={dlg === 'cancel'} onClose={() => setDlg(null)} danger title="Cancel this request?" message="It will no longer be available for ordering." reason confirmLabel="Cancel request" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/requests/${id}/cancel`, { reason }), 'Request cancelled')} />
          <ConfirmDialog open={dlg === 'reject'} onClose={() => setDlg(null)} danger title="Reject this request?" reason reasonLabel="Reason for rejecting" confirmLabel="Reject" busy={busy} onConfirm={(reason) => act(() => api.post(`/approvals/${ar._id}/reject`, { reason }), 'Rejected')} />
          {qf && <QuotationForm open onClose={() => setQf(false)} request={r} onDone={() => { setQf(false); quotes.reload(); g.reload(); }} />}
        </>);
      }}</Async>
    </div>
  );
}
