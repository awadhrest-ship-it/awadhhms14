import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, BedDouble, CheckCircle2, Cpu, Play, RotateCcw, Send, ShieldCheck, UserPlus, Wrench, XCircle } from 'lucide-react';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select, Textarea, cx } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { AuthImage, PhotoPicker, uploadPhoto } from '../../components/media';
import { BackLink, IssuePriority, IssueStatus, TechPicker, UrgentBadge, newKey } from '../../components/maintenance';
import { RoomStatusBadge } from '../../components/ui';
import { fmtDateTime, money } from '../../utils/format';

const Row = ({ k, children }) => <div className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm last:border-0"><span className="text-slate-500">{k}</span><span className="text-right font-medium text-slate-800">{children}</span></div>;
const rupees = (minor) => money((minor || 0) / 100);

function Photos({ d, reload }) {
  const a = d.actions;
  const up = (kind) => async (blob) => { await uploadPhoto(`/maintenance/issues/${d._id}/photos`, blob, { kind }); toast.success('Photo added'); reload(); };
  const groups = [['fault', 'Reported fault', a.faultPhoto], ['before', 'Before repair', a.photos], ['after', 'After repair', a.photos]];
  return (<Card title="Photos" badge={<span className="text-xs text-slate-400">{d.photos.length}/20</span>}>
    {groups.map(([k, label, can]) => { const list = d.photos.filter((p) => p.kind === k); if (!list.length && !can) return null; return (
      <div key={k} className="mb-4 last:mb-0"><p className="label">{label}</p>
        <div className="flex flex-wrap gap-2">{list.map((p) => <div key={p._id}><AuthImage id={p._id} alt={`${label} photo`} className="h-24 w-24 rounded-lg" /><p className="mt-0.5 w-24 truncate text-[10px] text-slate-400">{p.uploadedBy?.name}</p></div>)}{!list.length && <p className="text-sm text-slate-400">None yet</p>}</div>
        {can && <PhotoPicker className="mt-2" label={`Add ${k === 'fault' ? 'fault' : k} photo`} onPick={up(k)} />}</div>); })}
    {!d.photos.length && !a.faultPhoto && !a.photos && <p className="text-sm text-slate-400">No photos.</p>}
  </Card>);
}

function Parts({ d, reload }) {
  const a = d.actions; const pick = useGet(a.work ? '/maintenance/parts/pick' : null, null, [d.status]); const [f, setF] = useState({ item: '', quantity: '', unit: '' }); const [key, setKey] = useState(newKey); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const item = (pick.data || []).find((x) => x._id === f.item);
  const submit = async () => { setErr(''); try { await run(() => api.post(`/maintenance/issues/${d._id}/parts`, { item: f.item, quantity: Number(f.quantity), unit: f.unit || undefined }, { headers: { 'Idempotency-Key': key } })); toast.success('Spare part recorded and deducted from Maintenance stock'); setF({ item: '', quantity: '', unit: '' }); setKey(newKey()); reload(); pick.reload(); } catch (e) { setErr(e.message); } };
  return (<Card title="Spare parts used" badge={<Badge>Maintenance stock</Badge>}>
    {!d.parts.filter((p) => p.status === 'Posted').length ? <p className="text-sm text-slate-400">No spare parts used.</p> :
      <ul className="divide-y divide-slate-100 text-sm">{d.parts.filter((p) => p.status === 'Posted').map((p) => <li key={p._id} className="flex justify-between py-2"><span><b>{p.itemName}</b><br /><span className="text-xs text-slate-400">{p.usedByName} · {fmtDateTime(p.at)} · {p.movementNumber}</span></span><b>{p.quantity} {p.unit}</b></li>)}</ul>}
    {a.work && <div className="mt-4 rounded-xl bg-slate-50 p-3"><p className="label">Use a spare part</p>
      <Async state={pick} empty={<p className="text-sm text-slate-500">No maintenance parts exist in Inventory yet. Ask Stores to add items to the “Maintenance parts” category.</p>}>
        {() => (<div className="grid gap-2 sm:grid-cols-[1fr_90px_90px_auto]">
          <Select value={f.item} onChange={(e) => setF({ ...f, item: e.target.value, unit: '' })} aria-label="Part"><option value="">Choose a part…</option>{pick.data.map((p) => <option key={p._id} value={p._id}>{p.name} — {p.onHand} {p.baseUnit} on hand</option>)}</Select>
          <Input type="number" inputMode="decimal" min="0" step="any" placeholder="Qty" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} aria-label="Quantity" />
          <Input placeholder={item?.usageUnit || 'unit'} value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} aria-label="Unit" />
          <Button loading={busy} disabled={!f.item || !(Number(f.quantity) > 0)} onClick={submit}>Use</Button></div>)}
      </Async>
      {item && <p className="mt-2 text-xs text-slate-500">On the Maintenance shelf: <b>{item.onHand} {item.baseUnit}</b>. If there is not enough, the system refuses; it never creates stock.</p>}
      {err && <p className="mt-2 text-sm text-red-600" role="alert">{err}</p>}</div>}
  </Card>);
}

