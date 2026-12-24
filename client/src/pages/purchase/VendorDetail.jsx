import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Kpi, PageHeader, Tabs, Table } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { toast } from '../../store/toast';
import { SubNav, Docs, Tone, PO_TONE, QT_TONE, GRN_TONE, InvBadge, Mono, rs, num, dateCell } from './shared';
import { VendorForm } from './Vendors';

export default function VendorDetail() {
  const { id } = useParams(); const nav = useNavigate(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/vendors/${id}/history`); const [tab, setTab] = useState('orders'); const [edit, setEdit] = useState(false); const [dlg, setDlg] = useState(false); const [run, busy] = useAction(); const manage = can('purchase.vendor.manage');
  const toggle = async (reason, active) => { try { await run(() => api.post(`/purchase/vendors/${id}/active`, { active, reason })); setDlg(false); g.reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(h) => { const v = h.vendor;
        return (<>
          <PageHeader back={<Link to="/purchase/vendors" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Vendors</Link>} title={<span className="flex flex-wrap items-center gap-2">{v.name}<Badge tone={v.active ? 'green' : 'slate'}>{v.active ? 'Active' : 'Inactive'}</Badge></span>} subtitle={`${v.code}${v.contactPerson ? ` · ${v.contactPerson}` : ''}${v.phone ? ` · ${v.phone}` : ''}${v.email ? ` · ${v.email}` : ''}`}
            actions={manage && <><Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>{v.active ? <Button variant="danger" onClick={() => setDlg(true)}>Deactivate</Button> : <Button loading={busy} onClick={() => toggle('', true)}>Reactivate</Button>}</>} />
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Ordered" value={rs(h.totals.orders)} sub={`${h.orders.length} orders`} /><Kpi label="Invoiced" value={rs(h.totals.invoiced)} sub={`${h.invoices.length} invoices`} /><Kpi label="Paid (net)" value={rs(h.totals.paid)} tone="green" /><Kpi label="Outstanding" value={rs(h.totals.outstanding)} tone={h.totals.outstanding ? 'amber' : 'slate'} /></div>
          {(v.address || v.taxId || v.paymentTerms || v.notes) && <Card className="mb-4"><p className="text-sm text-slate-700">{[v.address, v.taxId && `Tax ID ${v.taxId}`, v.paymentTerms && `Terms: ${v.paymentTerms}`, v.creditDays != null && `${v.creditDays} credit days`, v.notes].filter(Boolean).join(' · ')}</p></Card>}
          <Tabs value={tab} onChange={setTab} items={[{ key: 'orders', label: 'Orders', count: h.orders.length }, { key: 'quotations', label: 'Quotations', count: h.quotations.length }, { key: 'receipts', label: 'Receipts & rejected', count: h.receipts.length }, { key: 'returns', label: 'Returns', count: h.returns.length }, { key: 'invoices', label: 'Invoices', count: h.invoices.length }, { key: 'payments', label: 'Payments', count: h.payments.length }, { key: 'prices', label: 'Item prices', count: h.prices.length }, { key: 'docs', label: 'Documents' }]} />
          <Card pad={false} className="mt-3 !rounded-t-none">
            {tab === 'orders' && <Table rows={h.orders} onRow={(o) => nav(`/purchase/orders/${o._id}`)} columns={[{ header: 'Order', render: (o) => <Mono>{o.poNumber}</Mono> }, { header: 'Date', render: (o) => dateCell(o.poDate) }, { header: 'Total', className: 'text-right', render: (o) => rs(o.total) }, { header: 'Status', render: (o) => <Tone map={PO_TONE} v={o.status} /> }]} />}
            {tab === 'quotations' && <Table rows={h.quotations} onRow={(x) => nav(`/purchase/requests/${x.request}/compare`)} columns={[{ header: 'Quotation', render: (x) => <span><Mono>{x.quotationNumber}</Mono><span className="block text-xs text-slate-500">{x.requestNumber}{x.vendorRef ? ` · ${x.vendorRef}` : ''}</span></span> }, { header: 'Date', render: (x) => dateCell(x.quotationDate) }, { header: 'Total', className: 'text-right', render: (x) => rs(x.total) }, { header: 'Status', render: (x) => <Tone map={QT_TONE} v={x.status} /> }]} />}
            {tab === 'receipts' && <Table rows={h.receipts} onRow={(x) => nav(`/purchase/receipts/${x._id}`)} columns={[{ header: 'Receipt', render: (x) => <Mono>{x.grnNumber}</Mono> }, { header: 'Order', key: 'poNumber' }, { header: 'Date', render: (x) => dateCell(x.receiptDate) }, { header: 'Rejected', render: (x) => (x.hasRejections ? <Badge tone="amber">{x.lines.filter((l) => l.rejectedQuantity > 0).map((l) => `${num(l.rejectedQuantity)} ${l.unit} ${l.description}`).join(', ')}</Badge> : '—') }, { header: 'Status', render: (x) => <Tone map={GRN_TONE} v={x.status} /> }]} />}
            {tab === 'returns' && <Table rows={h.returns} columns={[{ header: 'Return', render: (x) => <Mono>{x.returnNumber}</Mono> }, { header: 'Receipt', key: 'grnNumber' }, { header: 'Date', render: (x) => dateCell(x.returnDate) }, { header: 'Reason', key: 'reason' }, { header: 'Value', className: 'text-right', render: (x) => rs(x.totalValue) }]} />}
            {tab === 'invoices' && <Table rows={h.invoices} onRow={(i) => nav(`/purchase/invoices/${i._id}`)} columns={[{ header: 'Invoice', render: (i) => <span><Mono>{i.invoiceNumber}</Mono><span className="block text-xs text-slate-500">{i.vendorInvoiceNumber}</span></span> }, { header: 'Date', render: (i) => dateCell(i.invoiceDate) }, { header: 'Total', className: 'text-right', render: (i) => rs(i.total) }, { header: 'Outstanding', className: 'text-right', render: (i) => rs(i.outstanding) }, { header: 'Status', render: (i) => <InvBadge i={i} /> }]} />}
            {tab === 'payments' && <Table rows={h.payments} columns={[{ header: 'Payment', render: (p) => <Mono>{p.paymentNumber}</Mono> }, { header: 'Date', render: (p) => dateCell(p.paymentDate) }, { header: 'Invoice', key: 'invoiceNumber' }, { header: 'Type', render: (p) => <Badge tone={p.type === 'Payment' ? 'green' : 'amber'}>{p.type}</Badge> }, { header: 'Amount', className: 'text-right', render: (p) => rs(p.amount) }]} />}
            {tab === 'prices' && <Table dense rows={h.prices.map((p, i) => ({ ...p, _id: i }))} columns={[{ header: 'Item', key: 'description' }, { header: 'Stage', render: (p) => <Badge tone={{ Quoted: 'blue', Ordered: 'amber', Received: 'green' }[p.kind]}>{p.kind}</Badge> }, { header: 'Reference', render: (p) => <Mono>{p.ref}</Mono> }, { header: 'Date', render: (p) => dateCell(p.date) }, { header: 'Price / unit', className: 'text-right', render: (p) => `${rs(p.unitPrice)} / ${p.unit}` }]} />}
            {tab === 'docs' && <div className="p-4"><Docs type="Vendor" id={id} canUpload={manage} /></div>}
          </Card>
          <p className="mt-3 text-xs text-slate-500">Shown from recorded quotations, orders, receipts, returns, invoices and payments only — no performance score is calculated.</p>
          {edit && <VendorForm vendor={v} onClose={() => setEdit(false)} onDone={() => { setEdit(false); g.reload(); }} />}
          <ConfirmDialog open={dlg} onClose={() => setDlg(false)} danger title={`Deactivate ${v.name}?`} message="No new quotations or orders can be made with an inactive vendor. History is kept, and existing invoices can still be settled." reason confirmLabel="Deactivate" busy={busy} onConfirm={(r) => toggle(r, false)} />
        </>); }}</Async>
    </div>
  );
}
