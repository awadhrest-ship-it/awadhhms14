import { useState } from 'react';
import { Paperclip, Plus, TriangleAlert } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Drawer, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, Pager, openFile, uploadRaw, useStaffMeta, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

const ACK = { Pending: 'amber', Acknowledged: 'green', Refused: 'red' };
function NewModal({ open, onClose, onDone, employeeId }) {
  const meta = useStaffMeta(); const cats = meta.data?.settings?.warnings?.categories || []; const [run, busy] = useAction(); const [err, setErr] = useState(null); const [f, setF] = useState({ employeeId: employeeId || '', warningDate: ymdOf(), category: '', description: '', reason: '' });
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/warnings', { ...f, category: f.category || cats[0], reason: f.reason || undefined })); toast.success('Warning recorded'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open={open} onClose={onClose} title="Record warning" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!f.employeeId || f.description.trim().length < 3}>Record</Button></>}>
      <div className="space-y-3">{!employeeId && <EmployeePicker label="Employee" required value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} />}<div className="grid grid-cols-2 gap-3"><Field label="Warning date"><Input type="date" max={ymdOf()} value={f.warningDate} onChange={(e) => setF({ ...f, warningDate: e.target.value })} /></Field><Field label="Category"><Select value={f.category || cats[0] || ''} onChange={(e) => setF({ ...f, category: e.target.value })}>{cats.map((c) => <option key={c}>{c}</option>)}</Select></Field></div>
        <Field label="Description" required><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field><Field label="Reason"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field><p className="text-xs text-slate-500">The employee is notified and can acknowledge and respond. No disciplinary procedure or automatic action is applied.</p><ConflictList error={err} /></div>
    </Modal>
  );
}
function Detail({ id, onClose, onChanged }) {
  const can = useCan(); const w = useGet(id ? `/staff/warnings/${id}` : null); const [run, busy] = useAction(); const [dlg, setDlg] = useState(false); const [resp, setResp] = useState(''); const [err, setErr] = useState('');
  const d = w.data; const manage = can('staff.warning.manage');
  const ack = async (status) => { try { await run(() => api.post(`/staff/warnings/${id}/acknowledge`, { status, response: resp || undefined })); toast.success('Recorded'); w.reload(); onChanged(); } catch (e) { toast.error(e.message); } };
  const attach = async (file) => { try { await run(() => uploadRaw(`/staff/warnings/${id}/files`, file, { name: file.name })); w.reload(); } catch (e) { toast.error(e.message); } };
  const withdraw = async (reason) => { setErr(''); try { await run(() => api.post(`/staff/warnings/${id}/withdraw`, { reason })); setDlg(false); w.reload(); onChanged(); } catch (e) { setErr(e.message); } };
  return (
    <Drawer open={!!id} onClose={onClose} title="Warning" subtitle={d ? `${d.employee?.fullName} · ${fmtHotelDate(d.warningDate)}` : ''} width="max-w-lg">
      <Async state={w} isEmpty={() => false}>{(x) => (
        <div className="space-y-4 text-sm"><div className="flex flex-wrap gap-2"><Badge tone="amber">{x.category}</Badge><Badge tone={x.status === 'Withdrawn' ? 'slate' : 'red'}>{x.status}</Badge><Badge tone={ACK[x.acknowledgement?.status]}>Acknowledgement: {x.acknowledgement?.status}</Badge></div>
          <div><h4 className="text-xs font-bold uppercase text-slate-500">Description</h4><p className="whitespace-pre-wrap">{x.description}</p></div>{x.reason && <div><h4 className="text-xs font-bold uppercase text-slate-500">Reason</h4><p>{x.reason}</p></div>}<p className="text-xs text-slate-500">Issued by {x.issuedByName}</p>
          {x.employeeResponse && <div className="rounded-lg bg-slate-50 p-3"><h4 className="text-xs font-bold uppercase text-slate-500">Employee response</h4><p className="whitespace-pre-wrap">{x.employeeResponse}</p></div>}
          <div><h4 className="mb-1 flex items-center gap-1 text-xs font-bold uppercase text-slate-500"><Paperclip size={12} /> Attachments</h4>{x.files?.length ? x.files.map((f) => <button key={f._id} onClick={() => openFile(f._id, f.originalName)} className="mr-2 text-brand-700 underline">{f.name}</button>) : <p className="text-slate-500">None</p>}{manage && x.status === 'Issued' && <label className="mt-2 block"><input type="file" accept="application/pdf,image/*" className="text-xs" onChange={(e) => e.target.files[0] && attach(e.target.files[0])} /></label>}</div>
          {x.acknowledgement?.status === 'Pending' && x.status === 'Issued' && <div className="space-y-2 rounded-lg border border-slate-200 p-3"><Field label="Response (optional)"><Textarea value={resp} onChange={(e) => setResp(e.target.value)} /></Field><div className="flex gap-2"><Button size="sm" loading={busy} onClick={() => ack('Acknowledged')}>{x.isSelf === false || manage ? 'Record acknowledged' : 'Acknowledge'}</Button><Button size="sm" variant="secondary" onClick={() => ack('Refused')}>{manage ? 'Record refused' : 'Refuse to sign'}</Button></div></div>}
          {manage && x.status === 'Issued' && <Button variant="secondary" size="sm" onClick={() => setDlg(true)}>Withdraw warning</Button>}
          {x.history && <div><h4 className="text-xs font-bold uppercase text-slate-500">History</h4><ul className="mt-1 space-y-1 text-xs text-slate-600">{x.history.map((h, i) => <li key={i}>{fmtDateTime(h.at)} · {h.action} · {h.byName}{h.note ? ` – ${h.note}` : ''}</li>)}</ul></div>}</div>)}</Async>
      <ConfirmDialog open={dlg} onClose={() => setDlg(false)} reason danger busy={busy} error={err} title="Withdraw warning" message="The record is kept but marked withdrawn." confirmLabel="Withdraw" onConfirm={withdraw} />
    </Drawer>
  );
}
export function WarningList({ employeeId }) {
  const can = useCan(); const [f, setF] = useState({ category: '', status: '', department: '', page: 1 }); const list = useGet('/staff/warnings', { employeeId: employeeId || undefined, category: f.category || undefined, status: f.status || undefined, department: f.department || undefined, page: f.page, limit: 25 }); const [open, setOpen] = useState(false); const [sel, setSel] = useState(null); const meta = useStaffMeta();
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div className="flex flex-wrap gap-2"><Select className="w-40" value={f.category} onChange={(e) => up({ category: e.target.value })} aria-label="Category"><option value="">Any category</option>{(meta.data?.settings?.warnings?.categories || []).map((c) => <option key={c}>{c}</option>)}</Select><Select className="w-36" value={f.status} onChange={(e) => up({ status: e.target.value })} aria-label="Status"><option value="">Any status</option><option>Issued</option><option>Withdrawn</option></Select>{!employeeId && can('staff.warning.view') && <DeptSelect value={f.department} onChange={(v) => up({ department: v })} />}</div>{can('staff.warning.manage') && <Button onClick={() => setOpen(true)}><Plus size={16} /> Record warning</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={TriangleAlert} title="No warnings" text="Warnings on file appear here." />}>{(rows) => (<>
        <Table dense onRow={(r) => setSel(r._id)} rows={rows} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.warningDate) }, ...(employeeId ? [] : [{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.department}</p></div> }]), { header: 'Category', key: 'category' }, { header: 'Description', render: (r) => <span className="line-clamp-1 text-sm text-slate-600">{r.description}</span>, className: 'hidden md:table-cell' }, { header: 'Acknowledged', render: (r) => <Badge tone={ACK[r.acknowledgement?.status]}>{r.acknowledgement?.status}</Badge> }, { header: 'Status', render: (r) => <Badge tone={r.status === 'Withdrawn' ? 'slate' : 'red'}>{r.status}</Badge> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      {open && <NewModal open onClose={() => setOpen(false)} onDone={list.reload} employeeId={employeeId} />}<Detail id={sel} onClose={() => setSel(null)} onChanged={list.reload} />
    </div>
  );
}
export default function Warnings() { return <div className="space-y-4"><PageHeader title="Warnings" subtitle="Access-controlled records. Employees see only their own and can acknowledge and respond" /><WarningList /></div>; }
