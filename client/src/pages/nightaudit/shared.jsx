import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../store/auth';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { Badge, Button, Input } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { Mono, Notice, mn, dt, dd } from '../finance/shared';

export { Mono, Notice, mn, dt, dd };

export const NA_TABS = [
  { to: '/night-audit', label: 'Audit overview', perm: ['nightaudit.view'], exact: true },
  { to: '/night-audit/room-charges', label: 'Room charges', perm: ['nightaudit.view'] },
  { to: '/night-audit/occupancy', label: 'Occupancy', perm: ['nightaudit.view'] },
  { to: '/night-audit/cashier', label: 'Cashier', perm: ['nightaudit.cashier.view'] },
  { to: '/night-audit/payments', label: 'Payments', perm: ['nightaudit.payments.view'] },
  { to: '/night-audit/closings', label: 'Department closings', perm: ['nightaudit.closings.view'] },
  { to: '/night-audit/report', label: 'Daily report', perm: ['nightaudit.report.generate', 'nightaudit.history.view'] },
  { to: '/night-audit/history', label: 'Audit history', perm: ['nightaudit.history.view'] },
  { to: '/night-audit/settings', label: 'Settings', perm: ['nightaudit.configure'] },
];
/** Tabs keep the selected business date in the URL (?date=) so every screen shows the same night. */
export function NaNav() {
  const can = useAuth((s) => s.can); const { pathname, search } = useLocation();
  return (
    <nav className="mb-4 flex gap-1.5 overflow-x-auto pb-1" aria-label="Night audit sections">
      {NA_TABS.filter((t) => t.perm.some(can)).map((t) => { const active = t.exact ? pathname === t.to : pathname.startsWith(t.to);
        return <Link key={t.to} to={`${t.to}${t.to.endsWith('history') || t.to.endsWith('settings') ? '' : search}`} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${active ? 'bg-brand-700 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>{t.label}</Link>; })}
    </nav>
  );
}
/** [date, setDate]: '' means "let the server suggest the business date". */
export function useAuditDate() { const [sp, setSp] = useSearchParams(); const date = sp.get('date') || ''; return [date, (v) => { const n = new URLSearchParams(sp); if (v) n.set('date', v); else n.delete('date'); setSp(n, { replace: true }); }]; }
export function DateBar({ date, setDate, shown, suggested, children }) {
  return (
    <div className="mb-3 flex flex-wrap items-end gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-200">
      <label className="text-xs font-semibold text-slate-600">Hotel business date<Input type="date" value={date || shown || ''} onChange={(e) => setDate(e.target.value)} /></label>
      {suggested && shown !== suggested && <Button size="sm" variant="secondary" onClick={() => setDate('')}>Use current ({dd(suggested)})</Button>}
      <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
export const AUDIT_TONE = { 'Not Started': 'slate', 'In Progress': 'blue', Completed: 'green', 'Completed with Discrepancies': 'amber' };
export const STATE_TONE = { Posted: 'green', AlreadyOnFolio: 'blue', Pending: 'amber', Posting: 'amber', Failed: 'red', Unresolvable: 'red', Ineligible: 'slate' };
export const STATE_LABEL = { AlreadyOnFolio: 'Already on folio', Unresolvable: 'Cannot be priced' };
export const SEV_TONE = { info: 'blue', warning: 'amber', critical: 'red' };
export const closeTone = (s = '') => (/^Completed with/.test(s) ? 'amber' : /^Completed/.test(s) ? 'green' : s === 'Pending' ? 'amber' : 'slate');
export const Sev = ({ s }) => <Badge tone={SEV_TONE[s] || 'slate'}>{s}</Badge>;

/** Links into the owning modules - the audit never edits those records. */
export function RecordLinks({ links = {} }) {
  const out = [];
  if (links.reservation) out.push(<Link key="r" className="text-brand-700 underline" to={`/reservations/${links.reservation}`}>Reservation</Link>);
  if (links.room) out.push(<Link key="m" className="text-brand-700 underline" to={`/rooms/${links.room}`}>Room</Link>);
  if (links.folio) out.push(<Link key="f" className="text-brand-700 underline" to={`/bills/${links.folio}`}>Folio</Link>);
  if (links.shift) out.push(<Link key="s" className="text-brand-700 underline" to="/finance/cash">Shift</Link>);
  if (links.refund) out.push(<Link key="x" className="text-brand-700 underline" to="/finance/refunds">Refund</Link>);
  return out.length ? <span className="flex flex-wrap gap-x-3 text-xs">{out}</span> : null;
}
/** Findings of a verification (live, read-only). Persisted + acknowledgeable ones are handled by AuditDiscrepancies in Audit.jsx. */
export function Findings({ items = [], empty = 'Nothing inconsistent was found.' }) {
  if (!items.length) return <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 ring-1 ring-emerald-200">{empty}</p>;
  return <ul className="divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">{items.map((d, i) => (
    <li key={d._id || `${d.code}-${i}`} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><Sev s={d.severity} /><Mono>{d.code}</Mono>{d.status && d.status !== 'Open' && <Badge tone="green">{d.status}</Badge>}</div><p className="mt-1 text-slate-700">{d.message}</p>{d.ack?.note && <p className="mt-1 text-xs text-slate-500">Reviewed by {d.ack.byName}: {d.ack.note}</p>}</div><RecordLinks links={d.links} /></li>))}</ul>;
}
/** Run a verification and STORE it against the audit (needs an in-progress audit). */
export function StoreVerification({ date, kind, audit, canRun, onDone }) {
  const [run, busy] = useAction();
  if (!canRun || audit?.status !== 'In Progress') return null;
  return <Button size="sm" loading={busy} onClick={() => run(() => api.post(`/night-audit/audits/${date}/verify/${kind}`)).then((r) => { toast.success(`Verification stored (${r.data.data.discrepancies.length} finding(s))`); onDone?.(); }).catch((e) => toast.error(e.message))}>Run &amp; store verification</Button>;
}
export function ConfirmBox({ open, onClose, title, children, confirm, busy, onConfirm, danger }) {
  return <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirm}</Button></>}><div className="space-y-2 text-sm text-slate-700">{children}</div></Modal>;
}
export const useToggle = (v = false) => { const [x, set] = useState(v); return [x, () => set(true), () => set(false)]; };

/** Selected date + the audit record of that date (null while Not Started) - light requests only. */
export function useAuditCtx() {
  const [date, setDate] = useAuditDate(); const cfg = useGet('/night-audit/settings'); const shown = date || cfg.data?.suggestedDate || '';
  const au = useGet(shown ? `/night-audit/audits/${shown}` : null, {}, []);
  return { date, setDate, shown, suggested: cfg.data?.suggestedDate, cfg, audit: au.data && !au.error ? au.data : null, reloadAudit: au.reload, ready: !!shown && !cfg.loading };
}
