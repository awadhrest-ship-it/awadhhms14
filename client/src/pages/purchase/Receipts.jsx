import { useNavigate, useSearchParams } from 'react-router-dom';
import { PackageCheck } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Card, EmptyState, PageHeader, Select, Table } from '../../components/ui';
import { SubNav, Filters, Search_, useSearch, GRN_TONE, Tone, Mono, num, dateCell } from './shared';

export default function Receipts() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [sp] = useSearchParams(); const [f, set, q] = useSearch({ search: '', status: sp.get('status') || '', vendor: '', from: '', to: '' }); const g = useGet('/purchase/receipts', q); const vendors = useGet('/purchase/vendors');
  const pending = useGet(can('purchase.receive') ? '/purchase/orders' : null, { pending: 'true' });
  return (
    <div><SubNav can={can} />
      <PageHeader title="Goods received" subtitle="Deliveries checked against purchase orders. Only accepted goods enter stock." />
      {(pending.data || []).length > 0 && <Card title={`Waiting for delivery (${pending.data.length})`} className="mb-4" pad={false}><Table dense rows={pending.data.slice(0, 8)} onRow={(o) => nav(`/purchase/orders/${o._id}/receive`)} columns={[{ header: 'Order', render: (o) => <Mono>{o.poNumber}</Mono> }, { header: 'Vendor', render: (o) => o.vendorSnapshot?.name }, { header: 'Expected', render: (o) => dateCell(o.expectedDate) }, { header: 'Receives into', key: 'deliverTo' }, { header: '', render: () => <span className="text-xs font-semibold text-brand-700">Receive →</span> }]} /></Card>}
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Receipt, order, vendor, delivery note" />
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{['Posted', 'Stock-in Failed', 'Posting', 'Voided'].map((s) => <option key={s}>{s}</option>)}</Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={PackageCheck} title="No goods receipts" />}>{(rows) => <Table rows={rows} onRow={(x) => nav(`/purchase/receipts/${x._id}`)} columns={[
        { header: 'Receipt', render: (x) => <span><Mono>{x.grnNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(x.receiptDate)}{x.deliveryNote ? ` · ${x.deliveryNote}` : ''}</span></span> }, { header: 'Order', key: 'poNumber' }, { header: 'Vendor', render: (x) => x.vendorSnapshot?.name },
        { header: 'Quantities', render: (x) => <span className="text-xs">{x.lines.map((l) => `${num(l.acceptedQuantity)}${l.rejectedQuantity ? ` (+${num(l.rejectedQuantity)} rejected)` : ''} ${l.unit}`).join(', ')}</span> }, { header: 'Stock movement', render: (x) => (x.stockMovementNumber ? <Mono>{x.stockMovementNumber}</Mono> : '—') },
        { header: 'Status', render: (x) => <span><Tone map={GRN_TONE} v={x.status} />{x.hasRejections && <Badge tone="amber" className="ml-1">Rejections</Badge>}</span> }]} />}</Async></Card>
    </div>
  );
}
