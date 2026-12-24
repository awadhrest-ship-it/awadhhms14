import { useState } from 'react';
import { GraduationCap, Paperclip, Plus } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { Drawer, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, Pager, openFile, uploadRaw, useStaffMeta, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { fmtHotelDate } from '../../utils/format';

const T_TONE = { Planned: 'blue', Completed: 'green', Cancelled: 'slate' }; const P_TONE = { Enrolled: 'blue', Completed: 'green', 'Not Completed': 'red' };
function NewModal({ open, onClose, onDone }) {
  const meta = useStaffMeta(); const [run, busy] = useAction(); const [err, setErr] = useState(null); const [dept, setDept] = useState(''); const emps = useGet('/staff/employees', { department: dept || undefined, status: 'Active', limit: 100 });
  const [f, setF] = useState({ title: '', category: '', trainer: '', trainingDate: ymdOf(), endDate: '', description: '', notes: '', employeeIds: [] });
  const tog = (id) => setF((x) => ({ ...x, employeeIds: x.employeeIds.includes(id) ? x.employeeIds.filter((i) => i !== id) : [...x.employeeIds, id] }));
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/training', { ...f, category: f.category || undefined, trainer: f.trainer || undefined, endDate: f.endDate || undefined, description: f.description || undefined, notes: f.notes || undefined })); toast.success('Training scheduled'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open={open} onClose={onClose} size="lg" title="New training" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={f.title.trim().length < 2}>Save</Button></>}>
      <div className="space-y-3"><div className="grid gap-3 sm:grid-cols-2"><Field label="Title" required><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field><Field label="Category"><Input list="train-cats" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /><datalist id="train-cats">{(meta.data?.settings?.training?.categories || []).map((c) => <option key={c} value={c} />)}</datalist></Field><Field label="Trainer / instructor"><Input value={f.trainer} onChange={(e) => setF({ ...f, trainer: e.target.value })} /></Field><div className="grid grid-cols-2 gap-2"><Field label="Date"><Input type="date" value={f.trainingDate} onChange={(e) => setF({ ...f, trainingDate: e.target.value })} /></Field><Field label="Until (optional)"><Input type="date" min={f.trainingDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field></div></div>
        <Field label="Description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div><div className="mb-1 flex items-center justify-between"><p className="text-sm font-semibold text-slate-700">Participants ({f.employeeIds.length})</p><DeptSelect value={dept} onChange={setDept} className="w-44" /></div><div className="scroll-thin max-h-44 overflow-y-auto rounded-lg border border-slate-200 p-2">{(emps.data || []).map((e) => <label key={e._id} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" checked={f.employeeIds.includes(e._id)} onChange={() => tog(e._id)} />{e.fullName} <span className="text-xs text-slate-500">{e.department}</span></label>)}{emps.data?.length === 0 && <p className="text-sm text-slate-500">No employees.</p>}</div></div><ConflictList error={err} /></div>
    </Modal>
  );
}
function Detail({ id, onClose, onChanged }) {
  const can = useCan(); const t = useGet(id ? `/staff/training/${id}` : null); const [run, busy] = useAction(); const manage = can('staff.training.manage');
  const part = async (emp, status) => { try { await run(() => api.put(`/staff/training/${id}/participants/${emp}`, { status })); t.reload(); onChanged(); } catch (e) { toast.error(e.message); } };
  const setStatus = async (status) => { try { await run(() => api.put(`/staff/training/${id}`, { status })); t.reload(); onChanged(); } catch (e) { toast.error(e.message); } };
  const cert = async (emp, file) => { try { await run(() => uploadRaw(`/staff/training/${id}/files`, file, { employeeId: emp, name: `Certificate – ${file.name}` })); toast.success('Certificate attached'); t.reload(); } catch (e) { toast.error(e.message); } };
  return (
    <Drawer open={!!id} onClose={onClose} title={t.data?.title || 'Training'} subtitle={t.data ? `${fmtHotelDate(t.data.trainingDate)}${t.data.trainer ? ` · ${t.data.trainer}` : ''}` : ''} width="max-w-lg">
      <Async state={t} isEmpty={() => false}>{(x) => (
        <div className="space-y-4 text-sm"><div className="flex gap-2"><Badge tone={T_TONE[x.status]}>{x.status}</Badge>{x.category && <Badge>{x.category}</Badge>}</div>{x.description && <p className="whitespace-pre-wrap text-slate-700">{x.description}</p>}
          {manage && x.status === 'Planned' && <div className="flex gap-2"><Button size="sm" loading={busy} onClick={() => setStatus('Completed')}>Mark training completed</Button><Button size="sm" variant="secondary" onClick={() => setStatus('Cancelled')}>Cancel training</Button></div>}
          <div><h4 className="mb-1 text-xs font-bold uppercase text-slate-500">Participants</h4><ul className="divide-y divide-slate-100">{x.participants.map((p) => <li key={p.employee._id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{p.employee.fullName} <span className="text-xs text-slate-500">· {p.employee.department}</span>{p.completedOn && <span className="ml-1 text-xs text-green-700">completed {fmtHotelDate(p.completedOn)}</span>}</span><span className="flex items-center gap-1"><Badge tone={P_TONE[p.status]}>{p.status}</Badge>{manage && <><Button size="sm" variant="secondary" onClick={() => part(p.employee._id, 'Completed')}>Completed</Button><Button size="sm" variant="ghost" onClick={() => part(p.employee._id, 'Not Completed')}>Not completed</Button><label className="cursor-pointer text-brand-700" title="Attach certificate"><Paperclip size={15} /><input type="file" className="hidden" accept="application/pdf,image/*" onChange={(e) => e.target.files[0] && cert(p.employee._id, e.target.files[0])} /></label></>}</span></li>)}</ul></div>
          {x.files?.length > 0 && <div><h4 className="text-xs font-bold uppercase text-slate-500">Certificates & documents</h4>{x.files.map((f) => <button key={f._id} onClick={() => openFile(f._id, f.originalName)} className="mr-2 text-brand-700 underline">{f.name}</button>)}</div>}</div>)}</Async>
    </Drawer>
  );
}
export function TrainingList({ employeeId }) {
  const can = useCan(); const [f, setF] = useState({ status: '', department: '', upcoming: false, page: 1 }); const list = useGet('/staff/training', { employeeId: employeeId || undefined, status: f.status || undefined, department: f.department || undefined, upcoming: f.upcoming ? 'true' : undefined, page: f.page, limit: 25 }); const [open, setOpen] = useState(false); const [sel, setSel] = useState(null);
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div className="flex flex-wrap items-center gap-2"><Select className="w-36" value={f.status} onChange={(e) => up({ status: e.target.value })} aria-label="Status"><option value="">Any status</option>{Object.keys(T_TONE).map((s) => <option key={s}>{s}</option>)}</Select>{!employeeId && can('staff.training.view') && <DeptSelect value={f.department} onChange={(v) => up({ department: v })} />}<label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.upcoming} onChange={(e) => up({ upcoming: e.target.checked })} /> Upcoming only</label></div>{can('staff.training.manage') && <Button onClick={() => setOpen(true)}><Plus size={16} /> New training</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={GraduationCap} title="No training records" text="Trainings you schedule or complete appear here." />}>{(rows) => (<>
        <Table dense onRow={(r) => setSel(r._id)} rows={rows} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.trainingDate) }, { header: 'Training', render: (r) => <div><p className="font-semibold">{r.title}</p><p className="text-xs text-slate-500">{[r.category, r.trainer].filter(Boolean).join(' · ')}</p></div> }, { header: 'Participants', render: (r) => <span className="text-sm">{employeeId ? (r.participants[0] && <Badge tone={P_TONE[r.participants[0].status]}>{r.participants[0].status}</Badge>) : `${r.participants.filter((p) => p.status === 'Completed').length}/${r.participants.length} completed`}</span> }, { header: 'Status', render: (r) => <Badge tone={T_TONE[r.status]}>{r.status}</Badge> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      {open && <NewModal open onClose={() => setOpen(false)} onDone={list.reload} />}<Detail id={sel} onClose={() => setSel(null)} onChanged={list.reload} />
    </div>
  );
}
export default function Training() { return <div className="space-y-4"><PageHeader title="Training" subtitle="Scheduled and completed training, with certificates. No programmes are mandatory" /><TrainingList /></div>; }
