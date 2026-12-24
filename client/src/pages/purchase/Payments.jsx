import { Link, useNavigate } from 'react-router-dom';
import { Banknote } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Card, EmptyState, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { SubNav, Notice, Filters, Search_, useSearch, Mono, rs, dateCell } from './shared';

export default function Payments() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [f, set, q] = useSearch({ search: '', vendor: '', type: '', from: '', to: '' }); const g = useGet('/purchase/payments', q); const owed = useGet('/purchase/finance/payables'); const vendors = useGet('/purchase/vendors');
  const net = (g.data || []).reduce((s, p) => s + (p.type === 'Payment' ? p.amount : -p.amount), 0);
  return (
    <div><SubNav can={can} />
      <PageHeader title="Vendor payment tracking" subtitle="Payments recorded against vendor invoices (immutable — corrected only by a reversal)" />
      <Notice tone="blue" title="Accounts & Finance (Phase 12) boundary">This is where vendor payments are recorded and tracked. Cash counters, bank reconciliation, GST and profit & loss belong to the Finance phase, which will read these same records.</Notice>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3"><Kpi label="Owed to vendors" value={rs((owed.data || []).reduce((s, i) => s + i.outstanding, 0))} sub={`${(owed.data || []).length} open invoices · ${(owed.data || []).filter((i) => i.overdue).length} overdue`} tone="amber" /><Kpi label="Net paid (this list)" value={rs(net)} tone="green" /></div>
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Payment, invoice, vendor, reference" />
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Type<Select value={f.type} onChange={(e) => set('type', e.target.value)}><option value="">All</option><option>Payment</option><option>Reversal</option></Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={Banknote} title="No payments recorded" text="Open a vendor invoice and choose “Record payment”." />}>{(rows) => <Table rows={rows} onRow={(p) => nav(`/purchase/invoices/${p.invoice}`)} columns={[
        { header: 'Payment', render: (p) => <span><Mono>{p.paymentNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(p.paymentDate)} · {p.recordedByName}</span></span> }, { header: 'Vendor', key: 'vendorName' }, { header: 'Invoice', render: (p) => <span>{p.invoiceNumber}<span className="block text-xs text-slate-500">{p.vendorInvoiceNumber}</span></span> },
        { header: 'Method', render: (p) => <span className="text-xs">{p.method || '—'}{p.reference ? ` · ${p.reference}` : ''}</span> }, { header: 'Type', render: (p) => <Badge tone={p.type === 'Payment' ? 'green' : 'amber'}>{p.type}</Badge> }, { header: 'Amount', className: 'text-right', render: (p) => <b className={p.type === 'Reversal' ? 'text-red-700' : ''}>{p.type === 'Reversal' ? '−' : ''}{rs(p.amount)}</b> }]} />}</Async></Card>
      <p className="mt-3 text-xs"><Link to="/purchase/reports" className="font-semibold text-brand-700 underline">Outstanding balances and payment reports</Link></p>
    </div>
  );
}
