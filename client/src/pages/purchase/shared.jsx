import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, FileText, Paperclip, Search } from 'lucide-react';
import api from '../../services/api';
import { useAction, useDebounced, useGet } from '../../hooks/useApi';
import { Badge, Button, Input } from '../../components/ui';
import { AuthImage } from '../../components/media';
import { toast } from '../../store/toast';
import { fmtDateTime, fmtHotelDate, todayISO } from '../../utils/format';
import { newKey, idem, rs, Mono, useIdemKey } from '../restaurant/shared';

export { newKey, idem, rs, Mono, useIdemKey, todayISO, fmtHotelDate };
export const today = todayISO;
export const monthStart = () => `${todayISO().slice(0, 8)}01`;
export const num = (n, d = 3) => (n == null || Number.isNaN(Number(n)) ? '-' : String(Math.round(Number(n) * 10 ** d) / 10 ** d));

export const PurchaseTabs = [
  { to: '/purchase', label: 'Overview', perm: 'purchase.view', exact: true }, { to: '/purchase/requests', label: 'Requests', perm: 'purchase.view' }, { to: '/purchase/budgets', label: 'Budgets', perm: 'purchase.view' },
  { to: '/purchase/vendors', label: 'Vendors', perm: 'purchase.viewAll' }, { to: '/purchase/quotations', label: 'Quotations', perm: 'purchase.viewAll' }, { to: '/purchase/orders', label: 'Purchase orders', perm: 'purchase.viewAll' },
  { to: '/purchase/receipts', label: 'Goods received', perm: 'purchase.viewAll' }, { to: '/purchase/rejected', label: 'Rejected goods', perm: 'purchase.viewAll' }, { to: '/purchase/returns', label: 'Returns', perm: 'purchase.viewAll' },
  { to: '/purchase/invoices', label: 'Invoices', perm: 'purchase.viewAll' }, { to: '/purchase/payments', label: 'Payments', perm: 'purchase.viewAll' }, { to: '/purchase/reports', label: 'Reports', perm: 'purchase.reports' }, { to: '/purchase/settings', label: 'Settings', perm: 'purchase.view' },
];
export function SubNav({ can }) {
  const { pathname } = useLocation(); const ok = (p) => [].concat(p).some((x) => can(x));
  return (
    <nav className="scroll-thin -mx-1 mb-5 flex gap-1 overflow-x-auto px-1" aria-label="Purchase sections">
      {PurchaseTabs.filter((t) => ok(t.perm)).map((t) => { const active = t.exact ? pathname === t.to : pathname.startsWith(t.to);
        return <Link key={t.to} to={t.to} className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${active ? 'bg-brand-700 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50'}`}>{t.label}</Link>; })}
    </nav>
  );
}
export function Notice({ tone: t = 'amber', title, children }) {
  const c = { amber: 'bg-amber-50 text-amber-900 ring-amber-200', red: 'bg-red-50 text-red-800 ring-red-200', blue: 'bg-blue-50 text-blue-900 ring-blue-200', green: 'bg-emerald-50 text-emerald-900 ring-emerald-200' }[t];
  return <div className={`mb-4 flex gap-2.5 rounded-xl p-3 text-sm ring-1 ${c}`} role="note"><AlertTriangle size={17} className="mt-0.5 shrink-0" /><div className="min-w-0"><p className="font-semibold">{title}</p>{children && <div className="mt-0.5 text-[13px]">{children}</div>}</div></div>;
}
export function Filters({ from, to, setFrom, setTo, children }) {
  return <div className="mb-3 flex flex-wrap items-end gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-200">
    {setFrom && <><label className="text-xs font-semibold text-slate-600">From<Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="text-xs font-semibold text-slate-600">To<Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label></>}{children}</div>;
}
export const Search_ = ({ value, onChange, placeholder = 'Search…' }) => <label className="relative text-xs font-semibold text-slate-600">Search<Search size={14} className="pointer-events-none absolute bottom-2.5 left-2.5 text-slate-400" /><Input className="!pl-8" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /></label>;
export const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null));
export function useSearch(initial = {}) { const [f, setF] = useState(initial); const d = useDebounced(f.search || '', 350); return [f, (k, v) => setF((x) => ({ ...x, [k]: v })), clean({ ...f, search: d })]; }

export const PR_TONE = { Draft: 'slate', 'Pending Approval': 'amber', Approved: 'green', Rejected: 'red', 'Partially Ordered': 'blue', Converted: 'teal', Cancelled: 'slate' };
export const PO_TONE = { Draft: 'slate', Issued: 'blue', 'Partially Received': 'amber', 'Fully Received': 'green', Closed: 'teal', Cancelled: 'slate' };
export const GRN_TONE = { Posting: 'amber', Posted: 'green', 'Stock-in Failed': 'red', 'Stock-out Failed': 'red', Voided: 'slate' };
export const QT_TONE = { Received: 'blue', Selected: 'green', 'Not Selected': 'slate', Withdrawn: 'slate' };
export const INV_TONE = { Draft: 'slate', Recorded: 'blue', 'Pending Verification': 'amber', Approved: 'green', Disputed: 'red', Cancelled: 'slate' };
export const PAYST_TONE = { Unpaid: 'red', 'Part-paid': 'amber', Paid: 'green' };
export const Tone = ({ map, v }) => <Badge tone={map[v] || 'slate'}>{v}</Badge>;
export const InvBadge = ({ i }) => <span className="inline-flex flex-wrap gap-1"><Badge tone={INV_TONE[i.status]}>{i.status}</Badge>{i.status !== 'Cancelled' && i.status !== 'Draft' && <Badge tone={PAYST_TONE[i.paymentStatus]}>{i.paymentStatus}</Badge>}{i.overdue && <Badge tone="red">Overdue</Badge>}</span>;

export function useDepartments() { return useGet('/purchase/departments'); }

/** Catalogue search for any user who can raise a request (department managers have no inventory.view). Picks one inventory item. */
export function ItemPicker({ value, onPick, placeholder = 'Search item or code…' }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const d = useDebounced(q, 250); const r = useGet(open ? '/purchase/items' : null, { search: d });
  if (value && !open) return <button type="button" onClick={() => setOpen(true)} className="w-full truncate rounded-lg bg-slate-50 px-3 py-2 text-left text-sm font-semibold ring-1 ring-slate-200" title="Change item">{value.name}<span className="ml-1 text-xs font-normal text-slate-500">{value.sku}</span></button>;
  return <div className="relative"><Input autoFocus={!!value} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder={placeholder} />
    {open && <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl bg-white p-1 shadow-lg ring-1 ring-slate-200">
      {r.loading && <p className="p-2 text-xs text-slate-500">Searching…</p>}{!r.loading && !(r.data || []).length && <p className="p-2 text-xs text-slate-500">No matching item. Use "Not in catalogue" for something new.</p>}
      {(r.data || []).map((i) => <button type="button" key={i._id} onClick={() => { onPick(i); setOpen(false); setQ(''); }} className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-slate-50"><span className="truncate font-semibold">{i.name}</span><span className="shrink-0 text-xs text-slate-500">{i.sku} · {i.baseUnit}</span></button>)}
    </div>}</div>;
}

/** Supporting documents (PDF / images) attached to a purchase record. Append-only. */
export function Docs({ type, id, canUpload }) {
  const g = useGet(`/purchase/files/${type}/${id}`); const ref = useRef(null); const [run, busy] = useAction();
  const onFile = async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { await run(() => api.post(`/purchase/files/${type}/${id}`, f, { headers: { 'Content-Type': f.type }, params: { name: f.name } })); toast.success('Document added'); g.reload(); } catch (er) { toast.error(er.message); } };
  const open = async (a) => { try { const r = await api.get(`/files/${a._id}`, { responseType: 'blob' }); window.open(URL.createObjectURL(r.data), '_blank', 'noopener'); } catch { toast.error('Could not open the document'); } };
  return <div><div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-slate-700">Documents</p>{canUpload && <><input ref={ref} type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={onFile} /><Button size="sm" variant="secondary" loading={busy} onClick={() => ref.current?.click()}><Paperclip size={14} />Attach</Button></>}</div>
    {!(g.data || []).length ? <p className="text-xs text-slate-500">No documents attached.</p> : <ul className="space-y-1">{g.data.map((a) => <li key={a._id}><button type="button" onClick={() => open(a)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50"><FileText size={15} className="text-slate-400" /><span className="truncate font-medium">{a.originalName || a.mimeType}</span><span className="ml-auto shrink-0 text-xs text-slate-500">{fmtDateTime(a.createdAt)}</span></button></li>)}</ul>}</div>;
}
export { AuthImage };
export const dateCell = (d) => (d ? fmtHotelDate(d) : '—');
