import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, ReceiptText } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Button, Card, EmptyState, PageHeader, Select, Table } from '../../components/ui';
import { SubNav, Filters, Search_, useSearch, INV_TONE, PAYST_TONE, InvBadge, Mono, rs, dateCell } from './shared';

export default function Invoices() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [sp] = useSearchParams(); const [f, set, q] = useSearch({ search: '', status: sp.get('status') || '', paymentStatus: '', vendor: '', overdue: '', from: '', to: '' }); const g = useGet('/purchase/invoices', q); const vendors = useGet('/purchase/vendors');
  return (
    <div><SubNav can={can} />
      <PageHeader title="Vendor invoices" subtitle="What vendors have billed, what has been paid and what is still owed" actions={can('purchase.invoice.manage') && <Link to="/purchase/invoices/new"><Button><Plus size={15} />Record invoice</Button></Link>} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Invoice no., order, vendor" />
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Invoice status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{Object.keys(INV_TONE).map((s) => <option key={s}>{s}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Payment<Select value={f.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value)}><option value="">All</option>{Object.keys(PAYST_TONE).map((s) => <option key={s}>{s}</option>)}</Select></label>
        <label className="flex items-center gap-1.5 pb-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={!!f.overdue} onChange={(e) => set('overdue', e.target.checked ? 'true' : '')} />Overdue only</label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={ReceiptText} title="No vendor invoices" />}>{(rows) => <Table rows={rows} onRow={(i) => nav(`/purchase/invoices/${i._id}`)} columns={[
        { header: 'Invoice', render: (i) => <span><Mono>{i.invoiceNumber}</Mono><span className="block text-xs text-slate-500">{i.vendorInvoiceNumber} · {dateCell(i.invoiceDate)}</span></span> }, { header: 'Vendor', render: (i) => i.vendorSnapshot?.name }, { header: 'Order', render: (i) => i.poNumber || <span className="text-xs text-slate-400">none</span> },
        { header: 'Due', render: (i) => dateCell(i.dueDate) }, { header: 'Total', className: 'text-right', render: (i) => rs(i.total) }, { header: 'Paid', className: 'text-right', render: (i) => rs(i.paid) }, { header: 'Outstanding', className: 'text-right', render: (i) => <b>{rs(i.outstanding)}</b> }, { header: 'Status', render: (i) => <InvBadge i={i} /> }]} />}</Async></Card>
    </div>
  );
}
