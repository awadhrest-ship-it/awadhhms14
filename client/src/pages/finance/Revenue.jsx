import { TrendingUp } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Card, EmptyState, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { FinNav, Notice, Filters, usePeriod, mn, Bars, Section, dd } from './shared';

export default function Revenue() {
  const [f, set, q] = usePeriod({ department: '' }); const g = useGet('/finance/revenue', q);
  return (
    <div><FinNav />
      <PageHeader title="Revenue overview" subtitle="Collected revenue, charges raised and amounts outstanding — kept apart on purpose" />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option><option>Front Office</option><option>Restaurant</option><option>Bar</option></Select></label></Filters>
      <Async state={g} empty={<EmptyState icon={TrendingUp} title="No data" />} isEmpty={(d) => !d}>{(d) => (<>
        <Notice tone="blue" title="How to read this page">{d.basisNote}</Notice>
        {!d.methodClassesConfigured && <Notice title="Payment-method classes are provisional">Which methods count as cash or bank has not been confirmed. Review it under Finance → Settings.</Notice>}
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Revenue received" value={mn(d.totals.collectedMinor)} tone="green" sub={`of which advances ${mn(d.totals.advancesIncludedMinor)}`} />
          <Kpi label="Refunds paid out" value={mn(d.totals.refundedMinor)} tone="amber" sub={`Pending approval ${mn(d.refunds.pendingApprovalMinor)}`} />
          <Kpi label="Net collections" value={mn(d.totals.netCollectionsMinor)} big />
          <Kpi label="Outstanding (not revenue)" value={mn(d.outstanding.guestFolioMinor + d.outstanding.restaurantBillsMinor + d.outstanding.receivablesMinor)} tone="red" sub={`Guests ${mn(d.outstanding.guestFolioMinor)} · restaurant ${mn(d.outstanding.restaurantBillsMinor)} · receivables ${mn(d.outstanding.receivablesMinor)}`} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card title="Net collections by day"><Bars rows={d.daily} /></Card>
          <Card title="Department / channel" pad={false}><Table rows={d.byDepartment} rowKey="department" columns={[{ header: 'Department', key: 'department' }, { header: 'Received', render: (r) => mn(r.collectedMinor) }, { header: 'Refunds', render: (r) => mn(r.refundedMinor) }, { header: 'Net', render: (r) => <b>{mn(r.netMinor)}</b> }]} empty={<p className="p-4 text-sm text-slate-500">No receipts in this period.</p>} /></Card>
          <Card title="Payment method" pad={false}><Table rows={d.byMethod} rowKey="method" columns={[{ header: 'Method', render: (r) => `${r.method} (${r.methodClass})` }, { header: 'Received', render: (r) => mn(r.collectedMinor) }, { header: 'Refunds', render: (r) => mn(r.refundedMinor) }, { header: 'Net', render: (r) => <b>{mn(r.netMinor)}</b> }]} empty={<p className="p-4 text-sm text-slate-500">No receipts.</p>} /></Card>
          <Card title="Charges raised (not cash)"><dl className="space-y-1 text-sm">{Object.entries(d.chargesRaised.folio.byType).map(([k, v]) => <div key={k} className="flex justify-between"><dt>Guest folio — {k}</dt><dd>{mn(v)}</dd></div>)}
            <div className="flex justify-between"><dt>Restaurant bills (direct)</dt><dd>{mn(d.chargesRaised.restaurantDirect.totalMinor)}</dd></div>
            <div className="flex justify-between text-slate-500"><dt>Posted to rooms (already in folio)</dt><dd>{mn(d.chargesRaised.restaurantDirect.postedToRoomExcluded)}</dd></div>
            <div className="flex justify-between text-slate-500"><dt>Bar sales — not billed ({d.chargesRaised.bar.servedOrders} orders)</dt><dd>{mn(d.chargesRaised.bar.totalMinor)}</dd></div></dl><p className="mt-2 text-xs text-slate-500">{d.chargesRaised.bar.note}</p></Card>
        </div>
        <Section title="Weekly and monthly summary"><div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card pad={false} title="Weekly (week starting Monday)"><Table rows={d.weekly} rowKey="period" columns={[{ header: 'Week', render: (r) => dd(r.period) }, { header: 'Received', render: (r) => mn(r.collectedMinor) }, { header: 'Net', render: (r) => mn(r.netMinor) }]} /></Card>
          <Card pad={false} title="Monthly"><Table rows={d.monthly} rowKey="period" columns={[{ header: 'Month', key: 'period' }, { header: 'Received', render: (r) => mn(r.collectedMinor) }, { header: 'Net', render: (r) => mn(r.netMinor) }]} /></Card></div></Section>
        <ul className="text-xs text-slate-500">{d.notes.map((n) => <li key={n}>• {n}</li>)}</ul>
      </>)}</Async>
    </div>
  );
}
