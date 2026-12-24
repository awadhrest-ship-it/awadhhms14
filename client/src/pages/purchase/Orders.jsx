import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShoppingBag } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Card, EmptyState, PageHeader, Select, Table, Button } from '../../components/ui';
import { DEPARTMENTS } from '../../utils/constants';
import { SubNav, Filters, Search_, useSearch, PO_TONE, Tone, Mono, rs, dateCell } from './shared';

export default function Orders() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [sp] = useSearchParams(); const [f, set, q] = useSearch({ search: '', status: '', vendor: '', department: '', from: '', to: '', pending: sp.get('pending') || '' });
  const g = useGet('/purchase/orders', q); const vendors = useGet('/purchase/vendors');
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase orders" subtitle="Orders placed with vendors from approved requests" actions={can('purchase.order.manage') && <Link to="/purchase/requests?status=Approved,Partially Ordered"><Button variant="secondary">Approved requests to order</Button></Link>} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="PO, request, vendor, item" />
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{Object.keys(PO_TONE).map((s) => <option key={s}>{s}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></label>
        <label className="flex items-center gap-1.5 pb-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={!!f.pending} onChange={(e) => set('pending', e.target.checked ? 'true' : '')} />Awaiting delivery only</label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={ShoppingBag} title="No purchase orders" text="Open an approved request and choose “Create purchase order”." />}>{(rows) => <Table rows={rows} onRow={(o) => nav(`/purchase/orders/${o._id}`)} columns={[
        { header: 'Order', render: (o) => <span><Mono>{o.poNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(o.poDate)} · {o.requestNumber || 'direct'}</span></span> }, { header: 'Vendor', render: (o) => o.vendorSnapshot?.name }, { header: 'Department', key: 'department' },
        { header: 'Expected', render: (o) => dateCell(o.expectedDate) }, { header: 'Total', className: 'text-right', render: (o) => rs(o.total) },
        { header: 'Received', render: (o) => { const t = o.lines.reduce((s, l) => s + l.orderedQ, 0); const a = o.lines.reduce((s, l) => s + l.acceptedQ, 0); return t ? `${Math.round((a / t) * 100)}%` : '—'; } }, { header: 'Status', render: (o) => <Tone map={PO_TONE} v={o.status} /> }]} />}</Async></Card>
    </div>
  );
}
