import { useState } from 'react';
import { Clock, LogIn, LogOut, Pencil, Plus } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, MonthNav, Pager, hm, istIso, mins, monthOf, withId, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { ATT_TONE } from '../../utils/constants';
import { fmtHotelDate } from '../../utils/format';

const TIMED = ['Present', 'Half Day'];
const statusBadge = (s) => <Badge tone={ATT_TONE[s]}>{s}</Badge>;

/** Mark a day (no record yet) or correct an existing record (reason required). */
function MarkModal({ open, onClose, onDone, employee, date, record }) {
  const [run, busy] = useAction(); const [err, setErr] = useState(null); const correcting = !!record;
  const init = () => ({ status: record?.status || 'Present', checkIn: record?.checkIn ? hm(record.checkIn) : '', checkOut: record?.checkOut ? hm(record.checkOut) : '', nextDay: record?.checkOut ? ymdOf(new Date(record.checkOut)) !== record.date : false, remarks: record?.remarks || '', reason: '' });
  const [f, setF] = useState(init); const [key, setKey] = useState(record?._id || employee?._id);
  if (open && key !== (record?._id || employee?._id)) { setKey(record?._id || employee?._id); setF(init()); }
  const timed = TIMED.includes(f.status);
  const save = async () => {
    setErr(null);
    const body = { status: f.status, remarks: f.remarks || undefined };
    if (timed) { if (f.checkIn) body.checkInTime = f.checkIn; if (f.checkOut) { body.checkOutTime = f.checkOut; body.checkOutNextDay = f.nextDay; } }
    if (correcting) body.reason = f.reason; else { body.employeeId = employee._id; body.date = date; }
    try { await run(() => (correcting ? api.put(`/staff/attendance/${record._id}`, body) : api.post('/staff/attendance', body))); toast.success(correcting ? 'Attendance corrected' : 'Attendance recorded'); onDone(); onClose(); } catch (e) { setErr(e); }
  };
  return (
    <Modal open={open} onClose={onClose} title={`${correcting ? 'Correct' : 'Mark'} attendance · ${employee?.fullName || ''}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={correcting && f.reason.trim().length < 3}>{correcting ? 'Save correction' : 'Save'}</Button></>}>
      <div className="space-y-3"><p className="text-xs text-slate-500">Date: {fmtHotelDate(date || record?.date)} (the day the shift starts)</p>
        <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['Present', 'Half Day', 'Absent', 'On Leave', 'Weekly Off'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        {timed && <div className="grid grid-cols-2 gap-3"><Field label="Check-in"><Input type="time" value={f.checkIn} onChange={(e) => setF({ ...f, checkIn: e.target.value })} /></Field><Field label="Check-out"><Input type="time" value={f.checkOut} onChange={(e) => setF({ ...f, checkOut: e.target.value })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.nextDay} onChange={(e) => setF({ ...f, nextDay: e.target.checked })} /> Check-out is the next day (shift crosses midnight)</label></div>}
        <Field label="Remarks"><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        {correcting && <Field label="Reason for correction" required><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Biometric missed the punch" /></Field>}
        <ConflictList error={err} /></div>
    </Modal>
  );
}

function Register() {
  const can = useCan(); const [date, setDate] = useState(ymdOf()); const [department, setDepartment] = useState(''); const [status, setStatus] = useState('');
  const reg = useGet('/staff/attendance/register', { date, department: department || undefined, status: status || undefined }); const [modal, setModal] = useState(null); const [run] = useAction();
  const punch = async (emp, direction) => { try { const r = await run(() => api.post('/staff/attendance/punch', { employeeId: emp._id, direction })); toast.success(`${emp.fullName}: ${(r.data.data || r.data).action}`); reg.reload(); } catch (e) { toast.error(e.message); } };
  const today = date === ymdOf();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2"><Field label="Date"><Input type="date" value={date} max={ymdOf()} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field><Field label="Department"><DeptSelect value={department} onChange={setDepartment} /></Field><Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['Present', 'Half Day', 'Absent', 'On Leave', 'Weekly Off', 'Not Marked'].map((s) => <option key={s}>{s}</option>)}</Select></Field></div>
      {reg.data && <div className="flex flex-wrap gap-2">{Object.entries(reg.data.summary).filter(([k]) => k !== 'total').map(([k, v]) => <Badge key={k} tone={ATT_TONE[k] || 'slate'}>{k}: {v}</Badge>)}</div>}
      <Card pad={false}><Async state={reg} empty={<EmptyState icon={Clock} title="No employees in this view" />}>{() => (
        <Table dense rows={withId(reg.data.rows)} empty={<EmptyState title="Nobody matches this filter" />} columns={[
          { header: 'Employee', render: (r) => <div><p className="font-semibold text-slate-900">{r.employee.fullName}</p><p className="text-xs text-slate-500">{r.employee.department}</p></div> },
          { header: 'Shift', render: (r) => (r.shifts.length ? r.shifts.map((s) => s.name).join(' + ') : <span className="text-slate-400">None</span>), className: 'hidden md:table-cell' },
          { header: 'Status', render: (r) => <span className="flex flex-wrap items-center gap-1">{statusBadge(r.status)}{r.derived && <span className="text-[10px] text-slate-400">from leave / weekly off</span>}{r.attendance?.late && <Badge tone="orange">Late {r.attendance.lateMinutes}m</Badge>}{r.attendance?.earlyDeparture && <Badge tone="orange">Early {r.attendance.earlyMinutes}m</Badge>}{r.attendance?.missingCheckOut && <Badge tone="red">No check-out</Badge>}{r.attendance?.missingCheckIn && <Badge tone="red">No check-in</Badge>}</span> },
          { header: 'In / Out', render: (r) => (r.attendance ? `${hm(r.attendance.checkIn)} – ${hm(r.attendance.checkOut)}` : '—') }, { header: 'Worked', render: (r) => (r.attendance ? mins(r.attendance.workedMinutes) : '—'), className: 'hidden sm:table-cell' },
          { header: '', className: 'text-right', render: (r) => (
            <span className="inline-flex gap-1">
              {!r.attendance && can('staff.attendance.mark') && <Button size="sm" variant="secondary" onClick={() => setModal({ employee: r.employee })}><Plus size={13} /> Mark</Button>}
              {today && can('staff.attendance.mark') && <><Button size="sm" variant="secondary" onClick={() => punch(r.employee, 'IN')} aria-label={`Check in ${r.employee.fullName}`}><LogIn size={13} /></Button><Button size="sm" variant="secondary" onClick={() => punch(r.employee, 'OUT')} aria-label={`Check out ${r.employee.fullName}`}><LogOut size={13} /></Button></>}
              {r.attendance && can('staff.attendance.correct') && <Button size="sm" variant="secondary" onClick={() => setModal({ employee: r.employee, record: r.attendance })}><Pencil size={13} /> Correct</Button>}
            </span>) }]} />)}</Async></Card>
      {modal && <MarkModal open onClose={() => setModal(null)} onDone={reg.reload} employee={modal.employee} date={date} record={modal.record} />}
    </div>
  );
}

export function AttendanceHistory({ employeeId }) {
  const [f, setF] = useState({ from: '', to: '', status: '', department: '', employeeId: '', page: 1 });
  const list = useGet('/staff/attendance/history', { employeeId: employeeId || f.employeeId || undefined, from: f.from || undefined, to: f.to || undefined, status: f.status || undefined, department: f.department || undefined, page: f.page, limit: 25 });
  const up = (p) => setF((x) => ({ ...x, ...p, page: p.page || 1 }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2"><Field label="From"><Input type="date" value={f.from} onChange={(e) => up({ from: e.target.value })} /></Field><Field label="To"><Input type="date" value={f.to} onChange={(e) => up({ to: e.target.value })} /></Field>
        <Field label="Status"><Select value={f.status} onChange={(e) => up({ status: e.target.value })}><option value="">All</option>{['Present', 'Half Day', 'Absent', 'On Leave', 'Weekly Off'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        {!employeeId && <><Field label="Department"><DeptSelect value={f.department} onChange={(v) => up({ department: v })} /></Field><div className="min-w-[14rem]"><EmployeePicker status="" value={f.employeeId} onChange={(v) => up({ employeeId: v })} placeholder="All employees" /></div></>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={Clock} title="No attendance records" text="Nothing matches these filters." />}>{(rows) => (<>
        <Table dense rows={rows} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.date) }, ...(employeeId ? [] : [{ header: 'Employee', render: (r) => r.employee?.fullName }]), { header: 'Status', render: (r) => statusBadge(r.status) }, { header: 'Shift', render: (r) => r.shift?.name || '—', className: 'hidden md:table-cell' },
          { header: 'In – Out', render: (r) => `${hm(r.checkIn)} – ${hm(r.checkOut)}` }, { header: 'Worked', render: (r) => mins(r.workedMinutes) }, { header: 'Flags', render: (r) => <span className="flex gap-1">{r.late && <Badge tone="orange">Late</Badge>}{r.earlyDeparture && <Badge tone="orange">Early</Badge>}{r.missingCheckOut && <Badge tone="red">No out</Badge>}{r.source === 'Biometric' && <Badge tone="teal">Device</Badge>}</span> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => up({ page: p })} /></>)}</Async></Card>
    </div>
  );
}

function Monthly() {
  const [month, setMonth] = useState(monthOf(ymdOf())); const [department, setDepartment] = useState(''); const s = useGet('/staff/attendance/monthly', { month, department: department || undefined });
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><MonthNav value={month} onChange={setMonth} /><DeptSelect value={department} onChange={setDepartment} /></div>
      <Card pad={false}><Async state={{ ...s, data: s.data?.rows }} empty={<EmptyState title="No employees" />}>{(rows) => (
        <Table dense rows={withId(rows)} columns={[{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee.fullName}</p><p className="text-xs text-slate-500">{r.employee.department}</p></div> }, { header: 'Present', key: 'present' }, { header: 'Half', key: 'halfDay' }, { header: 'Absent', render: (r) => (r.absent ? <span className="font-bold text-red-600">{r.absent}</span> : 0) }, { header: 'Leave', key: 'onLeave' }, { header: 'Off', key: 'weeklyOff' }, { header: 'Not marked', render: (r) => (r.notMarked ? <span className="text-orange-600">{r.notMarked}</span> : 0) }, { header: 'Late', key: 'lateCount' }, { header: 'Early', key: 'earlyCount' }, { header: 'Worked', render: (r) => mins(r.workedMinutes) }, { header: 'Overtime', render: (r) => (r.overtimeMinutes ? mins(r.overtimeMinutes) : '—') }]} />)}</Async></Card></div>
  );
}

export default function Attendance() {
  const can = useCan(); const [tab, setTab] = useState('register');
  const items = [can('staff.attendance.view') && { key: 'register', label: 'Daily register' }, { key: 'history', label: 'History' }, can('staff.attendance.view') && { key: 'monthly', label: 'Monthly summary' }].filter(Boolean);
  return (<div className="space-y-4"><PageHeader title="Attendance" subtitle="Manual attendance, device punches and corrections - every change keeps who and why" /><Pills items={items} value={tab} onChange={setTab} />{tab === 'register' && <Register />}{tab === 'history' && <AttendanceHistory />}{tab === 'monthly' && <Monthly />}</div>);
}
