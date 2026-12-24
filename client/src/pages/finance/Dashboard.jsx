import { Link } from 'react-router-dom';
import { Landmark } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Card, EmptyState, Kpi, PageHeader, Select } from '../../components/ui';
import { DEPARTMENTS } from '../../utils/constants';
import { FinNav, Notice, Filters, usePeriod, mn, Bars, ExportButton } from './shared';

export default function FinanceDashboard() {
  const [f, set, q] = usePeriod({ department: '' }); const g = useGet('/finance/dashboard', q);
  return (
    <div><FinNav />
      <PageHeader title="Finance dashboard" subtitle="Collections, spending, cash closing, receivables and reconciliation in one place" />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option>{(DEPARTMENTS || []).map((d) => <option key={d}>{d}</option>)}</Select></label></Filters>
      <Async state={g} empty={<EmptyState icon={Landmark} title="Nothing to show" />} isEmpty={(d) => !d}>{(d) => { const S = d.sections; const R = S.revenue; return (<>
        <Notice tone="blue" title="Cash-basis figures (provisional)">Revenue means money actually received less refunds paid out. Charges raised, amounts outstanding, commitments and unpaid expenses are shown separately and are never counted as revenue.</Notice>
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {R && <><Kpi label="Revenue received" value={mn(R.totals.collectedMinor)} sub={`Net of refunds ${mn(R.totals.netCollectionsMinor)}`} tone="green" to="/finance/revenue" />
            <Kpi label="Outstanding guest payments" value={mn(R.outstanding.guestFolioMinor)} sub={`${R.outstanding.guestFolios} folios · restaurant ${mn(R.outstanding.restaurantBillsMinor)}`} tone="amber" to="/finance/payments" /></>}
          {S.refunds && <Kpi label="Refunds pending approval" value={mn(S.refunds.pendingApprovalMinor)} sub={`Approved, not paid out ${mn(S.refunds.approvedNotPaidMinor)}`} tone="amber" to="/finance/refunds" />}
          {S.expenses && <Kpi label="Expenses" value={mn(S.expenses.paidMinor)} sub={`Approved unpaid ${mn(S.expenses.approvedUnpaidMinor)} · requested ${mn(S.expenses.requestedMinor)}`} to="/finance/expenses" />}
          {S.vendorPayables && <Kpi label="Vendor payables" value={mn(S.vendorPayables.totalOutstandingMinor)} sub={`${S.vendorPayables.invoices} open invoices · overdue ${mn(S.vendorPayables.overdueMinor)}`} tone={S.vendorPayables.overdueMinor ? 'red' : 'slate'} to="/finance/vendors" />}
          {S.receivables && <Kpi label="Receivables" value={mn(S.receivables.totals.outstandingMinor)} sub={`Corporate ${mn(S.receivables.totals.corporateOutstandingMinor)} · agents ${mn(S.receivables.totals.travelAgentOutstandingMinor)}`} to="/finance/receivables" />}
          {S.cash && <Kpi label="Cash mismatch (today)" value={mn(S.cash.today.mismatch.netMinor)} sub={`${S.cash.today.mismatch.shifts} shift(s) · ${S.cash.unclosed} unclosed`} tone={S.cash.today.mismatch.shifts ? 'red' : 'green'} to="/finance/cash" />}
          {S.gst && <Kpi label="Tax recorded on bills" value={mn(S.gst.summary.taxCollectedMinor)} sub={`${S.gst.summary.incompleteDocuments} with incomplete tax data`} to="/finance/gst" />}
        </div>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          {R && <Card title="Revenue trend (net collections per day)"><Bars rows={R.daily} /><p className="mt-2 text-xs text-slate-500">Weekly: {R.weekly.length} week(s) · Monthly: {R.monthly.map((m) => `${m.period} ${mn(m.netMinor)}`).join(' · ') || '—'}</p></Card>}
          {R && <Card title="Revenue by department / channel"><ul className="divide-y divide-slate-100 text-sm">{R.byDepartment.map((x) => <li key={x.department} className="flex justify-between py-1.5"><span>{x.department}</span><b>{mn(x.netMinor)}</b></li>)}{!R.byDepartment.length && <li className="py-2 text-slate-500">No receipts in this period</li>}</ul><p className="mt-2 text-xs text-slate-500">Bar: not counted — the hotel has not decided where bar sales are billed.</p></Card>}
          {S.budgets && <Card title="Budget utilisation">{S.budgets.rows.length ? <ul className="space-y-2 text-sm">{S.budgets.rows.map((b) => <li key={b._id}><div className="flex justify-between"><span>{b.name} <span className="text-xs text-slate-500">({b.department})</span></span><b className={b.overBudget ? 'text-red-600' : ''}>{b.utilisationPercent ?? '—'}%</b></div><div className="h-1.5 rounded bg-slate-100"><div className={`h-1.5 rounded ${b.overBudget ? 'bg-red-500' : 'bg-brand-500'}`} style={{ width: `${Math.min(100, b.utilisationPercent || 0)}%` }} /></div></li>)}</ul> : <p className="text-sm text-slate-500">Budget not configured. Create department budgets under Purchase → Department budgets.</p>}</Card>}
          {S.bank && <Card title="Bank reconciliation status">{S.bank.accounts.length ? <ul className="divide-y divide-slate-100 text-sm">{S.bank.accounts.map((a) => <li key={a.account} className="flex justify-between py-1.5"><span>{a.account}</span><span>{a.unmatchedLines} unmatched · {a.lastReconciledTo ? `reconciled to ${new Date(a.lastReconciledTo).toISOString().slice(0, 10)}` : 'never reconciled'}</span></li>)}</ul> : <p className="text-sm text-slate-500">No bank account configured yet. <Link to="/finance/bank" className="font-semibold text-brand-700 underline">Add one</Link>.</p>}</Card>}
          {S.receivables && <Card title="Receivable ageing (days since billed)"><ul className="divide-y divide-slate-100 text-sm">{S.receivables.ageing.map((a) => <li key={a.bucket} className="flex justify-between py-1.5"><span>{a.bucket} days</span><b>{mn(a.totalMinor)}</b></li>)}{!S.receivables.ageing.length && <li className="py-2 text-slate-500">Nothing outstanding</li>}</ul></Card>}
          {S.gst?.warnings?.length > 0 && <Card title="GST data notes"><ul className="list-disc pl-5 text-sm text-slate-600">{S.gst.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Card>}
        </div>
        <div className="mt-3 flex gap-2"><ExportButton report="payments" params={q} /></div>
      </>); }}</Async>
    </div>
  );
}
