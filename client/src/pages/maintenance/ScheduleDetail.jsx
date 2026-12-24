import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, PageHeader, Table } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { BackLink } from '../../components/maintenance';
import { ScheduleForm } from './Schedules';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

const OCC_TONE = { Open: 'blue', Completed: 'green', Cancelled: 'slate', Skipped: 'amber' };
export default function ScheduleDetail() {
  const { id } = useParams(); const manage = useAuth((s) => s.can)('maintenance.schedule.manage'); const st = useGet(`/maintenance/schedules/${id}`); const [dlg, setDlg] = useState(null); const [run, busy] = useAction();
  const act = async (fn, msg) => { try { await run(fn); toast.success(msg); setDlg(null); st.reload(); } catch (e) { toast.error(e.message); } };
  return (<Async state={st}>{(s) => (<>
    <PageHeader back={<BackLink to="/maintenance/schedules">Schedules</BackLink>} title={`${s.scheduleNumber} · ${s.title}`} subtitle={<span className="flex gap-1.5">{s.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}{!s.eligibleNow && <Badge tone="amber">{s.notEligibleReason}</Badge>}</span>}
      actions={manage && <><Button variant="secondary" onClick={() => setDlg('edit')}>Edit</Button>
        {s.eligibleNow && s.nextDueDate && new Date(s.nextDueDate) <= new Date() && <Button loading={busy} onClick={() => act(() => api.post(`/maintenance/schedules/${id}/generate`), 'Work item created')}>Create work now</Button>}
        {s.nextDueDate && s.frequency?.unit && <Button variant="ghost" onClick={() => setDlg('skip')}>Skip this date</Button>}
        <Button variant="ghost" onClick={() => setDlg('toggle')}>{s.active ? 'Deactivate' : 'Activate'}</Button></>} />
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Schedule"><dl className="space-y-1.5 text-sm">{[['Equipment', <Link key="e" className="text-brand-700" to={`/maintenance/equipment/${s.equipment}`}>{s.equipmentCode} · {s.equipmentName}</Link>], ['Frequency', s.frequency?.unit ? `Every ${s.frequency.every} ${s.frequency.unit}(s)` : 'Not set'], ['Counted from', s.basis === 'completionDate' ? 'Completion date' : 'Due date'], ['First due', s.firstDueDate && fmtHotelDate(s.firstDueDate)], ['Next due', s.nextDueDate && fmtHotelDate(s.nextDueDate)], ['Usual technician', s.assignedToName], ['Completed', `${s.completedCount || 0} time(s)`]].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v || '—'}</dd></div>)}</dl>
        {s.description && <p className="mt-3 whitespace-pre-line text-sm text-slate-600">{s.description}</p>}</Card>
      <div className="lg:col-span-2"><Card title="Maintenance history" pad={false}>{!s.occurrences.length ? <p className="p-4 text-sm text-slate-400">Nothing generated yet.</p> :
        <Table dense rows={s.occurrences} columns={[{ header: 'Due date', render: (o) => fmtHotelDate(o.dueDate) }, { header: 'Status', render: (o) => <Badge tone={OCC_TONE[o.status]}>{o.status}</Badge> }, { header: 'Work item', render: (o) => (o.issue ? <Link className="text-brand-700" to={`/maintenance/issues/${o.issue}`}>{o.issueReference}</Link> : '—') }, { header: 'Completed', render: (o) => (o.completedAt ? `${fmtDateTime(o.completedAt)} · ${o.verifiedByName || ''}` : o.skipReason || '—') }]} />}</Card></div>
    </div>
    <ScheduleForm open={dlg === 'edit'} initial={s} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); st.reload(); }} />
    <ConfirmDialog open={dlg === 'toggle'} onClose={() => setDlg(null)} title={s.active ? 'Deactivate schedule' : 'Activate schedule'} reason={s.active} reasonLabel="Why?" confirmLabel={s.active ? 'Deactivate' : 'Activate'} busy={busy} onConfirm={(r) => act(() => api.post(`/maintenance/schedules/${id}/${s.active ? 'deactivate' : 'activate'}`, { reason: r }), 'Updated')} />
    <ConfirmDialog open={dlg === 'skip'} onClose={() => setDlg(null)} title="Skip this due date" message="No work is generated for it; the schedule moves on to the next date." reason reasonLabel="Why is it skipped?" confirmLabel="Skip" busy={busy} onConfirm={(r) => act(() => api.post(`/maintenance/schedules/${id}/skip`, { reason: r }), 'Skipped')} />
  </>)}</Async>);
}
