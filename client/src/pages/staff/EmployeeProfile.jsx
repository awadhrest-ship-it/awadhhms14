import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Camera, FileText, Pencil, Plus, UserCog } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Avatar, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Tabs } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { AuthImage, shrinkImage } from '../../components/media';
import { BackLink, ConflictList, openFile, uploadRaw, useStaffMeta } from '../../components/staff';
import { useCan } from '../../store/auth';
import { EMP_STATUS_TONE } from '../../utils/constants';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';
import { AttendanceHistory } from './Attendance';
import { LeaveList } from './Leave';
import { EmployeeSchedule } from './Shifts';
import { WeeklyOffList } from './WeeklyOffs';
import { SalaryPanel } from './Salary';
import { PerformanceList } from './Performance';
import { WarningList } from './Warnings';
import { TrainingList } from './Training';
import { ResignationList } from './Resignations';
import { TaskList } from './Tasks';

const Row = ({ label, children }) => (children ? <div><dt className="text-xs text-slate-500">{label}</dt><dd className="text-sm text-slate-900">{children}</dd></div> : null);

function Documents({ id }) {
  const can = useCan(); const meta = useStaffMeta(); const docs = useGet(`/staff/employees/${id}/documents`); const [open, setOpen] = useState(false); const [arch, setArch] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState(null); const [aerr, setAerr] = useState('');
  const [f, setF] = useState({ type: '', name: '', file: null }); const types = meta.data?.settings?.documents?.types || [];
  const upload = async () => { setErr(null); try { await run(() => uploadRaw(`/staff/employees/${id}/documents`, f.file, { type: f.type || types[0], name: f.name || f.file.name })); toast.success('Document uploaded'); setOpen(false); setF({ type: '', name: '', file: null }); docs.reload(); } catch (e) { setErr(e); } };
  const archive = async (reason) => { setAerr(''); try { await run(() => api.post(`/staff/employees/${id}/documents/${arch._id}/archive`, { reason })); toast.success('Document archived'); setArch(null); docs.reload(); } catch (e) { setAerr(e.message); } };
  return (
    <div className="space-y-3">{can('staff.document.manage') && <div className="flex justify-end"><Button onClick={() => setOpen(true)}><Plus size={16} /> Upload document</Button></div>}
      <Card pad={false}><Async state={docs} empty={<EmptyState icon={FileText} title="No documents" text="ID proofs, contracts and certificates uploaded here are private to people with document access." />}>{(rows) => <Table dense rows={rows} columns={[{ header: 'Document', render: (r) => <button className="text-left font-semibold text-brand-700 hover:underline" onClick={() => openFile(r._id, r.originalName || r.name).catch((e) => toast.error(e.message))}>{r.name}</button> }, { header: 'Type', key: 'type' }, { header: 'Uploaded', render: (r) => fmtDateTime(r.uploadedAt) }, { header: 'Size', render: (r) => `${Math.max(1, Math.round(r.size / 1024))} KB`, className: 'hidden sm:table-cell' }, { header: '', className: 'text-right', render: (r) => can('staff.document.manage') && <Button size="sm" variant="ghost" onClick={() => setArch(r)}>Archive</Button> }]} />}</Async></Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Upload document" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!f.file} onClick={upload}>Upload</Button></>}><div className="space-y-3"><Field label="Type"><Select value={f.type || types[0] || ''} onChange={(e) => setF({ ...f, type: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</Select></Field><Field label="Document name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Defaults to the file name" /></Field><Field label="File" hint="PDF or image, stored privately - never public."><input type="file" accept="application/pdf,image/*" className="text-sm" onChange={async (e) => { const file = e.target.files[0]; setF({ ...f, file: file ? await shrinkImage(file) : null, name: f.name || file?.name || '' }); }} /></Field><ConflictList error={err} /></div></Modal>
      <ConfirmDialog open={!!arch} onClose={() => setArch(null)} reason danger busy={busy} error={aerr} title="Archive document" message={arch ? `“${arch.name}” will be hidden from the list but kept on record.` : ''} confirmLabel="Archive" onConfirm={archive} />
    </div>
  );
}
function StatusDialog({ emp, onClose, onDone }) {
  const can = useCan(); const [run, busy] = useAction(); const [f, setF] = useState({ status: emp.employmentStatus === 'Active' ? 'Inactive' : 'Active', note: '', leftOn: '', deactivateLogin: false }); const [err, setErr] = useState(null);
  const save = async () => { setErr(null); try { await run(() => api.post(`/staff/employees/${emp._id}/status`, { status: f.status, note: f.note || undefined, leftOn: f.status === 'Left' && f.leftOn ? f.leftOn : undefined, deactivateLogin: f.deactivateLogin || undefined })); toast.success('Employment status updated'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title="Change employment status" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3"><Field label="New status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['Active', 'Inactive', 'Left'].filter((s) => s !== emp.employmentStatus).map((s) => <option key={s}>{s}</option>)}</Select></Field>{f.status === 'Left' && <Field label="Date left"><Input type="date" value={f.leftOn} onChange={(e) => setF({ ...f, leftOn: e.target.value })} /></Field>}<Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {emp.user && f.status !== 'Active' && can('users.delete') && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.deactivateLogin} onChange={(e) => setF({ ...f, deactivateLogin: e.target.checked })} /> Also deactivate their application login</label>}<p className="text-xs text-slate-500">Changing the status does not touch the login unless you tick the box above.</p><ConflictList error={err} /></div>
    </Modal>
  );
}
export default function EmployeeProfile() {
  const { id } = useParams(); const nav = useNavigate(); const can = useCan(); const [sp, setSp] = useSearchParams(); const tab = sp.get('tab') || 'overview'; const setTab = (t) => setSp({ tab: t }, { replace: true });
  const s = useGet(`/staff/employees/${id}`); const op = useGet(`/staff/employees/${id}/operational`); const [status, setStatus] = useState(false); const photoRef = useRef(null); const [run] = useAction();
  const e = s.data; const mgr = !!e && !e.isSelf || can('staff.employee.view');
  const photo = async (file) => { try { await run(() => uploadRaw(`/staff/employees/${id}/photo`, file)); toast.success('Photo updated'); s.reload(); } catch (x) { toast.error(x.message); } };
  const tabs = e ? [{ key: 'overview', label: 'Overview' }, can('staff.document.view') && { key: 'documents', label: 'Documents' }, can('staff.shift.view') && { key: 'shifts', label: 'Shifts & weekly off' }, can('staff.attendance.view') && { key: 'attendance', label: 'Attendance' }, can('staff.leave.view') && { key: 'leave', label: 'Leave' },
    can('staff.salary.view') && { key: 'salary', label: 'Salary' }, can('staff.performance.view') && { key: 'performance', label: 'Performance' }, can('staff.warning.view') && { key: 'warnings', label: 'Warnings' }, can('staff.training.view') && { key: 'training', label: 'Training' }, can('staff.resignation.view') && { key: 'resignation', label: 'Resignation' }, can('staff.task.view', 'staff.task.assign') && { key: 'tasks', label: 'Tasks' }, e.history && { key: 'history', label: 'Record history' }].filter(Boolean) : [];
  return (
    <div className="space-y-4">
      <Async state={s} isEmpty={() => false}>{(x) => (<>
        <PageHeader back={<BackLink to={x.isSelf && !can('staff.employee.view') ? '/staff/my' : '/staff/employees'} label={x.isSelf && !can('staff.employee.view') ? 'My space' : 'Employees'} />} title={x.fullName} subtitle={`${x.employeeCode} · ${x.department}${x.designation ? ` · ${x.designation}` : ''}`}
          actions={<>{can('staff.employee.edit') && <><input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={async (ev) => { const f = ev.target.files[0]; ev.target.value = ''; if (f) photo(await shrinkImage(f)); }} /><Button variant="secondary" onClick={() => photoRef.current?.click()}><Camera size={15} /> Photo</Button><Button variant="secondary" onClick={() => nav(`/staff/employees/${id}/edit`)}><Pencil size={15} /> Edit</Button></>}{can('staff.employee.status') && <Button variant="secondary" onClick={() => setStatus(true)}><UserCog size={15} /> Status</Button>}</>} />
        <Card><div className="flex flex-wrap items-center gap-4">{x.photo ? <AuthImage id={x.photo} alt={x.fullName} className="h-20 w-20 rounded-full" /> : <Avatar name={x.fullName} size={80} />}<div className="flex flex-wrap gap-2"><Badge tone={EMP_STATUS_TONE[x.employmentStatus]}>{x.employmentStatus}</Badge>{x.role?.name && <Badge tone="indigo">{x.role.name}</Badge>}{x.user ? <Badge tone={x.user.active ? 'green' : 'red'}>Login {x.user.active ? 'active' : 'disabled'}</Badge> : <Badge>No login</Badge>}{x.employmentStatus === 'Left' && x.leftOn && <Badge tone="slate">Left {fmtHotelDate(x.leftOn)}</Badge>}</div></div></Card>
        <Tabs items={tabs} value={tabs.some((t) => t.key === tab) ? tab : 'overview'} onChange={setTab} />
        {(tab === 'overview' || !tabs.some((t) => t.key === tab)) && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Contact"><dl className="grid gap-3 sm:grid-cols-2"><Row label="Phone">{x.phone}</Row><Row label="Email">{x.email}</Row><Row label="Address">{x.address && [x.address.line1, x.address.line2, x.address.city, x.address.state, x.address.pincode].filter(Boolean).join(', ')}</Row><Row label="Date of birth">{x.dateOfBirth && fmtHotelDate(x.dateOfBirth)}</Row><Row label="Gender">{x.gender}</Row></dl></Card>
            <Card title="Employment"><dl className="grid gap-3 sm:grid-cols-2"><Row label="Department">{x.department}</Row><Row label="Designation">{x.designation}</Row><Row label="Role">{x.role?.name}</Row><Row label="Date of joining">{x.dateOfJoining && fmtHotelDate(x.dateOfJoining)}</Row><Row label="Employment type">{x.employmentType}</Row><Row label="Login">{x.user ? x.user.email : 'No application login'}</Row><Row label="Device ID(s)">{x.biometricIds?.join(', ')}</Row></dl></Card>
            {(x.emergencyContact?.name || x.emergencyContact?.phone) && <Card title="Emergency contact"><dl className="grid gap-3 sm:grid-cols-3"><Row label="Name">{x.emergencyContact.name}</Row><Row label="Relation">{x.emergencyContact.relation}</Row><Row label="Phone">{x.emergencyContact.phone}</Row></dl></Card>}
            {op.data?.linked && <Card title="Open work in other modules"><p className="text-sm text-slate-700">Housekeeping tasks: <b>{op.data.openHousekeepingTasks}</b> · Maintenance repairs: <b>{op.data.openMaintenanceRepairs}</b></p><p className="mt-1 text-xs text-slate-500">Read-only. Those work-flows keep running in Housekeeping and Maintenance.</p></Card>}
            {x.notes && <Card title="Notes" className="lg:col-span-2"><p className="whitespace-pre-wrap text-sm">{x.notes}</p></Card>}
          </div>)}
        {tab === 'documents' && <Documents id={id} />}{tab === 'shifts' && <div className="space-y-4"><EmployeeSchedule employeeId={id} /><WeeklyOffList employeeId={id} /></div>}{tab === 'attendance' && <AttendanceHistory employeeId={id} />}{tab === 'leave' && <LeaveList employeeId={id} />}
        {tab === 'salary' && <SalaryPanel employeeId={id} />}{tab === 'performance' && <PerformanceList employeeId={id} />}{tab === 'warnings' && <WarningList employeeId={id} />}{tab === 'training' && <TrainingList employeeId={id} />}{tab === 'resignation' && <ResignationList employeeId={id} />}{tab === 'tasks' && <TaskList employeeId={id} />}
        {tab === 'history' && x.history && <Card title="Record history" pad={false}><Table dense rows={[...x.history].reverse().map((h, i) => ({ ...h, _id: i }))} columns={[{ header: 'When', render: (h) => fmtDateTime(h.at) }, { header: 'By', key: 'byName' }, { header: 'Action', render: (h) => <span className="capitalize">{h.action}</span> }, { header: 'Details', render: (h) => <span className="text-xs text-slate-600">{h.changes ? Object.entries(h.changes).map(([k, v]) => `${k}: ${typeof v === 'object' && v && 'from' in v ? `${JSON.stringify(v.from)} → ${JSON.stringify(v.to)}` : JSON.stringify(v)}`).join('; ') : h.note || ''}</span> }]} /></Card>}
        {status && <StatusDialog emp={x} onClose={() => setStatus(false)} onDone={s.reload} />}</>)}</Async>
    </div>
  );
}
