import { useState } from 'react';
import { Plus, Trash2, CalendarRange, AlertTriangle } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, dayLabel, intervalsText, mins, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { SHIFT_TYPE_TONE } from '../../utils/constants';
import { addDaysISO, fmtHotelDate } from '../../utils/format';

/* ---------- schedule grid ---------- */
const short = (s) => s.name.length > 9 ? `${s.name.slice(0, 8)}…` : s.name;
export function ScheduleGrid({ data }) {
  const days = data.rows[0]?.days.map((d) => d.date) || []; const compact = days.length > 8; const today = ymdOf();
  if (!data.rows.length) return <EmptyState icon={CalendarRange} title="No employees to show" text="Pick a department or employee, or add shift assignments." />;
  return (
    <div className="scroll-thin overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="min-w-full text-xs"><thead><tr><th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600">Employee</th>{days.map((d) => <th key={d} className={`px-1.5 py-2 text-center font-semibold ${d === today ? 'bg-brand-50 text-brand-700' : 'bg-slate-50 text-slate-600'}`}>{compact ? Number(d.slice(8)) : dayLabel(d)}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{data.rows.map((r) => (
          <tr key={r.employee._id}><td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-1.5"><p className="font-semibold text-slate-900">{r.employee.fullName}</p><p className="text-[10px] text-slate-500">{r.employee.department}</p></td>
            {r.days.map((d) => <td key={d.date} className={`px-1 py-1 text-center align-top ${d.date === today ? 'bg-brand-50/40' : ''}`}>
              {d.shifts.map((s, i) => <div key={i} title={`${s.name} (${s.type}) ${intervalsText(s.intervals)} · ${mins(s.scheduledMinutes)}`} className="mb-0.5 rounded bg-brand-100 px-1 py-0.5 text-[10px] font-semibold text-brand-800">{compact ? s.name[0] : short(s)}{!compact && <span className="block font-normal text-brand-700">{intervalsText(s.intervals)}</span>}</div>)}
              {d.weeklyOff && <div className={`rounded px-1 py-0.5 text-[10px] font-semibold ${d.shifts.length ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-500'}`} title={d.shifts.length ? 'Shift assigned on a weekly-off day' : 'Weekly off'}>OFF</div>}
              {d.leave && <div className={`mt-0.5 rounded px-1 py-0.5 text-[10px] font-semibold ${d.leave.status === 'Approved' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`} title={`${d.leave.type} leave (${d.leave.status})`}>L</div>}</td>)}</tr>))}</tbody></table>
    </div>
  );
}
function Schedule({ fixedEmployee }) {
  const [view, setView] = useState('week'); const [date, setDate] = useState(ymdOf()); const [department, setDepartment] = useState(''); const [employeeId, setEmployeeId] = useState(fixedEmployee || '');
  const eff = fixedEmployee || employeeId; const s = useGet('/staff/shifts/schedule', { view: fixedEmployee ? 'month' : view, date, department: eff ? undefined : department || undefined, employeeId: eff || undefined });
  const step = view === 'day' ? 1 : view === 'week' ? 7 : 30;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">{!fixedEmployee && <Pills items={[{ key: 'day', label: 'Daily' }, { key: 'week', label: 'Weekly' }, { key: 'month', label: 'Monthly' }]} value={view} onChange={setView} />}
        <Button size="sm" variant="secondary" onClick={() => setDate(addDaysISO(date, fixedEmployee ? -30 : -step))}>‹</Button><Input type="date" className="w-40" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" /><Button size="sm" variant="secondary" onClick={() => setDate(addDaysISO(date, fixedEmployee ? 30 : step))}>›</Button>
        {!fixedEmployee && <><DeptSelect value={department} onChange={setDepartment} /><div className="min-w-[14rem]"><EmployeePicker value={employeeId} onChange={setEmployeeId} placeholder="All employees" /></div></>}</div>
      <Async state={s} isEmpty={() => false}>{(d) => <><p className="text-xs text-slate-500">{fmtHotelDate(d.from)} – {fmtHotelDate(d.to)} · <span className="font-semibold text-red-600">OFF</span> weekly off · <span className="font-semibold text-green-700">L</span> leave</p><ScheduleGrid data={d} /></>}</Async>
    </div>
  );
}
export const EmployeeSchedule = ({ employeeId }) => <Schedule fixedEmployee={employeeId} />;

/* ---------- shift types ---------- */
const emptyForm = { name: '', type: 'Morning', intervals: [{ start: '', end: '' }], rotation: [{ shift: '', days: 1 }], department: '', notes: '' };
function TemplateModal({ open, onClose, onDone, tpl, templates }) {
  const [run, busy] = useAction(); const [err, setErr] = useState(null); const edit = !!tpl;
  const [f, setF] = useState(() => (tpl ? { name: tpl.name, type: tpl.type, intervals: tpl.intervals.length ? tpl.intervals.map((i) => ({ start: i.start, end: i.end })) : emptyForm.intervals, rotation: tpl.rotation?.length ? tpl.rotation.map((r) => ({ shift: r.shift?._id || '', days: r.days })) : emptyForm.rotation, department: tpl.department || '', notes: tpl.notes || '' } : emptyForm));
  const meta = useGet('/staff/meta'); const rot = f.type === 'Rotating'; const base = (templates || []).filter((t) => t.type !== 'Rotating' && t.active);
  const save = async () => {
    setErr(null); const body = { name: f.name, type: f.type, department: f.department || undefined, notes: f.notes || undefined, ...(rot ? { rotation: f.rotation.map((r) => ({ shift: r.shift || null, days: Number(r.days) })) } : { intervals: f.intervals }) };
    if (edit) delete body.type;
    try { await run(() => (edit ? api.put(`/staff/shifts/templates/${tpl._id}`, body) : api.post('/staff/shifts/templates', body))); toast.success(edit ? 'Shift updated' : 'Shift created'); onDone(); onClose(); } catch (e) { setErr(e); }
  };
  const setIv = (i, k, v) => setF({ ...f, intervals: f.intervals.map((x, j) => (j === i ? { ...x, [k]: v } : x)) }); const setRot = (i, k, v) => setF({ ...f, rotation: f.rotation.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  return (
    <Modal open={open} onClose={onClose} title={edit ? `Edit ${tpl.name}` : 'New shift'} size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save shift</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Name" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Morning – Front Desk" /></Field>
          <Field label="Type" required><Select value={f.type} disabled={edit} onChange={(e) => setF({ ...f, type: e.target.value })}>{(meta.data?.shiftTypes || ['Morning', 'Evening', 'Night', 'Split', 'Custom', 'Rotating']).map((t) => <option key={t}>{t}</option>)}</Select></Field></div>
        {!rot && <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">Working hours {f.type === 'Split' ? '(two or more intervals)' : ''}</p>
          {f.intervals.map((iv, i) => <div key={i} className="flex items-end gap-2"><Field label={i === 0 ? 'Start' : undefined}><Input type="time" value={iv.start} onChange={(e) => setIv(i, 'start', e.target.value)} /></Field><Field label={i === 0 ? 'End' : undefined}><Input type="time" value={iv.end} onChange={(e) => setIv(i, 'end', e.target.value)} /></Field>{f.intervals.length > 1 && <Button size="sm" variant="ghost" onClick={() => setF({ ...f, intervals: f.intervals.filter((_, j) => j !== i) })} aria-label="Remove interval"><Trash2 size={14} /></Button>}</div>)}
          {['Split', 'Custom'].includes(f.type) && <Button size="sm" variant="secondary" onClick={() => setF({ ...f, intervals: [...f.intervals, { start: '', end: '' }] })}><Plus size={13} /> Add interval</Button>}
          <p className="text-xs text-slate-500">If the end time is earlier than the start (e.g. 22:00 → 06:00) the shift ends the next day. Timings are set by the hotel; none are assumed.</p></div>}
        {rot && <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">Rotation cycle</p>
          {f.rotation.map((r, i) => <div key={i} className="flex items-end gap-2"><Field label={i === 0 ? 'Shift' : undefined} className="flex-1"><Select value={r.shift} onChange={(e) => setRot(i, 'shift', e.target.value)}><option value="">Off (no shift)</option>{base.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</Select></Field><Field label={i === 0 ? 'Days' : undefined}><Input type="number" min="1" max="60" className="w-20" value={r.days} onChange={(e) => setRot(i, 'days', e.target.value)} /></Field>{f.rotation.length > 1 && <Button size="sm" variant="ghost" onClick={() => setF({ ...f, rotation: f.rotation.filter((_, j) => j !== i) })} aria-label="Remove step"><Trash2 size={14} /></Button>}</div>)}
          <Button size="sm" variant="secondary" onClick={() => setF({ ...f, rotation: [...f.rotation, { shift: '', days: 1 }] })}><Plus size={13} /> Add step</Button><p className="text-xs text-slate-500">The cycle repeats from the rotation start date chosen when you assign it. No pattern is assumed.</p></div>}
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Department (optional)"><DeptSelect all="Any department" value={f.department} onChange={(v) => setF({ ...f, department: v })} /></Field><Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
        <ConflictList error={err} />
      </div>
    </Modal>
  );
}
function Templates() {
  const can = useCan(); const list = useGet('/staff/shifts/templates', { active: 'all' }); const [modal, setModal] = useState(null); const [run] = useAction();
  const toggle = async (t) => { try { await run(() => api.post(`/staff/shifts/templates/${t._id}/${t.active ? 'deactivate' : 'activate'}`)); list.reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="space-y-3">{can('staff.shift.manage') && <div className="flex justify-end"><Button onClick={() => setModal({})}><Plus size={16} /> New shift</Button></div>}
      <Card pad={false}><Async state={list} empty={<EmptyState icon={CalendarRange} title="No shifts defined yet" text="The hotel has not specified shift timings, so none are pre-loaded. Create Morning, Evening, Night, Split, Custom or Rotating shifts with your own hours." />}>{(rows) => (
        <Table dense rows={rows} columns={[{ header: 'Shift', render: (r) => <div><p className="font-semibold">{r.name}</p>{r.department && <p className="text-xs text-slate-500">{r.department}</p>}</div> }, { header: 'Type', render: (r) => <Badge tone={SHIFT_TYPE_TONE[r.type]}>{r.type}</Badge> },
          { header: 'Timing', render: (r) => (r.type === 'Rotating' ? r.rotation.map((s) => `${s.shift?.name || 'Off'} ×${s.days}`).join(' → ') : <span>{intervalsText(r.intervals)}{r.crossesMidnight && <Badge tone="indigo" className="ml-1">overnight</Badge>}</span>) }, { header: 'Hours', render: (r) => (r.type === 'Rotating' ? '—' : mins(r.scheduledMinutes)) },
          { header: 'Status', render: (r) => <Badge tone={r.active ? 'green' : 'slate'}>{r.active ? 'Active' : 'Inactive'}</Badge> }, { header: '', className: 'text-right', render: (r) => can('staff.shift.manage') && <span className="inline-flex gap-1"><Button size="sm" variant="secondary" onClick={() => setModal({ tpl: r })}>Edit</Button><Button size="sm" variant="ghost" onClick={() => toggle(r)}>{r.active ? 'Deactivate' : 'Activate'}</Button></span> }]} />)}</Async></Card>
      {modal && <TemplateModal key={modal.tpl?._id || 'new'} open onClose={() => setModal(null)} onDone={list.reload} tpl={modal.tpl} templates={list.data} />}
    </div>
  );
}

/* ---------- assignments ---------- */
function AssignModal({ open, onClose, onDone }) {
  const tpl = useGet('/staff/shifts/templates'); const [run, busy] = useAction(); const [err, setErr] = useState(null); const [mode, setMode] = useState('employee');
  const [f, setF] = useState({ shiftId: '', employeeId: '', department: '', fromDate: ymdOf(), toDate: addDaysISO(ymdOf(), 6), anchorDate: '', note: '' }); const shift = (tpl.data || []).find((t) => t._id === f.shiftId); const [warn, setWarn] = useState([]);
  const save = async () => { setErr(null); try { const r = await run(() => api.post('/staff/shifts/assignments', { shiftId: f.shiftId, fromDate: f.fromDate, toDate: f.toDate, ...(mode === 'employee' ? { employeeId: f.employeeId } : { department: f.department }), ...(shift?.type === 'Rotating' && f.anchorDate ? { anchorDate: f.anchorDate } : {}), note: f.note || undefined })); const d = r.data.data; toast.success(`${d.created} assignment${d.created === 1 ? '' : 's'} saved`); if (d.warnings?.length) { setWarn(d.warnings); onDone(); } else { onDone(); onClose(); } } catch (e) { setErr(e); } };
  return (
    <Modal open={open} onClose={onClose} title="Assign shift" size="lg" footer={<><Button variant="secondary" onClick={onClose}>{warn.length ? 'Close' : 'Cancel'}</Button>{!warn.length && <Button loading={busy} onClick={save} disabled={!f.shiftId || (mode === 'employee' ? !f.employeeId : !f.department)}>Assign</Button>}</>}>
      {warn.length ? <div className="space-y-2"><p className="flex items-center gap-1.5 text-sm font-semibold text-amber-700"><AlertTriangle size={16} /> Saved, but please check:</p><ul className="list-disc pl-5 text-sm text-slate-700">{warn.slice(0, 12).map((w, i) => <li key={i}>{w.employeeName}: {w.date} – {w.message}</li>)}</ul></div> : (
        <div className="space-y-3"><Field label="Shift" required><Select value={f.shiftId} onChange={(e) => setF({ ...f, shiftId: e.target.value })}><option value="">Choose shift…</option>{(tpl.data || []).map((t) => <option key={t._id} value={t._id}>{t.name} ({t.type}){t.type !== 'Rotating' ? ` · ${intervalsText(t.intervals)}` : ''}</option>)}</Select></Field>
          <Pills items={[{ key: 'employee', label: 'One employee' }, { key: 'department', label: 'Whole department' }]} value={mode} onChange={setMode} />
          {mode === 'employee' ? <EmployeePicker value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} label="Employee" required /> : <Field label="Department" required hint="Every active employee of the department gets this shift. If anyone clashes, nobody is assigned."><DeptSelect all="Choose department…" value={f.department} onChange={(v) => setF({ ...f, department: v })} /></Field>}
          <div className="grid grid-cols-2 gap-3"><Field label="From"><Input type="date" value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value, toDate: f.toDate < e.target.value ? e.target.value : f.toDate })} /></Field><Field label="To (max 366 days)"><Input type="date" min={f.fromDate} value={f.toDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} /></Field></div>
          {shift?.type === 'Rotating' && <Field label="Rotation start date" hint="The first step of the cycle falls on this date (default: From)."><Input type="date" value={f.anchorDate} onChange={(e) => setF({ ...f, anchorDate: e.target.value })} /></Field>}
          <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field><ConflictList error={err} /></div>)}
    </Modal>
  );
}
function Assignments() {
  const can = useCan(); const [f, setF] = useState({ status: 'Active' }); const list = useGet('/staff/shifts/assignments', { status: f.status === 'all' ? 'all' : undefined }); const [open, setOpen] = useState(false); const [cx, setCx] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const cancel = async (reason) => { setErr(''); try { await run(() => api.post(`/staff/shifts/assignments/${cx._id}/cancel`, { reason })); toast.success('Assignment cancelled'); setCx(null); list.reload(); } catch (e) { setErr(e.message); } };
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><Pills items={[{ key: 'Active', label: 'Active' }, { key: 'all', label: 'Include cancelled' }]} value={f.status} onChange={(v) => setF({ status: v })} />{can('staff.shift.manage') && <Button onClick={() => setOpen(true)}><Plus size={16} /> Assign shift</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={CalendarRange} title="No assignments" text="Assign a shift to an employee or a whole department." />}>{(rows) => (
        <Table dense rows={rows} columns={[{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.employee?.department}</p></div> }, { header: 'Shift', render: (r) => <span>{r.shift?.name} <Badge tone={SHIFT_TYPE_TONE[r.shift?.type]}>{r.shift?.type}</Badge></span> }, { header: 'Dates', render: (r) => `${fmtHotelDate(r.fromDate)} → ${fmtHotelDate(r.toDate)}` },
          { header: 'Status', render: (r) => <Badge tone={r.status === 'Active' ? 'green' : 'slate'}>{r.status}</Badge> }, { header: '', className: 'text-right', render: (r) => r.status === 'Active' && can('staff.shift.manage') && <Button size="sm" variant="ghost" onClick={() => setCx(r)}>Cancel</Button> }]} />)}</Async></Card>
      {open && <AssignModal open onClose={() => setOpen(false)} onDone={list.reload} />}
      <ConfirmDialog open={!!cx} onClose={() => setCx(null)} reason danger busy={busy} error={err} title="Cancel assignment" message={cx ? `${cx.employee?.fullName}: ${cx.shift?.name}, ${fmtHotelDate(cx.fromDate)} → ${fmtHotelDate(cx.toDate)}` : ''} confirmLabel="Cancel assignment" onConfirm={cancel} />
    </div>
  );
}
function Conflicts() {
  const [from, setFrom] = useState(ymdOf()); const [to, setTo] = useState(addDaysISO(ymdOf(), 30)); const [department, setDepartment] = useState(''); const c = useGet('/staff/shifts/conflicts', { from, to, department: department || undefined });
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end gap-2"><Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To (max 93 days)"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field><Field label="Department"><DeptSelect value={department} onChange={setDepartment} /></Field></div>
      <Card pad={false}><Async state={{ ...c, data: c.data?.conflicts }} empty={<EmptyState title="No conflicts" text="No overlapping shifts, weekly-off clashes or shifts during approved leave in this period." />}>{(rows) => <Table dense rows={rows.map((r, i) => ({ ...r, _id: i }))} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.date) }, { header: 'Employee', render: (r) => <span>{r.employeeName} <span className="text-xs text-slate-500">· {r.department}</span></span> }, { header: 'Type', render: (r) => <Badge tone={r.type === 'shift-overlap' ? 'red' : 'amber'}>{r.type}</Badge> }, { header: 'Detail', key: 'message' }]} />}</Async></Card></div>
  );
}
export default function Shifts() {
  const can = useCan(); const [tab, setTab] = useState('schedule');
  const items = [{ key: 'schedule', label: 'Schedule' }, { key: 'types', label: 'Shift types' }, { key: 'assign', label: 'Assignments' }, { key: 'conflicts', label: 'Conflicts' }];
  return (<div className="space-y-4"><PageHeader title="Shifts" subtitle="Morning, Evening, Night, Split, Custom and Rotating - with the hotel's own timings" /><Pills items={items} value={tab} onChange={setTab} />{tab === 'schedule' && <Schedule />}{tab === 'types' && <Templates />}{tab === 'assign' && <Assignments />}{tab === 'conflicts' && <Conflicts />}</div>);
}
