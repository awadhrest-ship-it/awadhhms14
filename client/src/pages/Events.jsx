import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import EditInline from '../components/EditInline';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Input, Select, PageHeader, Badge } from '../components/ui';
import { Form } from './Security';

const when = (d) => new Date(d).toLocaleString('en-IN');
const rupees = (p) => `₹${((p || 0) / 100).toLocaleString('en-IN')}`;
const DEPARTMENTS = ['Front Office', 'Housekeeping', 'Restaurant', 'Kitchen', 'Maintenance', 'Stores', 'Purchase', 'Security', 'Accounts', 'Sales'];

export default function Events() {
  const can = useCan();
  const manage = can('event.manage');
  const [res, setRes] = useState(null);
  const [v, setV] = useState({});
  const [people, setPeople] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/events/overview').then((r) => setRes(r.data));
  useEffect(() => { load().catch(fail); }, []);
  const post = async (url, body, verb = 'post') => { setError(''); try { await api[verb](`/events${url}`, body); await load(); return true; } catch (e) { fail(e); return false; } };
  if (!res) return <p>{error || 'Loading…'}</p>;
  const { data: d, meta: m } = res;
  const input = (k, placeholder, type = 'text') => <Input className="w-auto" type={type} placeholder={placeholder} aria-label={placeholder} value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />;
  const calendar = [...d.events.filter((e) => e.status !== 'Cancelled' && new Date(e.end) >= new Date()).map((e) => ({ at: e.start, label: `${e.reference} ${e.name} · ${e.location}` })),
    ...d.bookings.filter((b) => !d.events.some((e) => e.booking === b._id)).map((b) => ({ at: b.start, label: `${b.reference} banquet: ${b.eventType} for ${b.customerName}` }))].sort((a, b) => new Date(a.at) - new Date(b.at));
  return (
    <div className="text-sm">
      <PageHeader title="Events" subtitle="Planning and execution" />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <h3 className="font-bold">Upcoming</h3>
      {calendar.length ? calendar.map((c) => <p key={c.label}>{when(c.at)} · {c.label}</p>) : <p className="text-slate-500">Nothing scheduled.</p>}
      {manage && <Form title="New event" onSave={(f) => post('', { ...f, booking: f.booking === 'none' ? undefined : f.booking, start: new Date(f.startAt).toISOString(), end: new Date(f.endAt).toISOString() })}
        fields={[['name', 'Event name'], ['category', 'Category', m.CATEGORIES], ['organiser', 'Organiser'], ['location', 'Location'], ['startAt', 'Starts'], ['endAt', 'Ends'], ['attendance', 'Attendance'], ['budget', 'Budget (₹)'], ['booking', 'Banquet booking', [['none', 'None'], ...d.bookings.map((b) => [b._id, `${b.reference} ${b.customerName}`])]]]} />}
      {d.events.map((e) => { const open = manage && !['Completed', 'Cancelled'].includes(e.status); const spent = e.vendors.reduce((s, x) => s + (x.finalPaise || 0), 0); const k = (n) => e._id + n;
        return <details key={e._id} className="border-b py-3"><summary>{e.reference} · {e.name} · {when(e.start)} <Badge>{e.status}</Badge></summary>
          <p>{e.category} · {e.organiser} · {e.location} · {e.attendance} people · Budget {rupees(e.budgetPaise)}, vendor cost so far {rupees(spent)}</p>
          {open && <EditInline initial={{ ...e, budget: e.budgetPaise / 100 }} fields={[['name', 'Name'], ['organiser', 'Organiser'], ['attendance', 'Attendance', 'number'], ['budget', 'Budget (₹)', 'number']]} onSave={(vals) => post(`/${e._id}`, vals, 'patch')} />}
          <Evidence target="event" id={e._id} canAdd={manage} />
          {e.checklist.map((c) => <p key={c._id}>{c.done ? '✓' : '○'} {c.item}, due {when(c.due)} {open && !c.done && <Button size="sm" variant="secondary" onClick={() => post(`/${e._id}/checklist/${c._id}`)}>Done</Button>}</p>)}
          {e.vendors.map((x) => <p key={x._id}>{x.name}: {x.service}, quoted {rupees(x.quotedPaise)}{x.finalPaise != null ? `, final ${rupees(x.finalPaise)} ${x.paymentReference || ''}` : open && <> {input(x._id, 'Final cost (₹)', 'number')}<Button size="sm" onClick={() => post(`/${e._id}/vendors/${x._id}`, { finalCost: v[x._id] })}>Save cost</Button></>}</p>)}
          {d.tasks.filter((t) => t.link.id === e._id).map((t) => <p key={t._id}>Task: {t.department} · {t.title} ({t.status})</p>)}
          {open && <div className="space-y-2 py-2">
            <div className="flex flex-wrap gap-2">{input(k('item'), 'Milestone or checklist item')}{input(k('due'), 'Due date', 'date')}<Button size="sm" onClick={() => post(`/${e._id}/checklist`, { item: v[k('item')], due: v[k('due')] })}>Add</Button></div>
            <div className="flex flex-wrap gap-2"><Select className="w-auto" aria-label="Vendor" value={v[k('vendor')] || ''} onChange={(x) => setV({ ...v, [k('vendor')]: x.target.value })}><option value="">Outside vendor</option>{d.vendors.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</Select>{input(k('vname'), 'Outside vendor name')}{input(k('service'), 'Service')}{input(k('quoted'), 'Quoted (₹)', 'number')}
              <Button size="sm" onClick={() => post(`/${e._id}/vendors`, { vendor: v[k('vendor')] || undefined, name: v[k('vname')], service: v[k('service')], quoted: v[k('quoted')] })}>Add vendor</Button></div>
            {can('staff.task.assign') && <div className="flex flex-wrap gap-2">
              <Select className="w-auto" aria-label="Department" value={v[k('dep')] || ''} onChange={async (x) => { const department = x.target.value; setV({ ...v, [k('dep')]: department }); try { const r = await api.get('/events/assignees', { params: { department } }); setPeople({ ...people, [e._id]: r.data.data.assignees }); } catch (err) { fail(err); } }}><option value="">Department</option>{DEPARTMENTS.map((x) => <option key={x}>{x}</option>)}</Select>
              <Select className="w-auto" aria-label="Employee" value={v[k('who')] || ''} onChange={(x) => setV({ ...v, [k('who')]: x.target.value })}><option value="">Employee</option>{people[e._id]?.map((p) => <option key={p._id} value={p._id}>{p.fullName}</option>)}</Select>
              {input(k('task'), 'Task')}<Button size="sm" onClick={() => post(`/${e._id}/tasks`, { department: v[k('dep')], assigneeId: v[k('who')], title: v[k('task')] })}>Assign</Button></div>}
            <div className="flex flex-wrap gap-2">{input(k('note'), 'Note or review')}{m.NEXT[e.status]?.map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => post(`/${e._id}/status`, { status: s, note: v[k('note')] })}>{s}</Button>)}</div>
          </div>}
          {e.history.map((h) => <p key={h._id} className="text-slate-500">{when(h.at)} {h.by}: {h.note}</p>)}
        </details>; })}
    </div>
  );
}
