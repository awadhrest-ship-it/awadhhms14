import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, RotateCcw, Undo2 } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, PageHeader, Table } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { toast } from '../../store/toast';
import { fmtDateTime } from '../../utils/format';
import { SubNav, Notice, Docs, GRN_TONE, Tone, Mono, rs, num, dateCell } from './shared';

export default function ReceiptDetail() {
  const { id } = useParams(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/receipts/${id}`); const [run, busy] = useAction(); const [dlg, setDlg] = useState(false); const [err, setErr] = useState('');
  const act = async (fn, ok) => { setErr(''); try { await run(fn); toast.success(ok); setDlg(false); g.reload(); } catch (e) { setErr(e.message); g.reload(); } };
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(r) => { const recv = can('purchase.receive'); const returnable = r.lines.some((l) => l.returnableAcceptedQ > 0 || l.returnableRejectedQ > 0);
        return (<>
          <PageHeader back={<Link to="/purchase/receipts" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Goods received</Link>} title={<span className="flex flex-wrap items-center gap-2">{r.grnNumber}<Tone map={GRN_TONE} v={r.status} />{r.hasRejections && <Badge tone="amber">Has rejected goods</Badge>}</span>}
            subtitle={`${r.vendorSnapshot?.name} · order ${r.poNumber} · received ${dateCell(r.receiptDate)} by ${r.receivedByName}${r.deliveryNote ? ` · challan ${r.deliveryNote}` : ''}`}
            actions={<>{recv && ['Stock-in Failed', 'Posting'].includes(r.status) && <Button loading={busy} onClick={() => act(() => api.post(`/purchase/receipts/${id}/retry`), 'Receipt completed')}><RotateCcw size={14} />Retry stock-in</Button>}{recv && ['Stock-in Failed', 'Posting'].includes(r.status) && <Button variant="danger" onClick={() => setDlg(true)}>Void receipt</Button>}
              {can('purchase.return') && r.status === 'Posted' && returnable && <Link to={`/purchase/returns/new?grn=${id}`}><Button variant="secondary"><Undo2 size={14} />Return to vendor</Button></Link>}<Link to={`/purchase/orders/${r.po}`}><Button variant="ghost">Open order</Button></Link></>} />
          {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
          {r.status === 'Stock-in Failed' && <Notice tone="red" title="Stock was not added yet">{r.stockError}. The order quantities are reserved, so nothing can be received twice. Retry once the cause is fixed — stock will be added exactly once.</Notice>}
          {r.status === 'Voided' && <Notice title="Voided">{r.voidReason}</Notice>}
          <Card pad={false}><Table rows={r.lines} columns={[
            { header: 'Item', render: (l) => <span className="font-semibold">{l.description}<span className="block text-xs font-normal text-slate-500">{l.item ? `${l.sku} → ${l.stockDepartment}` : 'Not stocked'}{l.lotNo ? ` · batch ${l.lotNo}` : ''}{l.expiryDate ? ` · exp ${dateCell(l.expiryDate)}` : ''}</span></span> },
            { header: 'Ordered', render: (l) => `${num(l.orderedQuantity)} ${l.unit}` }, { header: 'Before', render: (l) => num(l.previouslyReceivedQuantity) }, { header: 'Received', render: (l) => num(l.receivedQuantity) },
            { header: 'Accepted', render: (l) => <b className="text-green-700">{num(l.acceptedQuantity)}</b> }, { header: 'Rejected', render: (l) => (l.rejectedQuantity ? <span><b className="text-amber-700">{num(l.rejectedQuantity)}</b><span className="block text-xs text-slate-500">{l.rejectionReason}</span></span> : '—') },
            { header: 'Price', className: 'text-right', render: (l) => <span>{rs(l.unitPrice)}{l.priceVaries && <span className="block text-xs text-amber-700">order {rs(l.poUnitPrice)}</span>}</span> },
            { header: 'Returnable', render: (l) => (l.returnableAcceptedQ || l.returnableRejectedQ ? <span className="text-xs">{l.returnableAcceptedQuantity ? `${num(l.returnableAcceptedQuantity)} accepted` : ''} {l.returnableRejectedQuantity ? `${num(l.returnableRejectedQuantity)} rejected` : ''}</span> : '—') }]} /></Card>
          <div className="mt-4 grid gap-4 lg:grid-cols-2"><Card title="Inventory"><p className="text-sm text-slate-700">{r.stockMovementNumber ? <>Stock In movement <Mono>{r.stockMovementNumber}</Mono> (Phase 4 stock ledger). Accepted quantities only; rejected goods never enter stock.</> : 'No stock movement (nothing accepted into stock).'}</p>{r.rejectedByName && <p className="mt-2 text-xs text-slate-500">Rejections recorded by {r.rejectedByName}, {fmtDateTime(r.rejectedAt)}.</p>}{r.notes && <p className="mt-2 text-xs text-slate-500">Notes: {r.notes}</p>}</Card>
            <Card><Docs type="GoodsReceipt" id={id} canUpload={recv} /></Card></div>
          <ConfirmDialog open={dlg} onClose={() => setDlg(false)} danger title="Void this receipt?" message="Only possible while no stock was added. The quantities go back to the order so they can be received again." reason confirmLabel="Void receipt" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/receipts/${id}/void`, { reason }), 'Receipt voided')} />
        </>); }}</Async>
    </div>
  );
}
