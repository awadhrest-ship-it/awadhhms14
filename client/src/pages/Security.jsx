import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const when = (d) => new Date(d).toLocaleString('en-IN');

// fields: [key, label, options?] ; options are strings or [value, label]
export function Form({ title, fields, onSave }) {
  const [v, setV] = useState({});
  return (
    <form className="my-3 grid gap-3 sm:grid-cols-3" onSubmit={async (e) => { e.preventDefault(); if (await onSave(v)) setV({}); }}>
      <h3 className="font-bold sm:col-span-3">{title}</h3>
      {fields.map(([k, label, options]) => <Field key={k} label={label}>{options
        ? <Select required value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })}><option value="">Choose</option>{options.map((o) => <option key={[o].flat()[0]} value={[o].flat()[0]}>{[o].flat().at(-1)}</option>)}</Select>
        : <Input required type={/At$|Expiry$/.test(k) ? (k === 'pickupAt' ? 'datetime-local' : 'date') : 'text'} value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Field>)}
      <Button type="submit" className="self-end">Save</Button>
    </form>
  );
}

export default function Security() {
  const can = useCan();
  const record = can('security.record');
  const manage = can('security.manage');
  const [res, setRes] = useState(null);
  const [note, setNote] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/security/overview').then((r) => setRes(r.data));
  useEffect(() => { load().catch(fail); }, []);
  const post = async (url, body) => { setError(''); try { await api.post(`/security/${url}`, body); await load(); return true; } catch (e) { fail(e); return false; } };
  if (!res) return <p>{error || 'Loading…'}</p>;
  const { data: d, meta: m } = res;
  const noteInput = (id, placeholder) => <Input className="w-auto" placeholder={placeholder} value={note[id] || ''} onChange={(e) => setNote({ ...note, [id]: e.target.value })} />;
  return (
    <div className="text-sm">
      <PageHeader title="Security" subtitle={`${d.incidents.filter((i) => i.status !== 'Closed').length} open incidents · ${d.visitorsInside} visitors inside`} />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {record && <Form title="Report incident" onSave={(v) => post('incidents', v)} fields={[['category', 'Category', m.CATEGORIES], ['severity', 'Severity', m.SEVERITIES], ['location', 'Location'], ['description', 'What happened']]} />}
      {d.incidents.map((i) => <details key={i._id} className="border-b py-2"><summary>{i.reference} · {i.severity} · {i.category} · {i.location} <Badge>{i.status}</Badge></summary>
        <p>{i.description}</p><Evidence target="incident" id={i._id} canAdd={record} />{i.history.map((h) => <p key={h._id}>{when(h.at)} {h.by}: {h.action} {h.note}</p>)}
        {manage && m.FLOW[i.status] && <div className="flex flex-wrap gap-2">{noteInput(i._id, 'Action taken')}{m.FLOW[i.status].map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => post(`incidents/${i._id}/status`, { status: s, note: note[i._id] })}>{s}</Button>)}</div>}
      </details>)}

      {record && <Form title="Occurrence book" onSave={(v) => post('logs', v)} fields={[['shift', 'Shift'], ['location', 'Location'], ['observation', 'Observation'], ['action', 'Action taken']]} />}
      {d.logs.map((l) => <p key={l._id}>{when(l.createdAt)} · {l.shift} · {l.location}: {l.observation} ({l.action}) by {l.history[0]?.by}</p>)}

      {manage && <Form title="New patrol route" onSave={(v) => post('patrols', { ...v, checkpoints: v.checkpoints.split(',').map((x) => x.trim()).filter(Boolean) })} fields={[['name', 'Route name'], ['checkpoints', 'Checkpoints (comma separated)'], ['everyMinutes', 'Every (minutes)']]} />}
      {d.patrols.map((r) => <div key={r._id} className="py-2"><b>{r.name}</b> every {r.everyMinutes} min{r.overdue.length > 0 && <span className="text-red-600"> · overdue: {r.overdue.join(', ')}</span>}
        <div className="flex flex-wrap gap-2">{record && r.checkpoints.map((c) => <Button key={c.name} size="sm" variant="secondary" onClick={() => post(`patrols/${r._id}/check`, { checkpoint: c.name })}>Checked {c.name}</Button>)}</div></div>)}

      {manage && <Form title="Add key or access card" onSave={(v) => post('keys', v)} fields={[['code', 'Key code'], ['area', 'Area / room']]} />}
      {d.keys.map((k) => <div key={k._id} className="flex flex-wrap items-center gap-2 py-1">{k.code} · {k.area} <Badge>{k.status}</Badge> {k.issuedTo}
        {record && k.status === 'Available' && <>{noteInput(k._id, 'Issue to')}<Button size="sm" onClick={() => post(`keys/${k._id}/move`, { action: 'issue', issuedTo: note[k._id] })}>Issue</Button></>}
        {record && k.status === 'Issued' && <><Button size="sm" onClick={() => post(`keys/${k._id}/move`, { action: 'return' })}>Return</Button><Button size="sm" variant="secondary" onClick={() => post(`keys/${k._id}/move`, { action: 'lost' })}>Report lost</Button></>}
      </div>)}

      {record && <Form title="Shift handover" onSave={(v) => post('handovers', v)} fields={[['incoming', 'Handing over to', d.staff.map((s) => [s._id, s.name])], ['notes', 'Notes']]} />}
      {d.handovers.map((h) => <div key={h._id} className="py-1">{when(h.createdAt)} · {h.outgoing?.name} to {h.incoming?.name}: {h.notes}. Open: {h.snapshot.openIncidents.join(', ') || 'none'}. Keys out: {h.snapshot.keysOut.join(', ') || 'none'}. Visitors inside: {h.snapshot.visitorsInside.length}.
        {h.acknowledgedAt ? ' Acknowledged.' : record && <Button size="sm" onClick={() => post(`handovers/${h._id}/acknowledge`)}>Acknowledge</Button>}</div>)}
    </div>
  );
}
