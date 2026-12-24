import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Plus } from 'lucide-react';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Tabs, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { fmtHotelDate, todayISO } from '../../utils/format';

export function ScheduleForm({ open, onClose, onSaved, initial, equipmentId }) {
  const edit = !!initial?._id; const eq = useGet(open && !edit ? '/maintenance/equipment' : null, null, [open]); const techs = useGet(open ? '/maintenance/technicians' : null, null, [open]); const meta = useGet(open ? '/maintenance/meta' : null, null, [open]);
  const [f, setF] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const cur = f || { title: initial?.title || '', equipment: equipmentId || initial?.equipment || '', description: initial?.description || '', unit: initial?.frequency?.unit || '', every: initial?.frequency?.every || '', basis: initial?.basis || 'dueDate', firstDueDate: initial?.firstDueDate?.slice(0, 10) || '', nextDueDate: initial?.nextDueDate?.slice(0, 10) || '', assignedTo: initial?.assignedTo || '', priority: initial?.priority || '', notes: initial?.notes || '' };
  const set = (k) => (e) => setF({ ...cur, [k]: e.target.value });
  const save = async () => { setErr('');
    const body = { title: cur.title, description: cur.description || undefined, notes: cur.notes || undefined, basis: cur.basis, assignedTo: cur.assignedTo || null, priority: cur.priority || null,
      frequency: cur.unit && cur.every ? { unit: cur.unit, every: Number(cur.every) } : null, firstDueDate: cur.firstDueDate || null, ...(edit ? { nextDueDate: cur.nextDueDate || null } : { equipment: cur.equipment }) };
    try { const r = edit ? await run(() => api.put(`/maintenance/schedules/${initial._id}`, body)) : await run(() => api.post('/maintenance/schedules', body)); toast.success('Schedule saved'); setF(null); onSaved(r.data.data); } catch (e) { setErr(e.message); } };
  return (<Modal open={open} onClose={() => { setF(null); onClose(); }} title={edit ? `Edit ${initial.scheduleNumber}` : 'New preventive schedule'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!cur.title || (!edit && !cur.equipment)} onClick={save}>Save</Button></>}>
    <div className="space-y-3">
      <Field label="Title" required><Input value={cur.title} maxLength={120} onChange={set('title')} placeholder="e.g. AC filter cleaning" /></Field>
      {!edit && <Field label="Equipment" required><Select value={cur.equipment} onChange={set('equipment')} disabled={!!equipmentId}><option value="">Choose registered equipment…</option>{(eq.data || []).map((x) => <option key={x._id} value={x._id}>{x.assetCode} · {x.name}</option>)}</Select></Field>}
      <Field label="Work to be done"><Textarea value={cur.description} maxLength={2000} onChange={set('description')} placeholder="Describe the servicing in your own words" /></Field>
      <div className="grid grid-cols-2 gap-3"><Field label="Repeat every"><Input type="number" min="1" max="365" value={cur.every} onChange={set('every')} /></Field>
        <Field label="Unit"><Select value={cur.unit} onChange={set('unit')}><option value="">— none —</option>{(meta.data?.frequencyUnits || ['day', 'week', 'month', 'year']).map((u) => <option key={u} value={u}>{u}(s)</option>)}</Select></Field>
        <Field label="First due date"><Input type="date" value={cur.firstDueDate} onChange={set('firstDueDate')} /></Field>
        {edit && <Field label="Next due date" hint="Changing it restarts the rhythm from that date"><Input type="date" value={cur.nextDueDate} onChange={set('nextDueDate')} /></Field>}
        <Field label="Next date counted from"><Select value={cur.basis} onChange={set('basis')}><option value="dueDate">The due date (fixed rhythm)</option><option value="completionDate">The completion date</option></Select></Field>
        <Field label="Priority"><Select value={cur.priority} onChange={set('priority')}><option value="">Default</option>{(meta.data?.priorities || []).map((p) => <option key={p}>{p}</option>)}</Select></Field></div>
      <Field label="Usual technician (optional)"><Select value={cur.assignedTo} onChange={set('assignedTo')}><option value="">Assign each time</option>{(techs.data || []).map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</Select></Field>
      <p className="text-xs text-slate-500">Without both a frequency and a due date the schedule is saved but never generates work.</p>
      {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
    </div></Modal>);
}

export default function Schedules() {
  const can = useAuth((s) => s.can); const manage = can('maintenance.schedule.manage'); const [tab, setTab] = useState('due'); const [open, setOpen] = useState(false); const [run, busy] = useAction();
  const due = useGet('/maintenance/schedules/due'); const all = useGet(tab === 'all' ? '/maintenance/schedules' : null, { active: 'all' }, [tab]);
  const gen = async (id) => { try { const r = await run(() => api.post(`/maintenance/schedules/${id}/generate`)); toast.success(r.data.replayed ? 'Work was already generated' : `Work item ${r.data.data.reference} created`); due.reload(); } catch (e) { toast.error(e.message); } };
  const genAll = async () => { try { const r = await run(() => api.post('/maintenance/schedules/generate-due')); toast.success(`${r.data.data.generated.length} work item(s) created`); due.reload(); } catch (e) { toast.error(e.message); } };
  const cols = (isOver) => [{ header: 'Schedule', render: (r) => <><Link className="font-semibold text-brand-700" to={`/maintenance/schedules/${r._id}`}>{r.scheduleNumber} · {r.title}</Link><br /><span className="text-xs text-slate-500">{r.equipmentCode} · {r.equipmentName}</span></> },
    { header: 'Due', render: (r) => <>{fmtHotelDate(r.nextDueDate)}{isOver && r.daysOverdue > 0 && <Badge tone="red" className="ml-1.5">{r.daysOverdue} day(s) overdue</Badge>}</> }, { header: 'Technician', render: (r) => r.assignedToName || '—' },
    { header: 'Work item', render: (r) => (r.generated ? <Link className="text-brand-700" to={`/maintenance/issues/${r.issue}`}>{r.issueReference}</Link> : manage && r.nextDueDate <= `${todayISO()}T23:59:59` ? <Button size="sm" variant="secondary" loading={busy} onClick={() => gen(r._id)}>Create work</Button> : <span className="text-slate-400">Not generated</span>) }];
  return (<>
    <PageHeader title="Preventive maintenance" subtitle="Service equipment on a schedule you define. Frequencies and equipment are entered by the hotel; none are assumed." actions={manage && <><Button variant="secondary" loading={busy} onClick={genAll}>Create all due work</Button><Button onClick={() => setOpen(true)}><Plus size={16} />New schedule</Button></>} />
    <Tabs value={tab} onChange={setTab} items={[{ key: 'due', label: 'Due & upcoming', count: due.data ? due.data.overdue.length + due.data.dueToday.length : undefined }, { key: 'all', label: 'All schedules' }]} />
    <div className="mt-4 space-y-4">
      {tab === 'due' && <Async state={due}>{(d) => (<>
        <Card title="Overdue" badge={<Badge tone={d.overdue.length ? 'red' : 'green'}>{d.overdue.length}</Badge>} pad={false}>{d.overdue.length ? <Table dense rows={d.overdue} columns={cols(true)} /> : <p className="p-4 text-sm text-slate-400">Nothing overdue.</p>}</Card>
        <Card title="Due today" badge={<Badge tone="amber">{d.dueToday.length}</Badge>} pad={false}>{d.dueToday.length ? <Table dense rows={d.dueToday} columns={cols(false)} /> : <p className="p-4 text-sm text-slate-400">Nothing due today.</p>}</Card>
        <Card title={`Upcoming (next ${d.upcomingDays} days)`} badge={<Badge tone="blue">{d.upcoming.length}</Badge>} pad={false}>{d.upcoming.length ? <Table dense rows={d.upcoming} columns={cols(false)} /> : <p className="p-4 text-sm text-slate-400">Nothing coming up.</p>}</Card>
        {d.incomplete.length > 0 && <Card title="Saved without a frequency or due date" badge={<Badge>{d.incomplete.length}</Badge>}><p className="mb-2 text-xs text-slate-500">These never generate work until a frequency and a due date are set.</p><ul className="text-sm">{d.incomplete.map((s) => <li key={s._id}><Link className="text-brand-700" to={`/maintenance/schedules/${s._id}`}>{s.scheduleNumber} · {s.title}</Link> <span className="text-slate-400">{s.equipmentCode}</span></li>)}</ul></Card>}
        {!d.overdue.length && !d.dueToday.length && !d.upcoming.length && !d.incomplete.length && <div className="card"><EmptyState icon={CalendarClock} title="No schedules yet" text="Register equipment, then create a schedule with your own frequency and first due date." /></div>}</>)}</Async>}
      {tab === 'all' && <div className="card"><Async state={all} empty={<EmptyState icon={CalendarClock} title="No schedules" />}>{(rows) => <Table rows={rows} columns={[{ header: 'Schedule', render: (r) => <Link className="font-semibold text-brand-700" to={`/maintenance/schedules/${r._id}`}>{r.scheduleNumber} · {r.title}</Link> }, { header: 'Equipment', render: (r) => r.equipmentCode },
        { header: 'Every', render: (r) => (r.frequency?.unit ? `${r.frequency.every} ${r.frequency.unit}(s)` : <Badge tone="amber">not set</Badge>) }, { header: 'Next due', render: (r) => (r.nextDueDate ? fmtHotelDate(r.nextDueDate) : '—') }, { header: 'Status', render: (r) => (r.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>) }]} />}</Async></div>}
    </div>
    <ScheduleForm open={open} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); due.reload(); all.reload(); }} />
  </>);
}
