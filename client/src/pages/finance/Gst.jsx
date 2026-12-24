import { FileText } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Card, EmptyState, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { FinNav, Notice, Filters, usePeriod, mn, dd, ExportButton, Mono } from './shared';

export default function Gst() {
  const [f, set, q] = usePeriod({ department: '' }); const g = useGet('/finance/gst', q);
  return (
    <div><FinNav />
      <PageHeader title="GST report (internal)" subtitle="Tax exactly as recorded on documents — not a return and not recalculated" actions={<ExportButton report="gst" params={q} />} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option><option>Restaurant</option><option>Front Office</option></Select></label></Filters>
      <Async state={g} empty={<Card><EmptyState icon={FileText} title="No data" /></Card>} isEmpty={(d) => !d}>{(d) => (<>
        {d.warnings.map((w) => <Notice key={w} title="Data note">{w}</Notice>)}<Notice tone="blue" title="Internal report only">{d.disclaimer} {d.barNote}</Notice>
        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Taxable value" value={mn(d.summary.taxableValueMinor)} /><Kpi label="Non-taxable value" value={mn(d.summary.nonTaxableValueMinor)} /><Kpi label="Tax recorded" value={mn(d.summary.taxCollectedMinor)} tone="green" /><Kpi label="No tax data" value={mn(d.summary.noTaxDataValueMinor)} tone="amber" sub={`${d.summary.incompleteDocuments} document(s)`} /></div>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card title="By tax code / rate" pad={false}><Table rows={d.byRate} rowKey="code" columns={[{ header: 'Tax', render: (r) => <span>{r.name} <span className="text-xs text-slate-500">({r.code}, {r.ratePercent}%)</span></span> }, { header: 'Catalogue', render: (r) => <Badge tone={r.inConfiguration ? 'green' : 'amber'}>{r.inConfiguration ? 'configured' : 'not in configuration'}</Badge> }, { header: 'Taxable', render: (r) => mn(r.taxableMinor) }, { header: 'Tax', render: (r) => <b>{mn(r.taxMinor)}</b> }]} empty={<p className="p-3 text-xs text-slate-500">No tax recorded.</p>} /></Card>
          <Card title="By department" pad={false}><Table rows={d.byDepartment} rowKey="department" columns={[{ header: 'Department', key: 'department' }, { header: 'Taxable', render: (r) => mn(r.taxableMinor) }, { header: 'Non-taxable', render: (r) => mn(r.nonTaxableMinor) }, { header: 'No tax data', render: (r) => mn(r.noTaxDataMinor) }, { header: 'Tax', render: (r) => <b>{mn(r.taxMinor)}</b> }]} empty={<p className="p-3 text-xs text-slate-500">No documents.</p>} /></Card>
          <Card title="By date" pad={false}><Table rows={d.byDate} rowKey="date" columns={[{ header: 'Date', render: (r) => dd(r.date) }, { header: 'Taxable', render: (r) => mn(r.taxableMinor) }, { header: 'Tax', render: (r) => <b>{mn(r.taxMinor)}</b> }, { header: 'No tax data', render: (r) => mn(r.noTaxDataMinor) }]} empty={<p className="p-3 text-xs text-slate-500">No documents.</p>} /></Card>
          <Card title="Incomplete tax information" pad={false}><Table rows={d.incomplete} rowKey="ref" columns={[{ header: 'Document', render: (r) => <span><Mono>{r.ref}</Mono><span className="block text-xs text-slate-500">{r.source} · {dd(r.date)}</span></span> }, { header: 'Value', render: (r) => mn(r.valueMinor) }, { header: 'Why', render: (r) => <span className="text-xs">{r.reason}</span> }]} empty={<p className="p-3 text-xs text-slate-500">None.</p>} /></Card></div></>)}</Async>
    </div>
  );
}
