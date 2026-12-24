import { useState } from 'react';
import { Plus, TrendingUp, Trash2 } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, EmployeePicker, Pager, useStaffMeta, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { fmtHotelDate } from '../../utils/format';

function ReviewModal({ open, onClose, onDone, employeeId, review }) {
  const meta = useStaffMeta(); const scale = meta.data?.settings?.performance?.ratingScale; const [run, busy] = useAction(); const [err, setErr] = useState(null);
  const [f, setF] = useState({ employeeId: employeeId || review?.employee?._id || review?.employee || '', reviewDate: review?.reviewDate || ymdOf(), periodLabel: review?.periodLabel || '', periodFrom: review?.periodFrom || '', periodTo: review?.periodTo || '', notes: review?.notes || '', strengths: review?.strengths || '', improvements: review?.improvements || '', goals: (review?.goals || []).map((g) => ({ text: g.text, done: !!g.done })), rating: review?.rating ?? '', status: review?.status || 'Draft' });
  const save = async () => {
    setErr(null); const body = { reviewDate: f.reviewDate, periodLabel: f.periodLabel || undefined, periodFrom: f.periodFrom || undefined, periodTo: f.periodTo || undefined, notes: f.notes || undefined, strengths: f.strengths || undefined, improvements: f.improvements || undefined, goals: f.goals.filter((g) => g.text.trim()), status: f.status, ...(scale?.enabled && f.rating !== '' ? { rating: Number(f.rating) } : {}) };
    try { await run(() => (review ? api.put(`/staff/performance/${review._id}`, body) : api.post('/staff/performance', { ...body, employeeId: f.employeeId }))); toast.success('Review saved'); onDone(); onClose(); } catch (e) { setErr(e); }
  };
  const opts = scale?.enabled ? Array.from({ length: Math.floor(scale.max - scale.min) + 1 }, (_, i) => scale.min + i) : [];
  return (
    <Modal open={open} onClose={onClose} title={review ? 'Edit performance review' : 'New performance review'} size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!f.employeeId}>Save review</Button></>}>
      <div className="space-y-3">{!employeeId && !review && <EmployeePicker label="Employee" required value={f.employeeId} onChange={(v) => setF({ ...f, employeeId: v })} />}
        <div className="grid gap-3 sm:grid-cols-4"><Field label="Review date"><Input type="date" value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} /></Field><Field label="Period label"><Input value={f.periodLabel} onChange={(e) => setF({ ...f, periodLabel: e.target.value })} placeholder="e.g. Q3 2026" /></Field><Field label="Period from"><Input type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></Field><Field label="Period to"><Input type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></Field></div>
        <Field label="Performance notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field><div className="grid gap-3 sm:grid-cols-2"><Field label="Strengths"><Textarea value={f.strengths} onChange={(e) => setF({ ...f, strengths: e.target.value })} /></Field><Field label="Areas for improvement"><Textarea value={f.improvements} onChange={(e) => setF({ ...f, improvements: e.target.value })} /></Field></div>
        <div className="space-y-2"><p className="text-sm font-semibold text-slate-700">Goals / action items</p>{f.goals.map((g, i) => <div key={i} className="flex items-center gap-2"><input type="checkbox" aria-label="Done" checked={g.done} onChange={(e) => setF({ ...f, goals: f.goals.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)) })} /><Input value={g.text} onChange={(e) => setF({ ...f, goals: f.goals.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} /><Button size="sm" variant="ghost" aria-label="Remove goal" onClick={() => setF({ ...f, goals: f.goals.filter((_, j) => j !== i) })}><Trash2 size={14} /></Button></div>)}<Button size="sm" variant="secondary" onClick={() => setF({ ...f, goals: [...f.goals, { text: '', done: false }] })}><Plus size={13} /> Add goal</Button></div>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Rating (optional)" hint={scale?.enabled ? `Scale ${scale.min}–${scale.max} set in Staff settings` : 'No rating scale has been configured by the hotel'}><Select value={f.rating} disabled={!scale?.enabled} onChange={(e) => setF({ ...f, rating: e.target.value })}><option value="">No rating</option>{opts.map((o) => <option key={o} value={o}>{o}{scale.labels?.[o - scale.min] ? ` – ${scale.labels[o - scale.min]}` : ''}</option>)}</Select></Field><Field label="Review status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option>Draft</option><option>Completed</option></Select></Field></div><ConflictList error={err} /></div>
    </Modal>
  );
}
export function PerformanceList({ employeeId }) {
  const can = useCan(); const [f, setF] = useState({ q: '', status: '', department: '', page: 1 }); const list = useGet('/staff/performance', { employeeId: employeeId || undefined, q: f.q || undefined, status: f.status || undefined, department: f.department || undefined, page: f.page, limit: 25 }); const [modal, setModal] = useState(null);
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div className="flex flex-wrap gap-2"><Input className="w-52" placeholder="Search notes, period, reviewer…" value={f.q} onChange={(e) => up({ q: e.target.value })} aria-label="Search" /><Select className="w-36" value={f.status} onChange={(e) => up({ status: e.target.value })} aria-label="Status"><option value="">Any status</option><option>Draft</option><option>Completed</option></Select>{!employeeId && <DeptSelect value={f.department} onChange={(v) => up({ department: v })} />}</div>{can('staff.performance.manage') && <Button onClick={() => setModal({})}><Plus size={16} /> New review</Button>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={TrendingUp} title="No performance reviews" text="Reviews you record appear here." />}>{(rows) => (<>
        <Table dense rows={rows} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.reviewDate) }, ...(employeeId ? [] : [{ header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.department}</p></div> }]), { header: 'Period', render: (r) => r.periodLabel || '—' }, { header: 'Reviewer', key: 'reviewerName', className: 'hidden md:table-cell' }, { header: 'Strengths / improvements', render: (r) => <span className="line-clamp-2 text-sm text-slate-600">{[r.strengths, r.improvements].filter(Boolean).join(' · ') || r.notes || '—'}</span>, className: 'hidden lg:table-cell' }, { header: 'Goals', render: (r) => (r.goals?.length ? `${r.goals.filter((g) => g.done).length}/${r.goals.length}` : '—') }, { header: 'Rating', render: (r) => r.rating ?? '—' }, { header: 'Status', render: (r) => <Badge tone={r.status === 'Completed' ? 'green' : 'amber'}>{r.status}</Badge> }, { header: '', className: 'text-right', render: (r) => can('staff.performance.manage') && <Button size="sm" variant="secondary" onClick={() => setModal({ review: r })}>Edit</Button> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      {modal && <ReviewModal key={modal.review?._id || 'new'} open onClose={() => setModal(null)} onDone={list.reload} employeeId={employeeId} review={modal.review} />}
    </div>
  );
}
function Overview() {
  const o = useGet('/staff/performance/overview');
  return <Card pad={false}><Async state={{ ...o, data: o.data?.departments }} empty={<EmptyState title="No reviews yet" />}>{(rows) => <><Table dense rows={rows} rowKey="department" columns={[{ header: 'Department', key: 'department' }, { header: 'Reviews', key: 'reviews' }, { header: 'Completed', key: 'completed' }, { header: 'Average rating', render: (r) => r.avgRating ?? '—' }, { header: 'Last review', render: (r) => (r.lastReview ? fmtHotelDate(r.lastReview) : '—') }]} />{!o.data?.ratingScaleEnabled && <p className="px-4 py-2 text-xs text-slate-500">Averages appear once a rating scale is configured in Staff settings.</p>}</>}</Async></Card>;
}
export default function Performance() {
  const [tab, setTab] = useState('reviews');
  return (<div className="space-y-4"><PageHeader title="Performance" subtitle="Review notes, strengths, improvement areas and goals - no scoring formula is imposed" /><Pills items={[{ key: 'reviews', label: 'Reviews' }, { key: 'overview', label: 'Department overview' }]} value={tab} onChange={setTab} />{tab === 'reviews' ? <PerformanceList /> : <Overview />}</div>);
}
