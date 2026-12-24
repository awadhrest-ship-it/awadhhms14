import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Download } from 'lucide-react';
import api, { apiError } from '../../services/api';
import { useAuth } from '../../store/auth';
import { Badge, Button, Input } from '../../components/ui';
import { toast } from '../../store/toast';
import { todayISO } from '../../utils/format';
import { useDebounced } from '../../hooks/useApi';
import { paiseToRupees } from './money';
import { newKey, idem, rs, Mono } from '../restaurant/shared';
import { Notice, Filters, Search_, clean } from '../purchase/shared';

export { newKey, idem, rs, Mono, Notice, Filters, Search_, clean, todayISO };
/** paise -> ₹ text (the server is the only place money is calculated; the UI only formats). */
export const mn = (minor) => rs(paiseToRupees(minor));
export const monthStartISO = () => `${todayISO().slice(0, 8)}01`;
export const dt = (v) => (v ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(v)) : '—');
export const dd = (v) => (v ? new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(typeof v === 'string' && v.length === 10 ? `${v}T00:00:00Z` : v)) : '—');

export const FIN_TABS = [
  { to: '/finance', label: 'Dashboard', perm: ['finance.overview.view'], exact: true },
  { to: '/finance/revenue', label: 'Revenue', perm: ['finance.revenue.view'] },
  { to: '/finance/payments', label: 'Payments', perm: ['finance.payments.view'] },
  { to: '/finance/refunds', label: 'Refunds', perm: ['finance.refund.view'] },
  { to: '/finance/expenses', label: 'Expenses', perm: ['finance.expense.view', 'finance.expense.create'] },
  { to: '/finance/vendors', label: 'Vendor payables', perm: ['finance.vendor.view'] },
  { to: '/finance/budgets', label: 'Budgets', perm: ['finance.budget.view'] },
  { to: '/finance/cash', label: 'Cash & closing', perm: ['finance.cash.shift.open', 'finance.cash.shift.manage', 'finance.cash.report.view'] },
  { to: '/finance/receivables', label: 'Receivables', perm: ['finance.receivables.view'] },
  { to: '/finance/bank', label: 'Bank', perm: ['finance.bank.view'] },
  { to: '/finance/gst', label: 'GST', perm: ['finance.gst.view'] },
  { to: '/finance/pnl', label: 'Profit & loss', perm: ['finance.pnl.view'] },
  { to: '/finance/settings', label: 'Settings', perm: ['finance.settings.manage'] },
];
export function FinNav() {
  const can = useAuth((s) => s.can); const { pathname } = useLocation();
  return (
    <nav className="mb-4 flex gap-1.5 overflow-x-auto pb-1" aria-label="Finance sections">
      {FIN_TABS.filter((t) => t.perm.some(can)).map((t) => { const active = t.exact ? pathname === t.to : pathname.startsWith(t.to);
        return <Link key={t.to} to={t.to} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${active ? 'bg-brand-700 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>{t.label}</Link>; })}
    </nav>
  );
}
/** from / to (hotel dates) + any extra filters; `q` is the cleaned params object for the API. */
export function usePeriod(extra = {}) {
  const [f, setF] = useState({ from: monthStartISO(), to: todayISO(), search: '', ...extra }); const d = useDebounced(f.search, 350);
  return [f, (k, v) => setF((x) => ({ ...x, [k]: v })), clean({ ...f, search: d })];
}
export function ExportButton({ report, params }) {
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); try { const r = await api.get(`/finance/export/${report}`, { params, responseType: 'blob' }); const url = URL.createObjectURL(r.data); const a = document.createElement('a'); a.href = url; a.download = `finance-${report}.csv`; a.click(); URL.revokeObjectURL(url); }
    catch (e) { toast.error(apiError(e).message || 'Export failed'); } finally { setBusy(false); } };
  return <Button variant="secondary" size="sm" loading={busy} onClick={go}><Download size={14} /> Export CSV</Button>;
}
export const TONE = { 'Pending Approval': 'amber', Requested: 'amber', Approved: 'blue', Executed: 'green', Paid: 'green', Rejected: 'red', Cancelled: 'slate', Open: 'blue', Closed: 'slate', Posted: 'green', Pending: 'amber', Shortage: 'red', Excess: 'amber', Balanced: 'green', Matched: 'green', Unmatched: 'amber', Excluded: 'slate', Overdue: 'red' };
export const Stat = ({ status }) => <Badge tone={TONE[status] || 'slate'}>{status}</Badge>;
export const Section = ({ title, children, note }) => <div className="mb-5"><h3 className="mb-2 text-sm font-bold text-slate-800">{title}</h3>{note && <p className="mb-2 text-xs text-slate-500">{note}</p>}{children}</div>;
/** Tiny dependency-free bar chart for trends (accessible: values are also in the table below it on each page). */
export function Bars({ rows, label = 'date', value = 'netMinor', height = 120 }) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r[value] || 0)));
  if (!rows.length) return null;
  return <div className="flex items-end gap-1 overflow-x-auto" style={{ height }} role="img" aria-label="Trend chart">{rows.map((r) => <div key={r[label]} className="flex min-w-[14px] flex-1 flex-col items-center justify-end" title={`${r[label]}: ${mn(r[value])}`}><div className={`w-full rounded-t ${r[value] < 0 ? 'bg-red-400' : 'bg-brand-500'}`} style={{ height: `${Math.max(2, (Math.abs(r[value] || 0) / max) * (height - 20))}px` }} /></div>)}</div>;
}
export { Input };
