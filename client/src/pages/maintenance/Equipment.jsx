import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Cpu, Plus } from 'lucide-react';
import api from '../../services/api';
import { useAction, useGet, useDebounced } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { DEPARTMENTS, MNT_CATEGORIES } from '../../utils/constants';

export function EquipmentForm({ open, onClose, onSaved, initial }) {
  const edit = !!initial?._id; const rooms = useGet(open ? '/rooms' : null, null, [open]);
  const [f, setF] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const cur = f || { assetCode: initial?.assetCode || '', name: initial?.name || '', category: initial?.category || '', department: initial?.department || '', location: initial?.location || '', room: initial?.room || '', manufacturer: initial?.manufacturer || '', model: initial?.model || '', serialNumber: initial?.serialNumber || '', description: initial?.description || '', notes: initial?.notes || '' };
  const set = (k) => (e) => setF({ ...cur, [k]: e.target.value });
  const save = async () => { setErr(''); const body = { ...cur, room: cur.room || (edit ? null : undefined) }; if (edit) delete body.assetCode; Object.keys(body).forEach((k) => body[k] === '' && delete body[k]);
    try { const r = edit ? await run(() => api.put(`/maintenance/equipment/${initial._id}`, body)) : await run(() => api.post('/maintenance/equipment', body)); toast.success('Equipment saved'); setF(null); onSaved(r.data.data); } catch (e) { setErr(e.message); } };
  return (<Modal open={open} onClose={() => { setF(null); onClose(); }} title={edit ? `Edit ${initial.assetCode}` : 'Register equipment'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!cur.name || !cur.category || (!edit && !cur.assetCode)} onClick={save}>Save</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Asset code" required hint={edit ? 'Cannot be changed' : 'Your own tag, e.g. AC-204'}><Input value={cur.assetCode} disabled={edit} maxLength={30} onChange={set('assetCode')} /></Field>
      <Field label="Name" required><Input value={cur.name} maxLength={120} onChange={set('name')} /></Field>
      <Field label="Category" required><Select value={cur.category} onChange={set('category')}><option value="">Choose…</option>{MNT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
      <Field label="Department"><Select value={cur.department} onChange={set('department')}><option value="">—</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>
      <Field label="Room (if located in a room)"><Select value={cur.room} onChange={set('room')}><option value="">Not in a room</option>{(rooms.data || []).map((r) => <option key={r._id} value={r._id}>Room {r.roomNumber}</option>)}</Select></Field>
      <Field label="Location / area"><Input value={cur.location} maxLength={120} onChange={set('location')} /></Field>
      <Field label="Manufacturer"><Input value={cur.manufacturer} maxLength={80} onChange={set('manufacturer')} /></Field><Field label="Model"><Input value={cur.model} maxLength={80} onChange={set('model')} /></Field>
      <Field label="Serial number"><Input value={cur.serialNumber} maxLength={80} onChange={set('serialNumber')} /></Field>
    </div>
    <Field label="Description" className="mt-3"><Textarea value={cur.description} maxLength={1000} onChange={set('description')} /></Field>
    <Field label="Notes" className="mt-3"><Textarea value={cur.notes} maxLength={1000} onChange={set('notes')} /></Field>
    {err && <p className="mt-2 text-sm text-red-600" role="alert">{err}</p>}
  </Modal>);
}

export default function Equipment() {
  const can = useAuth((s) => s.can); const [show, setShow] = useState('true'); const [q, setQ] = useState(''); const [category, setCategory] = useState(''); const [open, setOpen] = useState(false); const dq = useDebounced(q);
  const st = useGet('/maintenance/equipment', { active: show === 'all' ? 'all' : show, q: dq || undefined, category: category || undefined }, [show]);
  return (<>
    <PageHeader title="Equipment register" subtitle="The hotel's own list of equipment. Nothing is pre-filled: add what you want to track, report faults against and service on a schedule." actions={can('maintenance.equipment.manage') && <Button onClick={() => setOpen(true)}><Plus size={16} />Register equipment</Button>} />
    <div className="mb-4 flex flex-wrap items-center gap-2"><Pills value={show} onChange={setShow} items={[{ key: 'true', label: 'Active' }, { key: 'false', label: 'Inactive' }, { key: 'all', label: 'All' }]} />
      <Input className="max-w-xs" placeholder="Search code, name, location…" value={q} onChange={(e) => setQ(e.target.value)} /><Select className="max-w-[12rem]" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{MNT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></div>
    <div className="card"><Async state={st} empty={<EmptyState icon={Cpu} title="No equipment registered" text="Register equipment to link faults and preventive-maintenance schedules to it. You can also report a fault without registering the equipment." />}>
      {(rows) => <Table rows={rows} columns={[
        { header: 'Asset', render: (r) => <><Link className="font-semibold text-brand-700" to={`/maintenance/equipment/${r._id}`}>{r.assetCode}</Link><br /><span>{r.name}</span></> }, { header: 'Category', render: (r) => r.category },
        { header: 'Where', render: (r) => (r.roomNumber ? `Room ${r.roomNumber}` : r.location || r.department || '—') }, { header: 'Open issues', render: (r) => (r.openIssues ? <Badge tone="amber">{r.openIssues}</Badge> : '0') },
        { header: 'Status', render: (r) => (r.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>) }]} />}</Async></div>
    <EquipmentForm open={open} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); st.reload(); }} />
  </>);
}
