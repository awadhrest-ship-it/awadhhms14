import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import Evidence from '../components/Evidence';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const ORDER = [['setup', 'Venue setup'], ['seating', 'Seating'], ['guests', 'Guest count'], ['menu', 'Food / menu'], ['beverages', 'Beverages'], ['decoration', 'Decoration'], ['audioVisual', 'Audio / visual'], ['instructions', 'Special instructions']];
const when = (d) => new Date(d).toLocaleString('en-IN');

export default function BanquetEventOrder() {
  const { id } = useParams();
  const can = useCan();
  const manage = can('banquet.manage');
  const assign = manage && can('staff.task.assign');
  const [b, setB] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [people, setPeople] = useState([]);
  const [order, setOrder] = useState({});
  const [task, setTask] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const base = `/banquet/bookings/${id}`;
  const load = async () => {
    const data = (await api.get(`${base}/event-order`)).data.data;
    setB(data); setOrder(data.eventOrders.at(-1) || { guests: data.guests });
    if (can('banquet.view')) {
      setTasks((await api.get(`${base}/tasks`)).data.data);
      setDepartments((await api.get('/banquet/departments')).data.data);
    }
  };
  useEffect(() => { load().catch(fail); }, [id]);
  const run = async (fn) => { setError(''); try { await fn(); await load(); } catch (e) { fail(e); } };
  const chooseDepartment = async (department) => {
    setTask({ ...task, department, assigneeId: '' }); setPeople([]);
    if (department) try { setPeople((await api.get('/banquet/task-assignees', { params: { department } })).data.data.assignees); } catch (e) { fail(e); }
  };
  if (!b) return <p>{error || 'Loading…'}</p>;
  const latest = b.eventOrders.at(-1);
  return (
    <div>
      <PageHeader title={`Event order ${b.reference}`} subtitle={`${b.eventType} · ${b.venue?.name} · ${when(b.start)} to ${when(b.end)}`} />
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {latest ? <section className="mb-4 text-sm"><p><b>Version {latest.version}</b> by {latest.by}, {when(latest.at)} {latest.approval && latest.approval !== 'Approved' && <Badge>{latest.approval}</Badge>}</p>
        {ORDER.map(([k, label]) => latest[k] && <p key={k} className="whitespace-pre-wrap"><b>{label}:</b> {latest[k]}</p>)}
        <Button size="sm" variant="secondary" className="print:hidden" onClick={() => window.print()}>Print / save as PDF</Button></section> : <p className="mb-4 text-slate-500">No event order yet.</p>}
      {b.eventOrders.slice(0, -1).map((v) => <details key={v.version} className="text-sm print:hidden"><summary>Earlier version {v.version} ({when(v.at)})</summary>{ORDER.map(([k, label]) => v[k] && <p key={k}>{label}: {v[k]}</p>)}</details>)}
      <div className="print:hidden">
        {can('banquet.view') && <Evidence target="banquet" id={id} canAdd={manage} />}
        {manage && b.status === 'Confirmed' && <form className="my-3 flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.target); run(() => api.post(`${base}/reschedule`, { start: new Date(f.get('start')).toISOString(), end: new Date(f.get('end')).toISOString(), reason: f.get('reason') })); }}>
          <b>Reschedule:</b><Input className="w-auto" type="datetime-local" name="start" aria-label="New start" required /><Input className="w-auto" type="datetime-local" name="end" aria-label="New end" required /><Input className="w-auto" name="reason" placeholder="Reason" required /><Button size="sm" type="submit">Move</Button>
        </form>}
        {manage && b.status === 'Confirmed' && <form className="my-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => api.post(`${base}/event-order`, order)); }}>
          {ORDER.map(([k, label]) => <Field key={k} label={label}><Input type={k === 'guests' ? 'number' : 'text'} required={k === 'setup' || k === 'guests'} value={order[k] || ''} onChange={(e) => setOrder({ ...order, [k]: e.target.value })} /></Field>)}
          <Button type="submit" className="self-end">Save new version</Button>
        </form>}
        {can('banquet.view') && <><h2 className="mt-4 font-bold">Department tasks</h2>
          {tasks.length ? tasks.map((t) => <p key={t._id} className="py-1 text-sm">{t.taskNumber} · {t.department} · {t.title} · {t.assignee?.fullName} <Badge>{t.status}</Badge></p>) : <p className="text-sm text-slate-500">No tasks yet.</p>}</>}
        {assign && b.status === 'Confirmed' && <form className="mt-3 grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post(`${base}/tasks`, { ...task, dueAt: task.dueAt ? new Date(task.dueAt).toISOString() : undefined }); setTask({}); }); }}>
          <Field label="Department"><Select required value={task.department || ''} onChange={(e) => chooseDepartment(e.target.value)}><option value="">Choose</option>{departments.map((d) => <option key={d}>{d}</option>)}</Select></Field>
          <Field label="Employee"><Select required value={task.assigneeId || ''} onChange={(e) => setTask({ ...task, assigneeId: e.target.value })}><option value="">Choose</option>{people.map((p) => <option key={p._id} value={p._id}>{p.fullName}</option>)}</Select></Field>
          <Field label="Task"><Input required value={task.title || ''} onChange={(e) => setTask({ ...task, title: e.target.value })} /></Field>
          <Field label="Deadline"><Input type="datetime-local" value={task.dueAt || ''} onChange={(e) => setTask({ ...task, dueAt: e.target.value })} /></Field>
          <Button type="submit" className="self-end">Assign task</Button>
        </form>}
      </div>
    </div>
  );
}