function Cost({ d, reload }) {
  const [amount, setAmount] = useState(''); const [desc, setDesc] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const save = async () => { setErr(''); try { await run(() => api.put(`/maintenance/issues/${d._id}/cost`, { amount, description: desc || undefined })); toast.success('Repair cost saved'); setAmount(''); setDesc(''); reload(); } catch (e) { setErr(e.message); } };
  return (<Card title="Repair cost" badge={<Badge tone="amber">Not posted to finance</Badge>}>
    {d.cost?.amountMinor != null ? <><p className="text-2xl font-bold">{rupees(d.cost.amountMinor)}</p><p className="text-xs text-slate-500">{d.cost.description || 'No description'} · {d.cost.recordedByName} · {fmtDateTime(d.cost.recordedAt)}</p></> : <p className="text-sm text-slate-400">No cost recorded.</p>}
    {d.costHistory?.length > 0 && <details className="mt-2 text-xs text-slate-500"><summary className="cursor-pointer">Earlier values ({d.costHistory.length})</summary><ul className="mt-1 space-y-0.5">{d.costHistory.map((c, i) => <li key={i}>{rupees(c.amountMinor)} — {c.byName}, {fmtDateTime(c.at)}</li>)}</ul></details>}
    {d.actions.cost && <div className="mt-3 grid gap-2 sm:grid-cols-[120px_1fr_auto]"><Input type="number" inputMode="decimal" min="0" step="0.01" placeholder="₹ amount" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Repair cost" /><Input placeholder="What the cost covers (optional)" maxLength={300} value={desc} onChange={(e) => setDesc(e.target.value)} /><Button variant="secondary" loading={busy} disabled={amount === ''} onClick={save}>{d.cost?.amountMinor != null ? 'Update' : 'Save'}</Button></div>}
    {err && <p className="mt-2 text-sm text-red-600" role="alert">{err}</p>}
    <p className="mt-2 text-[11px] text-slate-400">Whether repair cost becomes an expense is still to be confirmed, so nothing is posted to Accounts.</p>
  </Card>);
}

function RoomImpact({ d, act }) {
  const a = d.actions; const ri = d.roomImpact; const [dlg, setDlg] = useState(null); const [status, setStatus] = useState('Out of Order'); const [reason, setReason] = useState(''); const meta = useGet(a.roomApply ? '/maintenance/meta' : null);
  if (!d.room && !ri) return null;
  return (<Card title="Room impact" badge={d.roomNow && <RoomStatusBadge status={d.roomNow.status} />}>
    {!ri ? <p className="text-sm text-slate-500">This issue is not holding Room {d.roomNumber}. The room stays as it is unless a manager takes it out of service.</p> : <>
      <Row k="Requested">{ri.status}</Row><Row k="State">{ri.state === 'Active' ? <Badge tone="red">Holding the room</Badge> : <Badge tone="green">Released ({ri.releaseKind})</Badge>}</Row>
      <Row k="Reason">{ri.reason}</Row><Row k="Applied">{ri.appliedByName} · {fmtDateTime(ri.appliedAt)}</Row>
      {ri.releasedAt && <Row k="Released">{ri.releasedByName || 'System'} · {fmtDateTime(ri.releasedAt)}</Row>}
      {ri.roomRestoredTo && <Row k="Room put back to">{ri.roomRestoredTo}</Row>}
      {ri.roomNote && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{ri.roomNote}</p>}
      {ri.state === 'Active' && <p className="mt-2 text-xs text-slate-500">The room is released only after a manager verifies the repair, and only when no other maintenance issue still holds it. Housekeeping cleaning and inspection still apply afterwards.</p>}
      {ri.state === 'Released' && ri.changedRoom && !ri.roomReleasedAt && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Waiting for the room to be put back (another issue may still hold it).</p>}</>}
    <div className="mt-3 flex flex-wrap gap-2">
      {a.roomApply && <Button size="sm" variant="secondary" onClick={() => { setReason(''); setDlg('apply'); }}>Put room on hold</Button>}
      {a.roomRelease && <Button size="sm" variant="secondary" onClick={() => setDlg('release')}>Release hold (without verification)</Button>}
      {a.roomSync && ri && <Button size="sm" variant="ghost" onClick={() => act(() => api.post(`/maintenance/issues/${d._id}/room/sync`), 'Room status checked')}>Sync room status</Button>}</div>
    <Modal open={dlg === 'apply'} onClose={() => setDlg(null)} title={`Put Room ${d.roomNumber} on hold`} size="sm" footer={<><Button variant="secondary" onClick={() => setDlg(null)}>Cancel</Button><Button disabled={reason.trim().length < 3} onClick={async () => { if (await act(() => api.post(`/maintenance/issues/${d._id}/room/apply`, { status, reason: reason.trim() }), 'Room status updated')) setDlg(null); }}>Apply</Button></>}>
      <Field label="Room status"><Select value={status} onChange={(e) => setStatus(e.target.value)}>{(meta.data?.roomImpactStatuses || ['Out of Order', 'Maintenance Required']).map((s) => <option key={s}>{s}</option>)}</Select></Field>
      <Field label="Reason" className="mt-3" required><Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
      <p className="mt-2 text-xs text-slate-500">The room cannot be booked or checked into while on hold. Existing future reservations are not cancelled.</p></Modal>
    <ConfirmDialog open={dlg === 'release'} onClose={() => setDlg(null)} title="Release the room hold" message="Use this only if the room can be used before the repair is verified. It is recorded in the audit log." reason reasonLabel="Why is the room released?" confirmLabel="Release" onConfirm={async (r) => { if (await act(() => api.post(`/maintenance/issues/${d._id}/room/release`, { reason: r }), 'Hold released')) setDlg(null); }} />
  </Card>);
}

export default function IssueDetail() {
  const { id } = useParams(); const st = useGet(`/maintenance/issues/${id}`); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const [note, setNote] = useState(''); const [err, setErr] = useState(''); const [done, setDone] = useState('');
  const act = async (fn, msg) => { setErr(''); try { const r = await run(fn); if (msg) toast.success(msg); const room = r?.data?.room || r?.data?.data; if (r?.data?.room?.message) toast.info(r.data.room.message); if (r?.data?.warning) toast.info(r.data.warning); st.reload(); return true; } catch (e) { toast.error(e.message); setErr(e.message); return false; } };
  const post = (path, body, msg) => act(() => api.post(`/maintenance/issues/${id}/${path}`, body || {}), msg);
  return (<Async state={st}>{(d) => { const a = d.actions; const asg = d.assignments || []; return (<>
    <PageHeader back={<BackLink to={d.assignedTo && !a.assign ? '/maintenance/my-work' : '/maintenance/issues'}>Issues</BackLink>} title={d.title}
      subtitle={<span className="flex flex-wrap items-center gap-1.5"><b>{d.reference}</b><IssueStatus status={d.status} /><UrgentBadge issue={d} /><IssuePriority p={d.priority} /><Badge>{d.category}</Badge>{d.source !== 'Manual' && <Badge tone="violet">{d.source}</Badge>}</span>} />
    {d.status === 'Awaiting Verification' && !a.verify && <p className="mb-4 rounded-xl bg-violet-50 p-3 text-sm text-violet-800">Repair completed by {d.repair?.completedByName}. Waiting for a manager to verify it.{a.verifyBlockedReason ? ` ${a.verifyBlockedReason}.` : ''}</p>}
    {err && <p className="mb-3 text-sm text-red-600" role="alert">{err}</p>}
    <div className="sticky top-0 z-10 -mx-1 mb-4 flex flex-wrap gap-2 bg-slate-50/90 px-1 py-2 backdrop-blur">
      {a.start && <Button loading={busy} onClick={() => post('start', null, 'Work started')}><Play size={16} />Start work</Button>}
      {a.work && <Button loading={busy} onClick={() => setDlg('complete')}><Send size={16} />Mark repair complete</Button>}
      {a.verify && <><Button loading={busy} onClick={() => setDlg('verify')}><ShieldCheck size={16} />Verify repair</Button><Button variant="secondary" onClick={() => setDlg('reject')}><XCircle size={16} />Send back</Button></>}
      {a.assign && <Button variant={d.assignedTo ? 'secondary' : 'primary'} onClick={() => setDlg('assign')}><UserPlus size={16} />{d.assignedTo ? 'Reassign' : 'Assign technician'}</Button>}
      {a.urgent && <Button variant="secondary" onClick={() => (d.urgent?.flag ? post('urgent', { urgent: false }, 'Urgent cleared') : setDlg('urgent'))}><AlertTriangle size={16} />{d.urgent?.flag ? 'Clear urgent' : 'Mark urgent'}</Button>}
      {a.reopen && <Button variant="secondary" onClick={() => setDlg('reopen')}><RotateCcw size={16} />Reopen</Button>}
      {a.cancel && <Button variant="ghost" onClick={() => setDlg('cancel')}>Cancel issue</Button>}
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card title="Details">
          {d.description && <p className="mb-3 whitespace-pre-line text-sm text-slate-700">{d.description}</p>}
          <Row k="Where">{[d.roomNumber && <span key="r" className="inline-flex items-center gap-1"><BedDouble size={13} />Room {d.roomNumber}</span>, d.equipmentCode && <Link key="e" className="ml-2 inline-flex items-center gap-1 text-brand-700" to={`/maintenance/equipment/${d.equipment}`}><Cpu size={13} />{d.equipmentCode} · {d.equipmentName}</Link>, d.location].filter(Boolean).map((x, i) => <span key={i} className="ml-2">{x}</span>)}{!d.roomNumber && !d.equipmentCode && !d.location && '—'}</Row>
          <Row k="Department">{d.department || '—'}</Row><Row k="Reported by">{d.reportedByName} · {fmtDateTime(d.reportedAt)}</Row>
          <Row k="Technician">{d.assignedToName ? `${d.assignedToName} · ${fmtDateTime(d.assignedAt)}` : <span className="text-slate-400">Not assigned</span>}</Row>
          {d.urgent?.flag && <Row k="Urgent">{d.urgent.reason || '—'} <span className="text-xs text-slate-400">({d.urgent.markedByName}{d.urgent.auto ? ', automatic' : ''})</span></Row>}
          {d.preventive?.schedule && <Row k="Preventive schedule"><Link className="text-brand-700" to={`/maintenance/schedules/${d.preventive.schedule}`}>Open schedule</Link></Row>}
          {d.repair?.notes && <Row k="Repair notes">{d.repair.notes}</Row>}
        </Card>
        <Photos d={d} reload={st.reload} />
        {(a.work || d.parts.length > 0) && <Parts d={d} reload={st.reload} />}
        {(a.cost || d.cost?.amountMinor != null || ['In Progress', 'Awaiting Verification', 'Verified'].includes(d.status)) && <Cost d={d} reload={st.reload} />}
      </div>
      <div className="space-y-4">
        <RoomImpact d={d} act={act} />
        {d.verifications?.length > 0 && <Card title="Verification">{d.verifications.map((v, i) => <div key={i} className="border-b border-slate-100 py-2 text-sm last:border-0"><Badge tone={v.decision === 'Verified' ? 'green' : 'amber'}>{v.decision}</Badge> <span className="text-xs text-slate-500">{v.byName} · {fmtDateTime(v.at)}</span>{v.notes && <p className="mt-0.5 text-slate-700">{v.notes}</p>}</div>)}</Card>}
        {asg.length > 0 && <Card title="Assignment history">{asg.map((x, i) => <p key={i} className="border-b border-slate-100 py-1.5 text-xs last:border-0"><b>{x.fromName ? `${x.fromName} → ` : ''}{x.toName}</b> · by {x.byName} · {fmtDateTime(x.at)}{x.note ? ` · ${x.note}` : ''}</p>)}</Card>}
        <Card title="Notes">
          <ul className="space-y-2">{(d.notes || []).map((n, i) => <li key={i} className="rounded-lg bg-slate-50 p-2 text-sm"><p>{n.text}</p><p className="text-[11px] text-slate-400">{n.byName} · {fmtDateTime(n.at)}</p></li>)}{!d.notes?.length && <li className="text-sm text-slate-400">No notes.</li>}</ul>
          <div className="mt-3 flex gap-2"><Input value={note} maxLength={1000} placeholder="Add a note" onChange={(e) => setNote(e.target.value)} /><Button variant="secondary" disabled={!note.trim()} onClick={async () => { if (await act(() => api.post(`/maintenance/issues/${id}/notes`, { text: note }), 'Note added')) setNote(''); }}>Add</Button></div>
        </Card>
        <Card title="History"><ol className="space-y-2 border-l-2 border-slate-100 pl-4">{[...d.history].reverse().map((h, i) => <li key={i} className="text-xs"><span className="font-semibold capitalize">{String(h.action).replace(/-/g, ' ')}</span>{h.to && h.from ? ` · ${h.from} → ${h.to}` : ''}{h.note ? <span className="text-slate-600"> — {h.note}</span> : null}<br /><span className="text-slate-400">{h.byName} · {fmtDateTime(h.at)}</span></li>)}</ol></Card>
      </div>
    </div>
    <TechPicker open={dlg === 'assign'} onClose={() => setDlg(null)} busy={busy} current={d.assignedTo} title={d.assignedTo ? 'Reassign technician' : 'Assign technician'} onPick={async (userId, n) => { if (await act(() => api.post(`/maintenance/issues/${id}/assign`, { userId, note: n }), 'Technician assigned')) setDlg(null); }} />
    <CompleteDialog open={dlg === 'complete'} onClose={() => setDlg(null)} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/complete`, { notes: n || undefined }), 'Sent for manager verification')) setDlg(null); }} busy={busy} />
    <ConfirmDialog open={dlg === 'verify'} onClose={() => setDlg(null)} title="Verify this repair" message={`Confirm that the fault is fixed. ${d.room ? `Room ${d.roomNumber} will be put back into service if nothing else holds it (housekeeping still cleans and inspects it).` : ''}`} confirmLabel="Verify" busy={busy} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/verify`, { notes: n || undefined }), 'Repair verified')) setDlg(null); }} />
    <ConfirmDialog open={dlg === 'reject'} onClose={() => setDlg(null)} title="Send the repair back" message="The technician is notified and the issue is reopened. The room stays on hold." reason reasonLabel="What is still wrong?" confirmLabel="Send back" busy={busy} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/reject`, { notes: n }), 'Sent back to the technician')) setDlg(null); }} />
    <ConfirmDialog open={dlg === 'reopen'} onClose={() => setDlg(null)} title="Reopen this issue" reason reasonLabel="Why is it being reopened?" confirmLabel="Reopen" busy={busy} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/reopen`, { reason: n }), 'Issue reopened')) setDlg(null); }} />
    <ConfirmDialog open={dlg === 'cancel'} onClose={() => setDlg(null)} danger title="Cancel this issue" message="The issue is kept in the history. Any room hold it has is released." reason reasonLabel="Why is it cancelled?" confirmLabel="Cancel issue" busy={busy} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/cancel`, { reason: n }), 'Issue cancelled')) setDlg(null); }} />
    <ConfirmDialog open={dlg === 'urgent'} onClose={() => setDlg(null)} title="Mark as urgent" message="People configured in Maintenance settings are notified immediately." reason reasonLabel="Why is it urgent?" confirmLabel="Mark urgent" busy={busy} onConfirm={async (n) => { if (await act(() => api.post(`/maintenance/issues/${id}/urgent`, { urgent: true, reason: n }), 'Marked urgent')) setDlg(null); }} />
  </>); }}</Async>);
}

function CompleteDialog({ open, onClose, onConfirm, busy }) {
  const [n, setN] = useState('');
  return (<Modal open={open} onClose={onClose} title="Mark repair complete" size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => onConfirm(n.trim())}>Send for verification</Button></>}>
    <p className="mb-3 text-sm text-slate-600">This does <b>not</b> close the issue or release the room. A manager has to verify the repair first.</p>
    <Field label="Repair notes (optional)"><Textarea value={n} maxLength={2000} onChange={(e) => setN(e.target.value)} placeholder="What was done?" /></Field></Modal>);
}
