import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const FIELDS = [['name', 'Visitor name'], ['phone', 'Mobile number'], ['purpose', 'Purpose'], ['expectedExit', 'Expected exit', 'datetime-local'], ['organisation', 'Organisation', 'text', true], ['vehicle', 'Vehicle number', 'text', true], ['gate', 'Entry gate', 'text', true], ['companions', 'Accompanying persons', 'number', true], ['idType', 'ID type', 'text', true], ['idLast4', 'Last 4 of ID', 'text', true]];
const VIEWS = [['', 'All'], ['inside', 'Inside now'], ['expected', 'Expected'], ['overdue', 'Overdue']];

export default function Visitors() {
  const can = useCan();
  const [meta, setMeta] = useState(null);
  const [rows, setRows] = useState([]);
  const [mine, setMine] = useState([]);
  const [form, setForm] = useState({});
  const [view, setView] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = async () => {
    setMine((await api.get('/visitors/mine')).data.data);
    if (!can('visitor.view')) return;
    setMeta((await api.get('/visitors/meta')).data.data);
    setRows((await api.get('/visitors', { params: { view: view || undefined, date: date || undefined } })).data.data);
  };
  useEffect(() => { load().catch(fail); }, [view, date]);
  const run = async (fn) => { setError(''); try { await fn(); await load(); } catch (e) { fail(e); } };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const decide = (id, approve) => run(() => api.post(`/visitors/${id}/decision`, { approve, reason: approve ? undefined : 'Declined by host or supervisor' }));
  const buttons = (v) => (
    <span className="flex flex-wrap gap-2"><Badge>{v.status}</Badge>
      {v.status === 'Awaiting Approval' && <><Button size="sm" onClick={() => decide(v._id, true)}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(v._id, false)}>Reject</Button></>}
      {can('visitor.manage') && v.status === 'Approved' && <Button size="sm" onClick={() => run(() => api.post(`/visitors/${v._id}/check-in`))}>Check in</Button>}
      {can('visitor.manage') && v.status === 'Inside' && <Button size="sm" onClick={() => run(() => api.post(`/visitors/${v._id}/check-out`, { passReturned: window.confirm('Was the visitor pass returned?') }))}>Check out</Button>}
    </span>
  );
  const list = (items) => (
    <ul className="mb-6 divide-y">{items.map((v) => (
      <li key={v._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <span>{v.passNumber}{v.status === 'Exited' && v.passReturned === false ? ' (pass NOT returned)' : ''} · {v.name} · {v.category}{v.host?.name ? ` · meeting ${v.host.name}` : ''}{v.inside && new Date(v.expectedExit) < new Date() ? ' · overdue' : ''}</span>{buttons(v)}{can('visitor.manage') && <Evidence target="visitor" id={v._id} canAdd />}
      </li>
    ))}</ul>
  );
  return (
    <div>
      <PageHeader title="Visitors" subtitle="Gate register" />
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {mine.length > 0 && <><h2 className="font-bold">Waiting for your approval</h2>{list(mine)}</>}
      {can('visitor.manage') && meta && (
        <form className="mb-6 grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/visitors', { ...form, expectedExit: new Date(form.expectedExit).toISOString() }); setForm({}); }); }}>
          <Field label="Category"><Select required value={form.category || ''} onChange={set('category')}><option value="">Choose</option>{meta.categories.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Person to meet"><Select required value={form.host || ''} onChange={set('host')}><option value="">Choose</option>{meta.hosts.map((h) => <option key={h._id} value={h._id}>{h.name} ({h.department})</option>)}</Select></Field>
          {FIELDS.map(([k, label, type = 'text', optional]) => <Field key={k} label={label}><Input type={type} required={!optional} value={form[k] || ''} onChange={set(k)} /></Field>)}
          <Button type="submit" className="self-end">Register visitor</Button>
        </form>
      )}
      {can('visitor.configure') && meta && (
        <fieldset className="mb-6 flex flex-wrap gap-3 text-sm"><legend className="font-bold">Categories that need approval</legend>
          {meta.categories.map((c) => <label key={c} className="flex gap-1"><input type="checkbox" checked={meta.approvalCategories.includes(c)} onChange={(e) => run(() => api.put('/visitors/settings', { approvalCategories: e.target.checked ? [...meta.approvalCategories, c] : meta.approvalCategories.filter((x) => x !== c) }))} />{c}</label>)}
        </fieldset>
      )}
      {can('visitor.view') && <>
        <div className="flex flex-wrap gap-2">{VIEWS.map(([k, label]) => <Button key={k} size="sm" variant={view === k ? 'primary' : 'secondary'} onClick={() => setView(k)}>{label}</Button>)}
          <Input type="date" aria-label="Register date" className="w-auto" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        {rows.length ? list(rows) : <p className="py-3 text-slate-500">No visitors to show.</p>}
      </>}
    </div>
  );
}
