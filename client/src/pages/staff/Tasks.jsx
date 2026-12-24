import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Pills, Select, Switch, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, Pager, istIso, ymdOf } from '../../components/staff';
import { useAuth, useCan } from '../../store/auth';
import { TASK_PRIORITY_TONE, TASK_TONE } from '../../utils/constants';
import { fmtDateTime } from '../../utils/format';

export const DueCell = ({ t }) => (t.dueAt ? <span className={t.overdue ? 'font-semibold text-red-600' : ''}>{fmtDateTime(t.dueAt)}{t.overdue && ' · overdue'}</span> : <span className="text-slate-400">No due date</span>);
export const TaskBadges = ({ t }) => <span className="inline-flex flex-wrap gap-1"><Badge tone={TASK_TONE[t.status]}>{t.status}</Badge><Badge tone={TASK_PRIORITY_TONE[t.priority]}>{t.priority}</Badge>{t.overdue && <Badge tone="red">Overdue</Badge>}</span>;

function NewTask({ open, onClose, onDone }) {
  const me = useAuth((s) => s.user); const nav = useNavigate(); const meta = useGet('/staff/meta'); const [run, busy] = useAction(); const [err, setErr] = useState(null);
  const [dept, setDept] = useState(me.department); const ass = useGet('/staff/tasks/assignees', { department: dept }, [dept]); const [key] = useState(() => `task-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const s = meta.data?.settings?.task; const [f, setF] = useState({ title: '', description: '', instructions: '', assigneeId: '', priority: 'Normal', date: ymdOf(), time: '', checklist: [], proofRequired: null, requiresReview: null });
  const allowed = ass.data?.departments || meta.data?.departments || [me.department];
  const save = async () => {
    setErr(null); const body = { title: f.title, description: f.description || undefined, instructions: f.instructions || undefined, department: dept, assigneeId: f.assigneeId, priority: f.priority, dueAt: f.time ? istIso(f.date, f.time) : undefined, checklist: f.checklist.filter((c) => c.trim()), proofRequired: f.proofRequired ?? undefined, requiresReview: f.requiresReview ?? undefined, clientKey: key };
    try { const r = await run(() => api.post('/staff/tasks', body)); toast.success('Task assigned'); onDone(); onClose(); nav(`/staff/tasks/${(r.data.data || r.data)._id}`); } catch (e) { setErr(e); }
  };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="New task" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={f.title.trim().length < 3 || !f.assigneeId}>Assign task</Button></>}>
      <div className="space-y-3"><Field label="Title" required><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Department" required hint="You can only assign within the departments your role allows."><DeptSelect all={null} departments={allowed} value={dept} onChange={(v) => { setDept(v); setF({ ...f, assigneeId: '' }); }} /></Field>
          <Field label="Assign to" required hint="Only people with a login can receive tasks."><Select value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}><option value="">{ass.loading ? 'Loading…' : 'Choose employee…'}</option>{(ass.data?.assignees || []).map((a) => <option key={a._id} value={a._id}>{a.fullName}{a.designation ? ` · ${a.designation}` : ''}</option>)}</Select></Field></div>
        {ass.error && <p className="text-sm text-red-600">{ass.error.message}</p>}{ass.data && !ass.data.assignees.length && <p className="text-sm text-amber-700">No one in {dept} can receive tasks yet: they need an employee record with an active login whose role includes “Work on tasks assigned to you”.</p>}
        <Field label="Description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field><Field label="Instructions"><Textarea value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3"><Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['Low', 'Normal', 'High', 'Urgent'].map((p) => <option key={p}>{p}</option>)}</Select></Field><Field label="Due date"><Input type="date" min={ymdOf()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field><Field label="Due time" hint="Blank = no due time"><Input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field></div>
        <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">Checklist (optional)</p>{f.checklist.map((c, i) => <div key={i} className="flex gap-2"><Input value={c} placeholder={`Step ${i + 1}`} onChange={(e) => setF({ ...f, checklist: f.checklist.map((x, j) => (j === i ? e.target.value : x)) })} /><Button size="sm" variant="ghost" aria-label="Remove step" onClick={() => setF({ ...f, checklist: f.checklist.filter((_, j) => j !== i) })}><Trash2 size={14} /></Button></div>)}<Button size="sm" variant="secondary" onClick={() => setF({ ...f, checklist: [...f.checklist, ''] })}><Plus size={13} /> Add step</Button></div>
        <div className="grid gap-2 sm:grid-cols-2"><Switch label={`Require completion proof (${(f.proofRequired ?? s?.requireProof) ? 'on' : 'off'})`} checked={f.proofRequired ?? !!s?.requireProof} onChange={(v) => setF({ ...f, proofRequired: v })} /><Switch label={`Manager reviews before completed (${(f.requiresReview ?? s?.reviewByDefault) ? 'on' : 'off'})`} checked={f.requiresReview ?? !!s?.reviewByDefault} onChange={(v) => setF({ ...f, requiresReview: v })} /></div><ConflictList error={err} /></div>
    </Modal>
  );
}
export function TaskList({ employeeId }) {
  const nav = useNavigate(); const can = useCan(); const [f, setF] = useState({ q: '', status: '', department: '', priority: '', overdue: false, page: 1 }); const [open, setOpen] = useState(false);
  const list = useGet('/staff/tasks', { assigneeId: employeeId || undefined, q: f.q || undefined, status: f.status || undefined, department: f.department || undefined, priority: f.priority || undefined, overdue: f.overdue ? 'true' : undefined, page: f.page, limit: 25 });
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><Input className="w-48" placeholder="Search tasks…" value={f.q} onChange={(e) => up({ q: e.target.value })} aria-label="Search tasks" /><Select className="w-36" value={f.status} onChange={(e) => up({ status: e.target.value })} aria-label="Status"><option value="">Any status</option>{Object.keys(TASK_TONE).map((s) => <option key={s}>{s}</option>)}</Select><Select className="w-32" value={f.priority} onChange={(e) => up({ priority: e.target.value })} aria-label="Priority"><option value="">Any priority</option>{['Low', 'Normal', 'High', 'Urgent'].map((s) => <option key={s}>{s}</option>)}</Select>{!employeeId && <DeptSelect value={f.department} onChange={(v) => up({ department: v })} />}<label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.overdue} onChange={(e) => up({ overdue: e.target.checked })} /> Overdue only</label></div>{!employeeId && can('staff.task.assign') && <Button onClick={() => setOpen(true)}><Plus size={16} /> New task</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={ListChecks} title="No tasks" text="Tasks you assign (or that are assigned to you) appear here." />}>{(rows) => (<>
        <Table dense onRow={(r) => nav(`/staff/tasks/${r._id}`)} rows={rows} columns={[{ header: 'Task', render: (r) => <div><p className="font-semibold text-slate-900">{r.title}</p><p className="text-xs text-slate-500">{r.taskNumber} · {r.department}</p></div> }, ...(employeeId ? [] : [{ header: 'Assigned to', render: (r) => r.assignee?.fullName }]), { header: 'Due', render: (r) => <DueCell t={r} />, className: 'hidden sm:table-cell' }, { header: 'Status', render: (r) => <TaskBadges t={r} /> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      {open && <NewTask open onClose={() => setOpen(false)} onDone={list.reload} />}
    </div>
  );
}
function Board() {
  const b = useGet('/staff/tasks/board'); const ORDER = ['Assigned', 'In Progress', 'Submitted', 'Reopened', 'Completed', 'Cancelled'];
  return (
    <Async state={b} isEmpty={() => false}>{(d) => (<div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7"><Kpi label="Pending" value={d.counts.pending} tone="blue" /><Kpi label="In progress" value={d.counts.inProgress} /><Kpi label="Awaiting review" value={d.counts.submitted} /><Kpi label="Overdue" value={d.counts.overdue} tone={d.counts.overdue ? 'red' : 'slate'} /><Kpi label="Reopened" value={d.counts.reopened} tone={d.counts.reopened ? 'amber' : 'slate'} /><Kpi label="Completed" value={d.counts.completed} tone="green" /><Kpi label="Cancelled" value={d.counts.cancelled} /></div>
      <div className="grid gap-4 lg:grid-cols-2"><Card title="By department" pad={false}><Table dense rows={d.byDepartment} rowKey="department" empty={<EmptyState title="No tasks yet" />} columns={[{ header: 'Department', key: 'department' }, ...ORDER.map((s) => ({ header: s, render: (r) => r[s] || 0 }))]} /></Card>
        <Card title="By employee" pad={false}><Table dense rows={d.byEmployee.map((r, i) => ({ ...r, _id: i }))} empty={<EmptyState title="No tasks yet" />} columns={[{ header: 'Employee', render: (r) => r.employee.fullName }, ...ORDER.map((s) => ({ header: s, render: (r) => r[s] || 0 }))]} /></Card></div></div>)}</Async>
  );
}
export default function Tasks() {
  const [tab, setTab] = useState('list');
  return (<div className="space-y-4"><PageHeader title="Tasks" subtitle="Managers assign; employees complete with photo, note or checklist proof" /><Pills items={[{ key: 'list', label: 'Tasks' }, { key: 'board', label: 'Status overview' }]} value={tab} onChange={setTab} />{tab === 'list' ? <TaskList /> : <Board />}</div>);
}
