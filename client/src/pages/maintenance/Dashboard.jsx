import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardCheck, ClipboardList, Hammer, UserX, Wrench } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { Async, Badge, Button, Card, EmptyState, Kpi, PageHeader } from '../../components/ui';
import { fmtDateTime } from '../../utils/format';

/** Everything below is counted from saved records. There are no response-time targets or performance scores: the PDF does not define any. */
export default function MaintenanceDashboard() {
  const can = useAuth((s) => s.can); const st = useGet('/maintenance/overview');
  return (<>
    <PageHeader title="Maintenance" subtitle="Faults, repairs and preventive servicing" actions={can('maintenance.issue.create') && <Link to="/maintenance/issues/new"><Button><Wrench size={16} />Report an issue</Button></Link>} />
    <Async state={st}>{(d) => (<>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Open issues" value={d.open} to="/maintenance/issues?open=1" tone="blue" sub={d.reopened ? `${d.reopened} reopened` : undefined} />
        <Kpi label="Urgent" value={d.urgent} to="/maintenance/issues?open=1&urgent=1" tone={d.urgent ? 'red' : 'slate'} />
        <Kpi label="Unassigned" value={d.unassigned} to="/maintenance/issues?status=Reported" tone={d.unassigned ? 'amber' : 'slate'} />
        <Kpi label="In progress" value={d.inProgress} to="/maintenance/issues?status=In Progress" tone="orange" />
        <Kpi label="Awaiting verification" value={d.awaitingVerification} to="/maintenance/issues?status=Awaiting Verification" tone={d.awaitingVerification ? 'violet' : 'slate'} />
        <Kpi label="Verified repairs" value={d.verified} to="/maintenance/issues?status=Verified" tone="green" />
        <Kpi label="Rooms held" value={d.roomsOnHold} sub="out of order / maintenance required" tone={d.roomsOnHold ? 'red' : 'slate'} to="/maintenance/issues?open=1&holdingRoom=1" />
        {d.preventive ? <Kpi label="Preventive overdue" value={d.preventive.overdue} sub={`${d.preventive.upcoming} upcoming (${d.preventive.upcomingDays} days)`} tone={d.preventive.overdue ? 'red' : 'green'} to="/maintenance/schedules" /> : <Kpi label="Assigned to me" value={d.myAssigned} to="/maintenance/my-work" tone="blue" />}
      </div>
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2"><Card title="Urgent issues" badge={<Badge tone={d.urgent ? 'red' : 'green'}>{d.urgent} open</Badge>} pad={false}>
          {!d.recentUrgent.length ? <EmptyState icon={CheckCircle2} title="No urgent issues" text="Issues marked urgent appear here and notify the people configured in Maintenance settings." /> :
            <ul className="divide-y divide-slate-100">{d.recentUrgent.map((i) => (
              <li key={i._id}><Link to={`/maintenance/issues/${i._id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"><div className="min-w-0"><p className="truncate font-semibold"><AlertTriangle size={14} className="mr-1 inline text-red-600" />{i.reference} · {i.title}</p>
                <p className="text-xs text-slate-500">{i.category}{i.roomNumber ? ` · Room ${i.roomNumber}` : ''}{i.equipmentCode ? ` · ${i.equipmentCode}` : ''} · {fmtDateTime(i.reportedAt)}</p></div><Badge tone={i.assignedToName ? 'blue' : 'red'}>{i.assignedToName || 'Unassigned'}</Badge></Link></li>))}</ul>}
        </Card></div>
        <Card title="Open by category">{!d.openByCategory.length ? <p className="text-sm text-slate-400">Nothing open.</p> :
          <ul className="space-y-2 text-sm">{d.openByCategory.map((c) => <li key={c.category} className="flex justify-between"><span>{c.category}</span><b>{c.count}</b></li>)}</ul>}</Card>
      </div>
      {d.preventive && <p className="mt-4 text-xs text-slate-500"><CalendarClock size={12} className="mr-1 inline" />{d.preventive.dueToday} preventive task(s) due today, {d.preventive.incomplete} schedule(s) saved without a frequency or date (they never generate work). <Link to="/maintenance/schedules" className="font-semibold text-brand-700">Open schedules</Link></p>}
    </>)}</Async>
  </>);
}
