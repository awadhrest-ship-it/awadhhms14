import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, CalendarCheck, UserX, Palmtree, Clock3, ListChecks, GraduationCap, Activity } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Card, EmptyState, Field, Input, Kpi, PageHeader, Table } from '../../components/ui';
import { DeptSelect, dayLabel, mins, ymdOf } from '../../components/staff';
import { ATT_TONE } from '../../utils/constants';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

export default function StaffDashboard() {
  const [date, setDate] = useState(ymdOf()); const [department, setDepartment] = useState('');
  const state = useGet('/staff/dashboard', { date, department: department || undefined });
  return (
    <div className="space-y-5">
      <PageHeader title="Employee & Staff" subtitle="Live from attendance, shifts, leave, tasks and training records" actions={<div className="flex flex-wrap items-end gap-2"><Field label="Date"><Input type="date" value={date} max={ymdOf()} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field><Field label="Department"><DeptSelect value={department} onChange={setDepartment} /></Field></div>} />
      <Async state={state} isEmpty={() => false}>{(d) => (
        <>
          <p className="text-xs text-slate-500">{d.scope === 'all' ? 'All departments' : `Department: ${d.scope}`} · figures for {fmtHotelDate(d.date)}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Total employees" value={d.employees.total} sub={`${d.employees.left} left`} to="/staff/employees" />
            <Kpi label="Active" value={d.employees.active} tone="green" to="/staff/employees?status=Active" />
            <Kpi label="Inactive" value={d.employees.inactive} tone="amber" to="/staff/employees?status=Inactive" />
            <Kpi label="Scheduled today" value={d.shiftsToday.scheduledEmployees} sub={d.shiftsToday.byShift.map((s) => `${s.name}: ${s.count}`).join(' · ') || 'No shifts assigned'} to="/staff/shifts" />
            <Kpi label="Present" value={d.attendanceToday.Present + d.attendanceToday['Half Day']} tone="green" sub={`${d.attendanceToday.late} late`} to="/staff/attendance" />
            <Kpi label="Absent" value={d.attendanceToday.Absent} tone={d.attendanceToday.Absent ? 'red' : 'slate'} to="/staff/attendance" />
            <Kpi label="Not marked yet" value={d.attendanceToday['Not Marked']} tone={d.attendanceToday['Not Marked'] ? 'orange' : 'slate'} to="/staff/attendance" />
            <Kpi label="Pending leave requests" value={d.pendingLeave} tone={d.pendingLeave ? 'amber' : 'slate'} to="/staff/leave" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Attendance today" action={<Link className="text-xs font-semibold text-brand-700" to="/staff/attendance">Register →</Link>}>
              <div className="flex flex-wrap gap-2">{['Present', 'Half Day', 'Absent', 'On Leave', 'Weekly Off', 'Not Marked'].map((k) => <Badge key={k} tone={ATT_TONE[k]}>{k}: {d.attendanceToday[k]}</Badge>)}</div>
              <h4 className="mt-4 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><UserX size={14} /> Absent today</h4>
              {d.absentToday.length ? <ul className="mt-1 divide-y divide-slate-100 text-sm">{d.absentToday.map((e) => <li key={e._id} className="py-1.5"><Link className="font-medium text-brand-700" to={`/staff/employees/${e._id}`}>{e.fullName}</Link> <span className="text-slate-500">· {e.department}</span></li>)}</ul> : <p className="mt-1 text-sm text-slate-500">Nobody is marked absent.</p>}
              <h4 className="mt-4 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><Palmtree size={14} /> On leave</h4>
              {d.onLeaveToday.length ? <ul className="mt-1 divide-y divide-slate-100 text-sm">{d.onLeaveToday.map((e) => <li key={e._id} className="py-1.5">{e.fullName} <span className="text-slate-500">· {e.leaveType || 'Leave'} until {e.until ? fmtHotelDate(e.until) : '—'}</span></li>)}</ul> : <p className="mt-1 text-sm text-slate-500">Nobody is on approved leave.</p>}
            </Card>
            <Card title="Employees by department">
              <Table dense rows={d.employees.byDepartment} rowKey="department" empty={<EmptyState title="No employees" />} columns={[{ header: 'Department', key: 'department' }, { header: 'Active', key: 'active' }, { header: 'Inactive', key: 'inactive' }]} />
            </Card>
            <Card title="Upcoming weekly offs (next 6 days)">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">{d.upcomingWeeklyOffs.map((w) => <div key={w.date} className="rounded-lg bg-slate-50 p-2 text-center"><p className="text-[11px] text-slate-500">{dayLabel(w.date)}</p><p className="text-lg font-bold text-slate-800">{w.count}</p></div>)}</div>
            </Card>
            <Card title={`Overtime · ${d.overtime.month}`} action={<Link className="text-xs font-semibold text-brand-700" to="/staff/overtime">Open →</Link>}>
              <div className="flex gap-6"><div><p className="text-2xl font-bold">{mins(d.overtime.totalMinutes)}</p><p className="text-xs text-slate-500">{d.overtime.records} record{d.overtime.records === 1 ? '' : 's'}</p></div><div><p className="text-2xl font-bold text-amber-600">{d.overtime.pendingApproval}</p><p className="text-xs text-slate-500">awaiting approval</p></div></div>
            </Card>
            <Card title="Tasks" action={<Link className="text-xs font-semibold text-brand-700" to="/staff/tasks">Open →</Link>}>
              {d.tasks ? <div className="grid grid-cols-3 gap-2 text-center">{[['Pending', d.tasks.pending, 'blue'], ['In progress', d.tasks.inProgress, 'orange'], ['Overdue', d.tasks.overdue, 'red'], ['In review', d.tasks.submitted, 'violet'], ['Completed', d.tasks.completed, 'green'], ['Reopened', d.tasks.reopened, 'amber']].map(([l, v, t]) => <div key={l} className="rounded-lg bg-slate-50 p-2"><p className="text-lg font-bold text-slate-800">{v}</p><p className="text-[11px] text-slate-500">{l}</p></div>)}</div> : <p className="text-sm text-slate-500">Task figures are not available for your role.</p>}
            </Card>
            <Card title="Upcoming training (30 days)" action={<Link className="text-xs font-semibold text-brand-700" to="/staff/training">Open →</Link>}>
              {d.upcomingTraining.length ? <ul className="divide-y divide-slate-100 text-sm">{d.upcomingTraining.map((t) => <li key={t._id} className="flex items-center justify-between py-1.5"><span><GraduationCap size={14} className="mr-1 inline text-slate-400" />{t.title}</span><span className="text-xs text-slate-500">{fmtHotelDate(t.trainingDate)} · {t.participants} people</span></li>)}</ul> : <p className="text-sm text-slate-500">Nothing scheduled.</p>}
            </Card>
            <Card title="Recent employee activity" className="lg:col-span-2">
              {d.recentActivity.length ? <ul className="divide-y divide-slate-100 text-sm">{d.recentActivity.map((a, i) => <li key={i} className="flex flex-wrap items-center justify-between gap-1 py-1.5"><span><Activity size={14} className="mr-1 inline text-slate-400" /><Link className="font-medium text-brand-700" to={`/staff/employees/${a._id}`}>{a.fullName}</Link> · {a.action}</span><span className="text-xs text-slate-500">{a.byName || 'System'} · {fmtDateTime(a.at)}</span></li>)}</ul> : <p className="text-sm text-slate-500">No activity yet.</p>}
            </Card>
          </div>
        </>
      )}</Async>
    </div>
  );
}
