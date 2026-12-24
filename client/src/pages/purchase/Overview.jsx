import { Link } from 'react-router-dom';
import { ClipboardList, Plus } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Button, Card, Kpi, PageHeader } from '../../components/ui';
import { SubNav, Notice, rs } from './shared';

export default function Overview() {
  const can = useAuth((s) => s.can); const g = useGet('/purchase/overview');
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase & vendors" subtitle="Requests, approvals, quotations, orders, goods received, invoices and vendor payments" actions={can('purchase.request.create') && <Link to="/purchase/requests/new"><Button><Plus size={15} />New purchase request</Button></Link>} />
      <Async state={g} isEmpty={() => false}>{(d) => (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Awaiting approval" value={d.requests.pendingApproval} to="/purchase/requests?status=Pending Approval" tone={d.requests.pendingApproval ? 'amber' : 'slate'} sub={d.requests.pendingApproval ? 'Decide in Approvals' : 'Nothing waiting'} />
            <Kpi label="Approved, to be ordered" value={d.requests.awaitingOrder} to="/purchase/requests?status=Approved,Partially Ordered" tone="blue" />
            <Kpi label="My drafts" value={d.requests.drafts} to="/purchase/requests?status=Draft" />
            {d.requests.rejectedMine > 0 && <Kpi label="Rejected requests" value={d.requests.rejectedMine} to="/purchase/requests?status=Rejected&mine=true" tone="red" sub="Revise & re-submit" />}
            {d.orders && <>
              <Kpi label="Open orders" value={d.orders.pendingDelivery} to="/purchase/orders?pending=true" sub={d.orders.overdueDelivery ? `${d.orders.overdueDelivery} past expected date` : 'Awaiting delivery'} tone={d.orders.overdueDelivery ? 'red' : 'slate'} />
              <Kpi label="Rejected goods" value={d.rejectedAwaitingReturn} to="/purchase/rejected" tone={d.rejectedAwaitingReturn ? 'amber' : 'slate'} sub="Awaiting return" />
              <Kpi label="Needs attention" value={d.orders.needAttention} to="/purchase/receipts?status=Stock-in Failed" tone={d.orders.needAttention ? 'red' : 'green'} sub={d.orders.needAttention ? 'Stock-in / stock-out to retry' : 'All receipts complete'} />
              <Kpi label="Owed to vendors" value={rs(d.invoices.outstanding)} to="/purchase/invoices?status=Recorded,Approved,Pending Verification" sub={`${d.invoices.open} open · ${d.invoices.overdue} overdue`} tone={d.invoices.overdue ? 'red' : 'slate'} />
            </>}
          </div>
          <Card title="Department budgets" action={<Link to="/purchase/budgets" className="text-xs font-semibold text-brand-700">Open budgets</Link>}>
            {d.budgets.budgets.length === 0 ? <Notice title="No department budget is configured" >The hotel has not set any budget yet (periods, owners and amounts are still to be confirmed). Nothing is blocked because of a budget. {can('purchase.budget.manage') && <Link to="/purchase/budgets" className="font-semibold underline">Add a budget</Link>}</Notice>
              : <div className="space-y-2">{d.budgets.budgets.map((b) => <div key={b._id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-semibold">{b.department} · {b.name}</span><span className={b.overBudget ? 'font-semibold text-red-700' : 'text-slate-600'}>{rs(b.figures.exposure)} of {rs(b.amount)} ({b.usedPercent}%)</span></div>)}</div>}
            {d.budgets.notConfigured.length > 0 && d.budgets.budgets.length > 0 && <p className="mt-2 text-xs text-slate-500">Not configured: {d.budgets.notConfigured.join(', ')}</p>}
          </Card>
          <p className="flex items-center gap-1.5 text-xs text-slate-500"><ClipboardList size={14} />Approval thresholds and hierarchy are still to be confirmed with the hotel — see <Link to="/purchase/settings" className="font-semibold underline">Purchase settings</Link>.</p>
        </div>)}</Async>
    </div>
  );
}
