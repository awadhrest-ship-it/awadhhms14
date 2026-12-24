import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Plus, UserRound } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, EmptyState, PageHeader, Pills } from '../../components/ui';
import { WEEKDAYS } from '../../utils/constants';
import { intervalsText, mins } from '../../components/staff';
import { AttendanceHistory } from './Attendance';
import { LeaveList, LeaveRequestModal } from './Leave';
import { EmployeeSchedule } from './Shifts';
import { WarningList } from './Warnings';
import { TrainingList } from './Training';
import { fmtHotelDate } from '../../utils/format';

/** "My space": the signed-in employee's own shifts, attendance, leave, warnings and training. Never anyone else's. */
export default function MyStaff() {
  const me = useGet('/staff/me'); const [tab, setTab] = useState('schedule'); const [open, setOpen] = useState(false); const [n, setN] = useState(0);
  return (
    <div className="mx-auto max-w-4xl space-y-4"><PageHeader title="My space" subtitle="Your shifts, attendance, leave, warnings and training" />
      <Async state={me} isEmpty={() => false}>{(d) => {
        if (!d.linked) return <Card><EmptyState icon={UserRound} title="Your login is not linked to an employee record" text="Ask your manager to link it from the Employees screen. Until then your schedule and records cannot be shown." /></Card>;
        const e = d.employee; const row = d.schedule.rows[0]; const today = row?.days.find((x) => x.date === d.schedule.from) ;
        return (<>
          <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-lg font-bold text-slate-900">{e.fullName}</p><p className="text-sm text-slate-500">{e.employeeCode} · {e.department}{e.designation ? ` · ${e.designation}` : ''}</p></div><div className="flex gap-2"><Link to="/staff/my-tasks"><Button variant="secondary"><ClipboardList size={15} /> My tasks</Button></Link><Button onClick={() => setOpen(true)}><Plus size={15} /> Request leave</Button></div></div>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2"><div><p className="text-xs font-semibold uppercase text-slate-500">This week</p><div className="mt-1 grid grid-cols-7 gap-1 text-center text-[11px]">{row?.days.map((x) => <div key={x.date} className={`rounded-lg p-1 ${x.weeklyOff ? 'bg-slate-100 text-slate-500' : x.shifts.length ? 'bg-brand-100 text-brand-800' : 'bg-slate-50 text-slate-400'}`} title={x.shifts.map((s) => `${s.name} ${intervalsText(s.intervals)}`).join(', ')}><p className="font-semibold">{WEEKDAYS[new Date(`${x.date}T00:00:00Z`).getUTCDay()]}</p><p>{x.weeklyOff ? 'OFF' : x.shifts[0] ? x.shifts[0].name.slice(0, 5) : '–'}</p></div>)}</div></div>
              <div><p className="text-xs font-semibold uppercase text-slate-500">Weekly off</p>{d.weeklyOff.length ? <p className="mt-1">{d.weeklyOff[0].days.map((x) => WEEKDAYS[x]).join(', ') || 'None'} <span className="text-xs text-slate-500">from {fmtHotelDate(d.weeklyOff[0].effectiveFrom)}</span></p> : <p className="mt-1 text-slate-500">Not assigned</p>}</div></div></Card>
          <Pills items={[{ key: 'schedule', label: 'Month schedule' }, { key: 'attendance', label: 'Attendance' }, { key: 'leave', label: 'Leave' }, { key: 'warnings', label: 'Warnings', count: d.warnings.length }, { key: 'training', label: 'Training' }].map((i) => i)} value={tab} onChange={setTab} />
          {tab === 'schedule' && <EmployeeSchedule employeeId={e._id} />}{tab === 'attendance' && <AttendanceHistory employeeId={e._id} />}{tab === 'leave' && <LeaveList key={n} employeeId={e._id} />}{tab === 'warnings' && <WarningList employeeId={e._id} />}{tab === 'training' && <TrainingList employeeId={e._id} />}
          {open && <LeaveRequestModal open onClose={() => setOpen(false)} onDone={() => { setN((x) => x + 1); setTab('leave'); }} employeeId={e._id} />}</>);
      }}</Async>
    </div>
  );
}
