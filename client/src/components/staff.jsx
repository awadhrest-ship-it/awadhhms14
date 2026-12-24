/** Shared building blocks for Phase 11 (Employee & Staff Management). */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../services/api';
import { Button, Field, Select, Input, cx } from './ui';
import { useGet, useDebounced } from '../hooks/useApi';

/** Departments / settings / shift types from the server (so the pickers never drift from the API). */
export function useStaffMeta() { return useGet('/staff/meta'); }

export { mins, hm, istIso, ymdOf, monthOf, shiftMonth, monthLabel, dayLabel, dateOnly, intervalsText } from '../utils/staff';
import { monthLabel as _monthLabel, shiftMonth as _shiftMonth } from '../utils/staff';

/** Page switcher for lists that return { total, page, pages }. */
export function Pager({ raw, page, onPage }) {
  if (!raw || raw.pages <= 1) return raw ? <p className="px-4 py-2 text-xs text-slate-500">{raw.total} record{raw.total === 1 ? '' : 's'}</p> : null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 text-xs text-slate-600">
      <span>{raw.total} records · page {raw.page} of {raw.pages}</span>
      <span className="flex gap-1">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></Button>
        <Button size="sm" variant="secondary" disabled={page >= raw.pages} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={14} /></Button>
      </span>
    </div>
  );
}

export function MonthNav({ value, onChange }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1 py-0.5">
      <button className="rounded p-1.5 hover:bg-slate-100" onClick={() => onChange(_shiftMonth(value, -1))} aria-label="Previous month"><ChevronLeft size={16} /></button>
      <span className="min-w-[8.5rem] text-center text-sm font-semibold text-slate-800">{_monthLabel(value)}</span>
      <button className="rounded p-1.5 hover:bg-slate-100" onClick={() => onChange(_shiftMonth(value, 1))} aria-label="Next month"><ChevronRight size={16} /></button>
    </div>
  );
}

export function DeptSelect({ value, onChange, all = 'All departments', departments, className, ...p }) {
  const meta = useStaffMeta(); const list = departments || meta.data?.departments || [];
  return <Select value={value || ''} onChange={(e) => onChange(e.target.value)} className={className} aria-label="Department" {...p}>{all !== null && <option value="">{all}</option>}{list.map((d) => <option key={d} value={d}>{d}</option>)}</Select>;
}

/** Picks an employee (search-as-you-type over the employee directory). `value` is an employee id. */
export function EmployeePicker({ value, onChange, department, status = 'Active', placeholder = 'Choose employee', className, label, required, error }) {
  const [q, setQ] = useState(''); const dq = useDebounced(q, 250);
  const list = useGet('/staff/employees', { q: dq || undefined, department: department || undefined, status: status || undefined, limit: 50 }, [department, status]);
  const rows = list.data || []; const selected = rows.find((e) => e._id === value);
  const body = (
    <div className={cx('space-y-1.5', className)}>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, code or phone…" aria-label="Search employees" />
      <Select value={value || ''} onChange={(e) => onChange(e.target.value, rows.find((r) => r._id === e.target.value))} error={error} aria-label={label || 'Employee'}>
        <option value="">{placeholder}</option>
        {value && !selected && <option value={value}>(selected)</option>}
        {rows.map((e) => <option key={e._id} value={e._id}>{e.fullName} · {e.employeeCode} · {e.department}</option>)}
      </Select>
    </div>
  );
  return label ? <Field label={label} required={required} error={error}>{body}</Field> : body;
}

/** Read a text file the user picked (CSV / JSON) without uploading it anywhere. */
export function readFileText(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Could not read the file')); r.readAsText(file); }); }

/** Upload a document / image (raw body) to a Phase 11 endpoint. */
export async function uploadRaw(url, file, params) {
  const r = await api.post(url, file, { params, headers: { 'Content-Type': file.type || 'application/octet-stream' }, timeout: 60000 });
  return r.data.data ?? r.data;
}
/** Authenticated download / preview of a stored file (the API needs the JWT, so a plain link will not work). */
export async function openFile(id, name) {
  const r = await api.get(`/files/${id}`, { responseType: 'blob' }); const url = URL.createObjectURL(r.data);
  const a = document.createElement('a'); a.href = url; if (!/^(image|application\/pdf)/.test(r.data.type)) a.download = name || 'file'; else a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function useQueryState(init) { const [s, set] = useState(init); return [s, (patch) => set((x) => ({ ...x, ...patch, ...(patch.page === undefined ? { page: 1 } : {}) }))]; }
export function useDebouncedEffect(fn, deps, ms = 300) { useEffect(() => { const t = setTimeout(fn, ms); return () => clearTimeout(t); /* eslint-disable-next-line */ }, deps); }

export const BackLink = ({ to, label = 'Back' }) => <Link to={to} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"><ArrowLeft size={13} />{label}</Link>;
/** Shows a server conflict (HTTP 409 with details) as a short readable list under a form. */
export function ConflictList({ error }) {
  if (!error) return null; const d = Array.isArray(error.details) ? error.details : [];
  const line = (x) => (typeof x === 'string' ? x : x.message || (x.employee ? `${x.employee}: ${(x.clashes || []).map((c) => `${c.shift} ${c.date} clashes with ${c.conflictsWith}`).join('; ')}` : x.date ? `${x.date}: ${x.shift || ''}${x.conflictsWith ? ` clashes with ${x.conflictsWith}` : ''}` : JSON.stringify(x)));
  return <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"><p className="font-semibold">{error.message}</p>{d.length > 0 && d[0]?.field === undefined && <ul className="mt-1 list-disc pl-5 text-xs">{d.slice(0, 8).map((x, i) => <li key={i}>{line(x)}</li>)}</ul>}</div>;
}

/** Table rows keyed by the employee's id (Table uses r[rowKey] as the React key, so an object value would collide). */
export const withId = (rows) => (rows || []).map((r) => ({ ...r, _id: r._id || r.employee?._id }));
