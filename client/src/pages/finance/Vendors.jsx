import { Link } from 'react-router-dom';
import { Truck } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Card, EmptyState, Kpi, PageHeader, Table } from '../../components/ui';
import { FinNav, Notice, Filters, usePeriod, mn, dd, ExportButton, Mono } from './shared';

export default function Vendors() {
  const [f, set, q] = usePeriod({}); const pay = useGet('/finance/vendor/payables'); const pm = useGet('/finance/vendor/payments', { from: q.from, to: q.to });
  return (
    <div><FinNav />
      <PageHeader title="Vendor payables & payments" subtitle="A read-only view of the Purchase module's invoices and payment ledger" actions={<span className="flex gap-2"><ExportButton report="payables" params={{}} /><ExportButton report="vendor-payments" params={{ from: q.from, to: q.to }} /></span>} />
      <Notice tone="blue" title="Single source of truth">Vendor invoices, payments and reversals are recorded in <Link to="/purchase/payments" className="underline">Purchase → Vendor payments</Link>. Finance only reads them: nothing is edited here and a reversal stays a traceable reversal.</Notice>
      <Async state={pay} empty={<Card><EmptyState icon={Truck} title="No open vendor invoices" text="Everything recorded has been paid." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Owed to vendors" value={mn(d.totalOutstandingMinor)} tone="amber" sub={`${d.rows.length} open invoices`} /><Kpi label="Overdue" value={mn(d.overdueMinor)} tone={d.overdueMinor ? 'red' : 'slate'} />{d.byDepartment.slice(0, 2).map((x) => <Kpi key={x.department} label={`Owed — ${x.department}`} value={mn(x.outstandingMinor)} />)}</div>
        <Card title="Open invoices" pad={false}><Table rows={d.rows} columns={[{ header: 'Invoice', render: (r) => <Link className="text-brand-700 underline" to={`/purchase/invoices/${r._id}`}><Mono>{r.invoiceNumber}</Mono></Link> }, { header: 'Vendor', key: 'vendorName' }, { header: 'Department', render: (r) => r.department || '—' }, { header: 'Due', render: (r) => <span>{r.dueDate ? dd(r.dueDate) : '—'}{r.overdue && <Badge tone="red" className="ml-1">overdue</Badge>}</span> }, { header: 'Total', render: (r) => mn(r.totalMinor) }, { header: 'Outstanding', render: (r) => <b>{mn(r.outstandingMinor)}</b> }]} /></Card></>)}</Async>
      <div className="mt-5"><Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)} /></div>
      <Async state={pm} empty={<Card><EmptyState icon={Truck} title="No vendor payments in this period" /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<Card title={`Payments & reversals — net paid ${mn(d.netPaidMinor)}`} pad={false}><Table rows={d.rows} columns={[{ header: 'Payment', render: (r) => <Mono>{r.paymentNumber}</Mono> }, { header: 'Date', render: (r) => dd(r.paymentDate) }, { header: 'Vendor', key: 'vendorName' }, { header: 'Invoice', render: (r) => r.invoiceNumber }, { header: 'Method', render: (r) => r.method || '—' }, { header: 'Type', render: (r) => <Badge tone={r.type === 'Payment' ? 'green' : 'amber'}>{r.type}</Badge> }, { header: 'Amount', render: (r) => <b>{r.type === 'Payment' ? '' : '−'}{mn(r.amountMinor)}</b> }]} /></Card>)}</Async>
    </div>
  );
}
