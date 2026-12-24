import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Camera, CheckCircle2, Paperclip, Play, Trash2 } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { AuthImage, PhotoPicker, uploadPhoto } from '../../components/media';
import { BackLink, ConflictList, istIso, openFile, uploadRaw, ymdOf } from '../../components/staff';
import { TaskBadges, DueCell } from './Tasks';
import { fmtDateTime } from '../../utils/format';

function ReassignModal({ task, onClose, onDone }) {
  const ass = useGet('/staff/tasks/assignees', { department: task.department }); const [who, setWho] = useState(''); const [note, setNote] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState(null);
  const save = async () => { setErr(null); try { await run(() => api.post(`/staff/tasks/${task._id}/reassign`, { assigneeId: who, note: note || undefined })); toast.success('Task reassigned'); onDone(); onClose(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title="Reassign task" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!who} onClick={save}>Reassign</Button></>}>
      <div className="space-y-3"><p className="text-sm text-slate-600">The task goes back to “Assigned” for the new person; both are notified.</p><Field label="New assignee"><Select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose…</option>{(ass.data?.assignees || []).filter((a) => a._id !== task.assignee?._id).map((a) => <option key={a._id} value={a._id}>{a.fullName}</option>)}</Select></Field><Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field><ConflictList error={err} /></div>
    </Modal>
  );
}
export default function TaskDetail() {
  const { id } = useParams(); const s = useGet(`/staff/tasks/${id}`); const [run, busy] = useAction(); const [note, setNote] = useState(''); const [dlg, setDlg] = useState(null); const [err, setErr] = useState(''); const [reassign, setReassign] = useState(false); const [subErr, setSubErr] = useState(''); const [ticks, setTicks] = useState({});
  const t = s.data; const act = async (fn, ok) => { try { const r = await run(fn); if (ok) toast.success(ok); s.reload(); return r; } catch (e) { toast.error(e.message); return null; } };
  /* optimistic: the box ticks at once; it is put back only if the server refuses */
  const tick = async (itemId, done) => { setTicks((x) => ({ ...x, [itemId]: done })); try { await api.put(`/staff/tasks/${id}/checklist/${itemId}`, { done }); } catch (e) { setTicks((x) => { const n = { ...x }; delete n[itemId]; return n; }); toast.error(e.response?.data?.message || 'Could not save that step'); } };
  const submit = async () => { setSubErr(''); try { await run(() => api.post(`/staff/tasks/${id}/submit`, { note: note || undefined })); toast.success(t.requiresReview ? 'Submitted for review' : 'Task completed'); setNote(''); s.reload(); } catch (e) { setSubErr(e.message); } };
  const managerAct = async (kind, text) => { setErr(''); try { await run(() => api.post(`/staff/tasks/${id}/${kind}`, kind === 'approve' ? { note: text || undefined } : { reason: text })); toast.success('Updated'); setDlg(null); s.reload(); } catch (e) { setErr(e.message); } };
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Async state={s} isEmpty={() => false}>{(x) => {
        const working = x.isAssignee && x.status === 'In Progress'; const done = x.checklist.filter((c) => c.done).length;
        return (<>
          <PageHeader back={<BackLink to={x.isAssignee && !x.canManage ? '/staff/my-tasks' : '/staff/tasks'} label={x.isAssignee && !x.canManage ? 'My tasks' : 'All tasks'} />} title={x.title} subtitle={`${x.taskNumber} · ${x.department} · assigned by ${x.assignedByName || '—'} to ${x.assignee?.fullName || '—'}`} actions={<TaskBadges t={x} />} />
          <Card><div className="grid gap-3 text-sm sm:grid-cols-3"><div><p className="text-xs text-slate-500">Due</p><DueCell t={x} /></div><div><p className="text-xs text-slate-500">Progress</p><div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand-600" style={{ width: `${x.progress}%` }} /></div><p className="mt-0.5 text-xs text-slate-500">{x.progress}%{x.progressNote ? ` · ${x.progressNote}` : ''}</p></div><div><p className="text-xs text-slate-500">Proof needed</p><p>{x.proofRequired ? 'Photo, note or checklist' : 'Not required'}{x.requiresReview ? ' · manager reviews' : ''}</p></div></div>
            {x.description && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-800">{x.description}</p>}{x.instructions && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><p className="text-xs font-bold uppercase">Instructions</p><p className="whitespace-pre-wrap">{x.instructions}</p></div>}
            {x.status === 'Reopened' && <p className="mt-3 rounded-lg bg-amber-100 p-3 text-sm font-semibold text-amber-900">Sent back: {x.reopenReason}</p>}{x.status === 'Cancelled' && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">Cancelled: {x.cancelReason}</p>}
            {x.supportFiles?.length > 0 && <p className="mt-3 text-sm"><Paperclip size={13} className="mr-1 inline" />{x.supportFiles.map((f) => <button key={f._id} className="mr-2 text-brand-700 underline" onClick={() => openFile(f._id, f.originalName)}>{f.name}</button>)}</p>}</Card>

          {x.checklist.length > 0 && <Card title={`Checklist · ${done}/${x.checklist.length}`}><ul className="divide-y divide-slate-100">{x.checklist.map((c) => <li key={c._id}><label className={`flex min-h-[3rem] items-center gap-3 py-2 ${working ? 'cursor-pointer' : ''}`}><input type="checkbox" className="h-5 w-5" checked={ticks[c._id] ?? c.done} disabled={!working} onChange={(e) => tick(c._id, e.target.checked)} /><span className={`text-sm ${(ticks[c._id] ?? c.done) ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{c.label}</span></label></li>)}</ul></Card>}

          {x.isAssignee && ['Assigned', 'Reopened'].includes(x.status) && <Button size="lg" className="w-full justify-center py-3" loading={busy} onClick={() => act(() => api.post(`/staff/tasks/${id}/start`), 'Task started')}><Play size={18} /> Start task</Button>}
          {working && (
            <Card title="Update progress & submit completion">
              <div className="space-y-4"><Field label={`Progress: ${x.progress}%`}><input type="range" min="0" max="99" step="5" defaultValue={x.progress} className="w-full" onMouseUp={(e) => act(() => api.post(`/staff/tasks/${id}/progress`, { progress: Number(e.target.value) }))} onTouchEnd={(e) => act(() => api.post(`/staff/tasks/${id}/progress`, { progress: Number(e.target.value) }))} aria-label="Progress" /></Field>
                <div><p className="mb-1 text-sm font-semibold text-slate-700">Photos</p><div className="mb-2 grid grid-cols-3 gap-2">{x.proofPhotos.map((p) => <div key={p._id} className="relative"><AuthImage id={p._id} className="h-24 w-full rounded-lg" alt="Proof photo" /><button aria-label="Remove photo" onClick={() => act(() => api.delete(`/staff/tasks/${id}/photos/${p._id}`))} className="absolute right-1 top-1 rounded-full bg-white/90 p-1 text-red-600"><Trash2 size={13} /></button></div>)}</div>
                  <PhotoPicker label="Take / add photo" onPick={async (blob) => { await uploadPhoto(`/staff/tasks/${id}/photos`, blob); s.reload(); }} /></div>
                <Field label="Completion note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was done?" /></Field>
                {subErr && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{subErr}</p>}
                <Button size="lg" className="w-full justify-center py-3" loading={busy} onClick={submit}><CheckCircle2 size={18} /> {x.requiresReview ? 'Submit for review' : 'Mark completed'}</Button><p className="text-xs text-slate-500">Completion is only recorded when you press this button.</p></div>
            </Card>)}
          {x.isAssignee && x.status === 'Submitted' && <p className="rounded-lg bg-violet-50 p-3 text-sm text-violet-900">Submitted. Waiting for your manager to review.</p>}

          {(x.proof?.submittedAt || x.proofPhotos?.length > 0) && !working && (
            <Card title="Completion proof"><div className="space-y-3 text-sm"><p className="text-xs text-slate-500">{x.proof?.submittedAt ? `Submitted by ${x.proof.submittedByName || '—'} · ${fmtDateTime(x.proof.submittedAt)}` : 'In progress'}</p>{x.proof?.note && <div><p className="text-xs font-bold uppercase text-slate-500">Note</p><p className="whitespace-pre-wrap">{x.proof.note}</p></div>}{x.proof?.checklist?.length > 0 && <div><p className="text-xs font-bold uppercase text-slate-500">Checklist result</p><ul>{x.proof.checklist.map((c, i) => <li key={i}>{c.done ? '✓' : '✗'} {c.label}</li>)}</ul></div>}{x.proofPhotos.length > 0 && <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{x.proofPhotos.map((p) => <AuthImage key={p._id} id={p._id} className="h-24 w-full rounded-lg" alt="Proof photo" />)}</div>}</div></Card>)}

          {x.canManage && (
            <Card title="Manager actions"><div className="flex flex-wrap gap-2">
              {x.status === 'Submitted' && <><Button loading={busy} onClick={() => setDlg({ kind: 'approve' })}>Approve completion</Button><Button variant="secondary" onClick={() => setDlg({ kind: 'reopen', reason: true })}>Send back (reopen)</Button></>}
              {x.status === 'Completed' && <Button variant="secondary" onClick={() => setDlg({ kind: 'reopen', reason: true })}>Reopen</Button>}
              {['Assigned', 'In Progress', 'Reopened', 'Submitted'].includes(x.status) && <Button variant="secondary" onClick={() => setReassign(true)}>Reassign</Button>}
              {['Assigned', 'In Progress', 'Reopened', 'Submitted'].includes(x.status) && <Button variant="danger" onClick={() => setDlg({ kind: 'cancel', reason: true })}>Cancel task</Button>}
              {['Assigned', 'In Progress', 'Reopened', 'Submitted'].includes(x.status) && <label className="btn-secondary cursor-pointer gap-1.5"><Paperclip size={14} /> Attach file<input type="file" className="hidden" accept="application/pdf,image/*" onChange={(e) => e.target.files[0] && act(() => uploadRaw(`/staff/tasks/${id}/files`, e.target.files[0], { name: e.target.files[0].name }), 'File attached')} /></label>}</div></Card>)}
          {x.history && <Card title="History"><ul className="space-y-1.5 text-sm">{x.history.map((h, i) => <li key={i} className="flex flex-wrap justify-between gap-1"><span><b className="capitalize">{h.action}</b>{h.note ? ` – ${h.note}` : ''}</span><span className="text-xs text-slate-500">{h.byName} · {fmtDateTime(h.at)}</span></li>)}</ul></Card>}
          {reassign && <ReassignModal task={x} onClose={() => setReassign(false)} onDone={s.reload} />}
          <ConfirmDialog open={!!dlg} onClose={() => setDlg(null)} busy={busy} error={err} reason={dlg?.reason} danger={dlg?.kind === 'cancel'} title={dlg?.kind === 'approve' ? 'Approve completion' : dlg?.kind === 'reopen' ? 'Reopen task' : 'Cancel task'} message={dlg?.kind === 'approve' ? 'The task will be marked completed.' : dlg?.kind === 'reopen' ? 'The assignee is told to rework it.' : 'The assignee is notified.'} confirmLabel="Confirm" onConfirm={(t) => managerAct(dlg.kind, t)} />
        </>);
      }}</Async>
    </div>
  );
}
