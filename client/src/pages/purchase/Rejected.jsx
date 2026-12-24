import { useNavigate } from 'react-router-dom';
import { PackageX } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, EmptyState, PageHeader, Select, Table } from '../../components/ui';
import { SubNav, Filters, useSearch, Mono, num, dateCell } from './shared';

export default function Rejected() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [f, set, q] = useSearch({ status: '', vendor: '', from: '', to: '' }); const g = useGet('/purchase/rejected-goods', q); const vendors = useGet('/purchase/vendors');
  return (
    <div><SubNav can={can} />
      <PageHeader title="Rejected goods" subtitle="Goods refused on receipt. They never entered stock; send them back with a purchase return." />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option><option>Awaiting return</option><option>Returned</option></Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={PackageX} title="No rejected goods" text="Good news — nothing has been rejected on receipt." />}>{(rows) => <Table rows={rows} rowKey="grnLine" columns={[
        { header: 'Receipt', render: (r) => <span><Mono>{r.grnNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(r.date)} · {r.poNumber}</span></span> }, { header: 'Vendor', key: 'vendorName' },
        { header: 'Item', render: (r) => <span className="font-semibold">{r.description}<span className="block text-xs font-normal text-slate-500">{r.reason}{r.notes ? ` — ${r.notes}` : ''}</span></span> },
        { header: 'Rejected', render: (r) => `${num(r.rejectedQuantity)} ${r.unit}` }, { header: 'Returned', render: (r) => num(r.returnedQuantity) }, { header: 'By', render: (r) => <span className="text-xs">{r.rejectedByName}</span> },
        { header: 'Status', render: (r) => <Badge tone={r.status === 'Returned' ? 'green' : 'amber'}>{r.status}</Badge> },
        { header: '', render: (r) => can('purchase.return') && r.awaitingReturnQuantity > 0 && <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); nav(`/purchase/returns/new?grn=${r.grn}`); }}>Return</Button> }]} />}</Async></Card>
    </div>
  );
}
