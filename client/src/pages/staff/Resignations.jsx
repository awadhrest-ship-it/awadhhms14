import { useState } from 'react';
import { DoorOpen, Paperclip, Plus } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Drawer, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, Pager, openFile, uploadRaw, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { RES_STATUS_TONE } from '../../utils/constants';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

function NewModal({ open, onClose, onDone, employeeId }) {
  const [run, busy] = useAction(); const [err, setErr] = useState(null); const [f, setF] = useState({ employeeId: employeeId || '', submittedOn: ymdOf(), proposedLastWorkingDate: '', reason: '' });
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/resignations', { ...f, proposedLastWorkingDate: f.proposedLastWorkingDate || undefined, reason: f.reason || undefined })); toast.success('Resignation recorded'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open={open} onClose={onClose} title="Record resignation" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!f.employeeId}>Record</Button></>}>
      <div className="space-y-3">{!employeeId && <EmployeePicker label="Employee" required value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} />}<div className="grid grid-cols-2 gap-3"><Field label="Submitted on"><Input type="date" max={ymdOf()} value={f.submittedOn} onChange={(e) => setF({ ...f, submittedOn: e.target.value })} /></Field><Field label="Proposed last working day"><Input type="date" min={f.submittedOn} value={f.proposedLastWorkingDate} onChange={(e) => setF({ ...f, proposedLastWorkingDate: e.target.value })} /></Field></div><Field label="Reason / notes"><Textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <p className="text-xs text-slate-500">Recording a resignation does <b>not</b> change the employee's status or login. No notice period or clearance procedure is applied.</p><ConflictList error={err} /></div>
    </Modal>
  );
}
function Detail({ id, onClose, onChanged }) {
  const can = useCan(); const r = useGet(id ? `/staff/resignations/${id}` : null); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const [err, setErr] = useState(''); const [rel, setRel] = useState({ date: ymdOf(), note: '', deactivate: false });
  const go = async (kind, note) => { setErr(''); try { await run(() => api.post(`/staff/resignations/${id}/${kind}`, { note: note || undefined })); toast.success('Updated'); setDlg(null); r.reload(); onChanged(); } catch (e) { setErr(e.message); } };
  const relieve = async () => { setErr(''); try { await run(() => api.post(`/staff/resignations/${id}/relieve`, { actualRelievingDate: rel.date, note: rel.note || undefined, deactivateLogin: rel.deactivate || undefined })); toast.success('Employee relieved'); setDlg(null); r.reload(); onChanged(); } catch (e) { setErr(e.message); } };
  const attach = async (file) => { try { await run(() => uploadRaw(`/staff/resignations/${id}/files`, file, { name: file.name })); r.reload(); } catch (e) { toast.error(e.message); } };
  const x = r.data; const mg = can('staff.resignation.manage');
  return (
    <Drawer open={!!id} onClose={onClose} title="Resignation" subtitle={x ? x.employee?.fullName : ''} width="max-w-lg">
      <Async state={r} isEmpty={() => false}>{(d) => (
        <div className="space-y-4 text-sm"><div className="flex gap-2"><Badge tone={RES_STATUS_TONE[d.status]}>{d.status}</Badge><Badge>{d.employee?.department}</Badge></div>
          <dl className="grid grid-cols-2 gap-2"><div><dt className="text-xs text-slate-500">Submitted</dt><dd>{fmtHotelDate(d.submittedOn)}</dd></div><div><dt className="text-xs text-slate-500">Proposed last day</dt><dd>{d.proposedLastWorkingDate ? fmtHotelDate(d.proposedLastWorkingDate) : '—'}</dd></div>{d.actualRelievingDate && <div><dt className="text-xs text-slate-500">Relieved on</dt><dd>{fmtHotelDate(d.actualRelievingDate)}</dd></div>}</dl>{d.reason && <p className="whitespace-pre-wrap text-slate-700">{d.reason}</p>}
          <div><h4 className="mb-1 flex items-center gap-1 text-xs font-bold uppercase text-slate-500"><Paperclip size={12} /> Documents</h4>{d.files?.length ? d.files.map((f) => <button key={f._id} onClick={() => openFile(f._id, f.originalName)} className="mr-2 text-brand-700 underline">{f.name}</button>) : <p className="text-slate-500">None</p>}{mg && <input type="file" accept="application/pdf,image/*" className="mt-2 block text-xs" onChange={(e) => e.target.files[0] && attach(e.target.files[0])} />}</div>
          {mg && <div className="flex flex-wrap gap-2">{d.status === 'Submitted' && <Button size="sm" onClick={() => setDlg({ kind: 'acknowledge' })}>Acknowledge</Button>}{['Submitted', 'Acknowledged'].includes(d.status) && <><Button size="sm" onClick={() => setDlg({ kind: 'accept' })}>Accept</Button><Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'decline', reason: true })}>Decline</Button></>}{['Submitted', 'Acknowledged', 'Accepted'].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: 'withdraw' })}>Mark withdrawn</Button>}{d.status === 'Accepted' && can('staff.resignation.relieve') && <Button size="sm" variant="danger" onClick={() => setDlg({ kind: 'relieve' })}>Confirm relieving…</Button>}</div>}
          {d.decisions && <div><h4 className="text-xs font-bold uppercase text-slate-500">History</h4><ul className="mt-1 space-y-1 text-xs text-slate-600">{d.history.map((h, i) => <li key={i}>{fmtDateTime(h.at)} · {h.action} · {h.byName}{h.note ? ` – ${h.note}` : ''}</li>)}</ul></div>}</div>)}</Async>
      <ConfirmDialog open={!!dlg && dlg.kind !== 'relieve'} onClose={() => setDlg(null)} busy={busy} error={err} reason={dlg?.reason} danger={dlg?.kind === 'decline'} title={dlg ? `${dlg.kind[0].toUpperCase()}${dlg.kind.slice(1)} resignation` : ''} message="Each step is recorded with who and when. It does not change the employee's status or login." confirmLabel="Confirm" onConfirm={(t) => go(dlg.kind, t)} />
      <Modal open={dlg?.kind === 'relieve'} onClose={() => setDlg(null)} title="Confirm relieving" footer={<><Button variant="secondary" onClick={() => setDlg(null)}>Cancel</Button><Button variant="danger" loading={busy} onClick={relieve}>Mark as left</Button></>}>
        <div className="space-y-3"><p className="text-sm text-slate-600">This marks <b>{x?.employee?.fullName}</b> as <b>Left</b>. The application login stays active unless you also choose to deactivate it.</p><Field label="Actual relieving date"><Input type="date" value={rel.date} onChange={(e) => setRel({ ...rel, date: e.target.value })} /></Field><Field label="Note"><Input value={rel.note} onChange={(e) => setRel({ ...rel, note: e.target.value })} /></Field>{can('users.delete') && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rel.deactivate} onChange={(e) => setRel({ ...rel, deactivate: e.target.checked })} /> Also deactivate their login</label>}{err && <p role="alert" className="text-sm text-red-600">{err}</p>}</div></Modal>
    </Drawer>
  );
}
export function ResignationList({ employeeId }) {
  const can = useCan(); const [f, setF] = useState({ status: '', department: '', page: 1 }); const list = useGet('/staff/resignations', { employeeId: employeeId || undefined, status: f.status || undefined, department: f.department || undefined, page: f.page, limit: 25 }); const [open, setOpen] = useState(false); const [sel, setSel] = useState(null);
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div className="flex gap-2"><Select className="w-40" value={f.status} onChange={(e) => up({ status: e.target.value })} aria-label="Status"><option value="">Any status</option>{Object.keys(RES_STATUS_TONE).map((s) => <option key={s}>{s}</option>)}</Select>{!employeeId && can('staff.resignation.view') && <DeptSelect value={f.department} onChange={(v) => up({ department: v })} />}</div>{can('staff.resignation.manage') && <Button onClick={() => setOpen(true)}><Plus size={16} /> Record resignation</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={DoorOpen} title="No resignations" text="Resignation records appear here." />}>{(rows) => (<>
        <Table dense onRow={(r) => setSel(r._id)} rows={rows} columns={[{ header: 'Submitted', render: (r) => fmtHotelDate(r.submittedOn) }, ...(employeeId ? [] : [{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.employee?.department}</p></div> }]), { header: 'Proposed last day', render: (r) => (r.proposedLastWorkingDate ? fmtHotelDate(r.proposedLastWorkingDate) : '—') }, { header: 'Relieved', render: (r) => (r.actualRelievingDate ? fmtHotelDate(r.actualRelievingDate) : '—') }, { header: 'Status', render: (r) => <Badge tone={RES_STATUS_TONE[r.status]}>{r.status}</Badge> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      {open && <NewModal open onClose={() => setOpen(false)} onDone={list.reload} employeeId={employeeId} />}<Detail id={sel} onClose={() => setSel(null)} onChanged={list.reload} />
    </div>
  );
}
export default function Resignations() { return <div className="space-y-4"><PageHeader title="Resignations" subtitle="Recorded and tracked step by step. Nothing changes automatically: relieving an employee is a separate, explicit action" /><ResignationList /></div>; }
