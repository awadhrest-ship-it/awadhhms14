import { useState } from 'react';
import { CalendarDays, Plus } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, MonthNav, Pager, monthOf, useStaffMeta, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { LEAVE_TONE } from '../../utils/constants';
import { fmtHotelDate } from '../../utils/format';

export function LeaveRequestModal({ open, onClose, onDone, employeeId }) {
  const can = useCan(); const meta = useStaffMeta(); const [run, busy] = useAction(); const [err, setErr] = useState(null);
  const [f, setF] = useState({ leaveType: '', startDate: ymdOf(), endDate: ymdOf(), reason: '', employeeId: employeeId || '' }); const [key] = useState(() => `lv-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const types = meta.data?.settings?.leave?.types || [];
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/leave', { leaveType: f.leaveType || types[0], startDate: f.startDate, endDate: f.endDate, reason: f.reason || undefined, ...(f.employeeId ? { employeeId: f.employeeId } : {}), clientKey: key })); toast.success('Leave request submitted'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open={open} onClose={onClose} title="Request leave" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Submit request</Button></>}>
      <div className="space-y-3">
        {can('staff.leave.decide') && !employeeId && <EmployeePicker label="On behalf of" value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} placeholder="Myself" />}
        <Field label="Leave type"><Select value={f.leaveType || types[0] || ''} onChange={(e) => setF({ ...f, leaveType: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: f.endDate < e.target.value ? e.target.value : f.endDate })} /></Field><Field label="To"><Input type="date" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field></div>
        <Field label="Reason"><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <p className="text-xs text-slate-500">Leave entitlements and paid / unpaid rules have not been defined by the hotel, so none are applied here.</p><ConflictList error={err} />
      </div>
    </Modal>
  );
}

export function LeaveList({ employeeId, status: forced }) {
  const can = useCan(); const [f, setF] = useState({ status: forced || '', department: '', page: 1 }); const [dlg, setDlg] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const list = useGet('/staff/leave', { employeeId: employeeId || undefined, status: f.status || undefined, department: f.department || undefined, page: f.page, limit: 25 });
  const act = async (text) => { setErr(''); try { await run(() => api.post(`/staff/leave/${dlg.row._id}/${dlg.kind}`, dlg.kind === 'approve' ? { note: text || undefined } : dlg.kind === 'cancel' ? { note: text || undefined } : { note: text })); toast.success(`Request ${dlg.kind === 'cancel' ? 'cancelled' : dlg.kind + 'd'}`.replace('rejectd', 'rejected')); setDlg(null); list.reload(); } catch (e) { setErr(e.message); } };
  return (
    <div className="space-y-3">
      {!employeeId && <div className="flex flex-wrap gap-2"><Select className="w-40" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} aria-label="Status"><option value="">Any status</option>{Object.keys(LEAVE_TONE).map((s) => <option key={s}>{s}</option>)}</Select>{can('staff.leave.view') && <DeptSelect value={f.department} onChange={(v) => setF({ ...f, department: v, page: 1 })} />}</div>}
      <Card pad={false}><Async state={list} empty={<EmptyState icon={CalendarDays} title="No leave requests" text="Requests appear here once someone applies." />}>{(rows) => (<>
        <Table dense rows={rows} columns={[...(employeeId ? [] : [{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.employee?.department}</p></div> }]), { header: 'Type', key: 'leaveType' }, { header: 'Dates', render: (r) => `${fmtHotelDate(r.startDate)} → ${fmtHotelDate(r.endDate)} (${r.days}d)` }, { header: 'Reason', render: (r) => <span className="text-sm text-slate-600">{r.reason || '—'}</span>, className: 'hidden md:table-cell' },
          { header: 'Status', render: (r) => <div><Badge tone={LEAVE_TONE[r.status]}>{r.status}</Badge>{r.decidedByName && <p className="mt-0.5 text-[11px] text-slate-500">{r.decidedByName}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</p>}</div> },
          { header: '', className: 'text-right', render: (r) => <span className="inline-flex gap-1">{r.status === 'Pending' && can('staff.leave.decide') && <><Button size="sm" onClick={() => setDlg({ kind: 'approve', row: r })}>Approve</Button><Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'reject', row: r })}>Reject</Button></>}{['Pending', 'Approved'].includes(r.status) && can('staff.leave.request', 'staff.leave.decide') && <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: 'cancel', row: r })}>Cancel</Button>}</span> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      <ConfirmDialog open={!!dlg} onClose={() => setDlg(null)} busy={busy} error={err} reason={dlg?.kind === 'reject'} reasonLabel="Reason for rejection" danger={dlg?.kind !== 'approve'} confirmLabel={dlg?.kind === 'approve' ? 'Approve' : dlg?.kind === 'reject' ? 'Reject' : 'Cancel request'} title={dlg ? `${dlg.kind === 'cancel' ? 'Cancel' : dlg.kind === 'approve' ? 'Approve' : 'Reject'} leave: ${dlg.row.employee?.fullName || ''}` : ''} message={dlg ? `${dlg.row.leaveType}, ${fmtHotelDate(dlg.row.startDate)} to ${fmtHotelDate(dlg.row.endDate)}` : ''} onConfirm={act} />
    </div>
  );
}

function LeaveCalendar() {
  const [month, setMonth] = useState(monthOf(ymdOf())); const [department, setDepartment] = useState(''); const cal = useGet('/staff/leave/calendar', { month, department: department || undefined });
  const [y, m] = month.split('-').map(Number); const first = new Date(Date.UTC(y, m - 1, 1)); const lead = (first.getUTCDay() + 6) % 7; const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: dim }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><MonthNav value={month} onChange={setMonth} /><DeptSelect value={department} onChange={setDepartment} /></div>
      <Async state={cal} isEmpty={() => false}>{(d) => (<>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => <div key={x}>{x}</div>)}</div>
        <div className="grid grid-cols-7 gap-1">{cells.map((c, i) => { if (!c) return <div key={i} />; const on = d.leaves.filter((l) => l.startDate <= c && l.endDate >= c); const over = d.overlapDays.filter((o) => o.date === c);
          return <div key={c} className={`min-h-[4.5rem] rounded-lg border p-1 text-left ${over.length ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}><p className="text-[11px] font-semibold text-slate-500">{Number(c.slice(8))}</p>{on.slice(0, 3).map((l) => <p key={l._id} title={`${l.employee.fullName} · ${l.leaveType} · ${l.status}`} className={`truncate rounded px-1 text-[10px] ${l.status === 'Approved' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{l.employee.fullName.split(' ')[0]}</p>)}{on.length > 3 && <p className="text-[10px] text-slate-500">+{on.length - 3} more</p>}</div>; })}</div>
        <p className="text-xs text-slate-500"><span className="mr-3 inline-block rounded bg-green-100 px-1.5 text-green-800">Approved</span><span className="mr-3 inline-block rounded bg-amber-100 px-1.5 text-amber-800">Pending</span>Amber days: two or more people of one department are away.</p>
        {d.overlapDays.length > 0 && <Card title="Overlapping leave">{d.overlapDays.map((o) => <p key={o.date + o.department} className="text-sm"><b>{fmtHotelDate(o.date)}</b> · {o.department}: {o.people.join(', ')}</p>)}</Card>}</>)}</Async></div>
  );
}
function Overview() {
  const o = useGet('/staff/leave/overview');
  return <Card pad={false}><Async state={o} empty={<EmptyState title="Nothing to show" text="No pending or current leave." />}>{(rows) => <Table dense rows={rows} rowKey="department" columns={[{ header: 'Department', key: 'department' }, { header: 'Pending requests', key: 'pending' }, { header: 'On leave today', key: 'onLeaveToday' }, { header: 'Starting in 14 days', key: 'upcoming' }]} />}</Async></Card>;
}
export default function Leave() {
  const can = useCan(); const [tab, setTab] = useState('requests'); const [open, setOpen] = useState(false); const [n, setN] = useState(0);
  const items = [{ key: 'requests', label: 'Requests' }, { key: 'calendar', label: 'Calendar' }, can('staff.leave.view') && { key: 'overview', label: 'Department overview' }].filter(Boolean);
  return (<div className="space-y-4"><PageHeader title="Leave" subtitle="Requests, decisions and who is away" actions={can('staff.leave.request', 'staff.leave.decide') && <Button onClick={() => setOpen(true)}><Plus size={16} /> Request leave</Button>} /><Pills items={items} value={tab} onChange={setTab} />
    {tab === 'requests' && <LeaveList key={n} />}{tab === 'calendar' && <LeaveCalendar />}{tab === 'overview' && <Overview />}{open && <LeaveRequestModal open onClose={() => setOpen(false)} onDone={() => setN((x) => x + 1)} />}</div>);
}
