import { useState } from 'react';
import { CalendarOff, Plus } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Table } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, MonthNav, monthOf, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { WEEKDAYS } from '../../utils/constants';
import { fmtHotelDate } from '../../utils/format';

function SetModal({ open, onClose, onDone, employeeId }) {
  const [run, busy] = useAction(); const [err, setErr] = useState(null); const [f, setF] = useState({ employeeId: employeeId || '', days: [], effectiveFrom: ymdOf(), note: '' }); const [force, setForce] = useState(false);
  const toggle = (d) => setF({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d] });
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/weekly-off', { ...f, note: f.note || undefined, force: force || undefined })); toast.success('Weekly off saved'); onDone(); onClose(); } catch (e) { setErr(e); setForce(e.status === 409 && Array.isArray(e.details) && e.details[0]?.shift !== undefined); } };
  return (
    <Modal open={open} onClose={onClose} title="Set weekly off" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!f.employeeId}>{force ? 'Save anyway' : 'Save'}</Button></>}>
      <div className="space-y-3">{!employeeId && <EmployeePicker label="Employee" required value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} />}
        <Field label="Weekly-off days" hint="Different employees can have different days. Leave all unticked for none."><div className="flex flex-wrap gap-2">{WEEKDAYS.map((d, i) => <button type="button" key={d} onClick={() => toggle(i)} aria-pressed={f.days.includes(i)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${f.days.includes(i) ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`}>{d}</button>)}</div></Field>
        <Field label="Effective from" hint="The previous schedule ends the day before; history is kept."><Input type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field><Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <ConflictList error={err} />{force && <p className="text-xs text-amber-700">These shifts fall on the new weekly-off days. Adjust the shifts, or choose “Save anyway” to keep both.</p>}</div>
    </Modal>
  );
}
export function WeeklyOffList({ employeeId }) {
  const can = useCan(); const list = useGet('/staff/weekly-off', { employeeId: employeeId || undefined, current: 'false' }); const [open, setOpen] = useState(false);
  return (<div className="space-y-3">{can('staff.weeklyoff.manage') && <div className="flex justify-end"><Button onClick={() => setOpen(true)}><Plus size={16} /> Set weekly off</Button></div>}
    <Card pad={false}><Async state={list} empty={<EmptyState icon={CalendarOff} title="No weekly-off schedules" text="Nobody has weekly-off days assigned yet." />}>{(rows) => <Table dense rows={rows} columns={[...(employeeId ? [] : [{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.employee?.department}</p></div> }]), { header: 'Days', render: (r) => (r.days.length ? r.days.map((d) => WEEKDAYS[d]).join(', ') : 'None') }, { header: 'From', render: (r) => fmtHotelDate(r.effectiveFrom) }, { header: 'Until', render: (r) => (r.effectiveTo ? fmtHotelDate(r.effectiveTo) : <Badge tone="green">Current</Badge>) }]} />}</Async></Card>
    {open && <SetModal open onClose={() => setOpen(false)} onDone={list.reload} employeeId={employeeId} />}</div>);
}
function OffCalendar() {
  const [month, setMonth] = useState(monthOf(ymdOf())); const [department, setDepartment] = useState(''); const cal = useGet('/staff/weekly-off/calendar', { month, department: department || undefined });
  return (<div className="space-y-3"><div className="flex flex-wrap items-center gap-2"><MonthNav value={month} onChange={setMonth} /><DeptSelect value={department} onChange={setDepartment} /></div>
    <Async state={{ ...cal, data: cal.data?.rows }} empty={<EmptyState title="No employees" />}>{(rows) => <div className="scroll-thin overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="min-w-full text-xs"><thead><tr><th className="sticky left-0 bg-slate-50 px-3 py-2 text-left">Employee</th>{rows[0].days.map((d) => <th key={d.date} className="bg-slate-50 px-1 py-2 text-center">{Number(d.date.slice(8))}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">{rows.map((r) => <tr key={r.employee._id}><td className="sticky left-0 whitespace-nowrap bg-white px-3 py-1.5 font-semibold">{r.employee.fullName}</td>{r.days.map((d) => <td key={d.date} className="px-0.5 py-1 text-center">{d.off && <span title={d.clash ? 'Shift assigned on a weekly-off day' : 'Weekly off'} className={`inline-block rounded px-1 text-[10px] font-bold ${d.clash ? 'bg-red-100 text-red-700' : 'bg-slate-200 text-slate-600'}`}>{d.clash ? '!' : 'O'}</span>}</td>)}</tr>)}</tbody></table></div>}</Async>
    <p className="text-xs text-slate-500"><b>O</b> weekly off · <b className="text-red-600">!</b> a shift is also assigned that day (conflict).</p></div>);
}
export default function WeeklyOffs() {
  const [tab, setTab] = useState('list');
  return (<div className="space-y-4"><PageHeader title="Weekly off" subtitle="Weekly-off days are set per employee - no day is assumed for everyone" /><Pills items={[{ key: 'list', label: 'Schedules' }, { key: 'calendar', label: 'Calendar' }]} value={tab} onChange={setTab} />{tab === 'list' ? <WeeklyOffList /> : <OffCalendar />}</div>);
}
