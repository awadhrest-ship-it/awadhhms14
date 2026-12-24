import { useState } from 'react';
import { Scale } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Card, EmptyState, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { FinNav, Notice, Filters, usePeriod, mn, dt, Mono } from './shared';

export default function Pnl() {
  const [f, set, q] = usePeriod({ department: '' }); const g = useGet('/finance/pnl', q); const [sec, setSec] = useState('');
  return (
    <div><FinNav />
      <PageHeader title="Profit & loss" subtitle="Built from recorded transactions, with the basis shown and no double counting" />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option><option>Front Office</option><option>Restaurant</option><option>Kitchen</option><option>Stores</option><option>Housekeeping</option><option>Maintenance</option></Select></label></Filters>
      <Async state={g} empty={<Card><EmptyState icon={Scale} title="No data" /></Card>} isEmpty={(d) => !d}>{(d) => (<>
        <Notice tone="blue" title="Basis (provisional, until the hotel confirms its accounting rules)">Revenue: {d.method.revenueBasis}. Purchases: {d.method.purchaseBasis}. Expenses: {d.method.expenseBasis}. This is not a double-entry ledger.</Notice>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Net revenue received" value={mn(d.revenue.netMinor)} tone="green" sub={`Refunds ${mn(d.revenue.refundsMinor)}`} /><Kpi label="Purchases (Phase 9)" value={mn(d.purchases.totalMinor)} tone="amber" /><Kpi label="Operating expenses (paid)" value={mn(d.operatingExpenses.totalMinor)} tone="amber" sub={`${d.operatingExpenses.count} expense(s)`} /><Kpi label="Net result" value={mn(d.result.netResultMinor)} big tone={d.result.netResultMinor < 0 ? 'red' : 'green'} sub={`After purchases ${mn(d.result.grossAfterPurchasesMinor)}`} /></div>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card title="By department" pad={false}><Table rows={d.departments} rowKey="department" columns={[{ header: 'Department', key: 'department' }, { header: 'Revenue', render: (r) => mn(r.revenueMinor) }, { header: 'Purchases', render: (r) => mn(r.purchasesMinor) }, { header: 'Expenses', render: (r) => mn(r.operatingExpensesMinor + r.repairCostsMinor) }, { header: 'Result', render: (r) => <b className={r.resultMinor < 0 ? 'text-red-600' : ''}>{mn(r.resultMinor)}</b> }]} empty={<p className="p-3 text-xs text-slate-500">No activity.</p>} /></Card>
          <Card title="Supporting transactions"><ul className="space-y-1 text-sm">{[['revenue', 'Receipts'], ['refunds', 'Refunds paid out'], ['purchases', 'Vendor payments / reversals'], ['expenses', 'Paid expenses']].map(([k, l]) => <li key={k}><button className="text-brand-700 underline" onClick={() => setSec(k)}>{l}</button></li>)}</ul><p className="mt-2 text-xs text-slate-500">Every figure links back to the original records by reference.</p></Card>
          <Card title="Memo items (not in the result)"><dl className="space-y-1 text-sm"><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Purchases on the {d.memo.otherPurchaseBasis} basis</dt><dd>{mn(d.memo.otherPurchaseBasisMinor)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Expenses requested (not approved)</dt><dd>{mn(d.memo.expensesRequestedMinor)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Expenses approved, unpaid</dt><dd>{mn(d.memo.expensesApprovedUnpaidMinor)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Repair costs (not included)</dt><dd>{mn(d.memo.repairCostsNotIncludedMinor)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Guests still owe</dt><dd>{mn(d.memo.outstanding.guestFolioMinor)}</dd></div><div className="flex justify-between gap-3"><dt className="min-w-0 break-words">Owed to vendors is shown under Vendor payables</dt><dd /></div>{d.memo.excludedBankRows.map((x) => <div key={x.kind} className="flex justify-between"><dt>Bank rows excluded: {x.kind} ({x.count})</dt><dd>{mn(x.amountMinor)}</dd></div>)}</dl></Card>
          <Card title="Not included / limitations"><ul className="list-disc pl-5 text-xs text-slate-600">{[...d.notIncluded, ...d.limitations].map((n) => <li key={n}>{n}</li>)}</ul></Card></div></>)}</Async>
      {sec && <Lines section={sec} q={q} onClose={() => setSec('')} />}
    </div>
  );
}
function Lines({ section, q, onClose }) {
  const g = useGet('/finance/pnl/lines', { ...q, section });
  return <Modal open onClose={onClose} title={`Supporting transactions — ${section}`} size="xl"><Async state={g} empty={<p className="text-sm text-slate-500">No transactions.</p>} isEmpty={(d) => !d.rows.length}>{(d) => (<><p className="mb-2 text-sm">Total {mn(d.totalMinor)}{d.truncated ? ' (first 1000 shown)' : ''}</p><Table dense rows={d.rows} rowKey="sourceRef" columns={[{ header: 'Date', key: 'businessDate' }, { header: 'Reference', render: (r) => <Mono>{r.sourceRef}</Mono> }, { header: 'Description', render: (r) => <span className="text-xs">{r.label}</span> }, { header: 'Dept', render: (r) => r.department || '—' }, { header: 'Method', key: 'method' }, { header: 'Amount', render: (r) => mn(r.amountMinor) }]} /></>)}</Async></Modal>;
}
