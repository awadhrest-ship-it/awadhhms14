import { useState } from 'react';
import { Hourglass } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { ConflictList, DeptSelect, Pager, mins, ymdOf } from '../../components/staff';
import { useCan } from '../../store/auth';
import { OT_TONE } from '../../utils/constants';
import { addDaysISO, fmtHotelDate } from '../../utils/format';

function Records() {
  const can = useCan(); const [f, setF] = useState({ status: '', department: '', from: addDaysISO(ymdOf(), -30), to: ymdOf(), page: 1 }); const list = useGet('/staff/overtime', { status: f.status || undefined, department: f.department || undefined, from: f.from, to: f.to, page: f.page, limit: 25 }); const [dlg, setDlg] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const decide = async (note) => { setErr(''); try { await run(() => api.post(`/staff/overtime/${dlg.row._id}/${dlg.kind}`, { note: note || undefined })); toast.success(`Overtime ${dlg.kind === 'approve' ? 'approved' : 'rejected'}`); setDlg(null); list.reload(); } catch (e) { setErr(e.message); } };
  const up = (p) => setF((x) => ({ ...x, ...p, page: 1 }));
  return (
    <div className="space-y-3"><div className="flex flex-wrap items-end gap-2"><Field label="From"><Input type="date" value={f.from} onChange={(e) => up({ from: e.target.value })} /></Field><Field label="To"><Input type="date" value={f.to} onChange={(e) => up({ to: e.target.value })} /></Field><Field label="Status"><Select value={f.status} onChange={(e) => up({ status: e.target.value })}><option value="">All</option>{Object.keys(OT_TONE).map((s) => <option key={s}>{s}</option>)}</Select></Field>{can('staff.overtime.view') && <Field label="Department"><DeptSelect value={f.department} onChange={(v) => up({ department: v })} /></Field>}</div>
      <Card pad={false}><Async state={list} empty={<EmptyState icon={Hourglass} title="No overtime records" text="Overtime is created from attendance days that ran beyond the scheduled shift." />}>{(rows) => (<>
        <Table dense rows={rows} columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.date) }, { header: 'Employee', render: (r) => <div><p className="font-semibold">{r.employee?.fullName}</p><p className="text-xs text-slate-500">{r.employee?.department}</p></div> }, { header: 'Shift', key: 'shiftName', className: 'hidden md:table-cell' }, { header: 'Scheduled', render: (r) => mins(r.scheduledMinutes), className: 'hidden sm:table-cell' }, { header: 'Actual', render: (r) => mins(r.actualMinutes), className: 'hidden sm:table-cell' }, { header: 'Overtime', render: (r) => <b>{mins(r.overtimeMinutes)}</b> }, { header: 'Reason', render: (r) => r.reason || '—', className: 'hidden lg:table-cell' }, { header: 'Status', render: (r) => <Badge tone={OT_TONE[r.status]}>{r.status}</Badge> },
          { header: '', className: 'text-right', render: (r) => ['Pending Approval', 'Recorded'].includes(r.status) && can('staff.overtime.approve') && <span className="inline-flex gap-1"><Button size="sm" onClick={() => setDlg({ kind: 'approve', row: r })}>Approve</Button><Button size="sm" variant="secondary" onClick={() => setDlg({ kind: 'reject', row: r })}>Reject</Button></span> }]} />
        <Pager raw={list.raw} page={f.page} onPage={(p) => setF({ ...f, page: p })} /></>)}</Async></Card>
      <ConfirmDialog open={!!dlg} onClose={() => setDlg(null)} busy={busy} error={err} reason={dlg?.kind === 'reject'} reasonLabel="Reason for rejection" danger={dlg?.kind === 'reject'} confirmLabel={dlg?.kind === 'approve' ? 'Approve' : 'Reject'} title={dlg ? `${dlg.kind === 'approve' ? 'Approve' : 'Reject'} overtime` : ''} message={dlg ? `${dlg.row.employee?.fullName}, ${fmtHotelDate(dlg.row.date)}: ${mins(dlg.row.overtimeMinutes)}` : ''} onConfirm={decide} />
    </div>
  );
}
function Candidates() {
  const [from, setFrom] = useState(addDaysISO(ymdOf(), -14)); const [to, setTo] = useState(ymdOf()); const c = useGet('/staff/overtime/candidates', { from, to }); const [row, setRow] = useState(null); const [reason, setReason] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState(null);
  const save = async () => { setErr(null); try { await run(() => api.post('/staff/overtime', { attendanceId: row.attendanceId, reason: reason || undefined })); toast.success('Overtime recorded'); setRow(null); setReason(''); c.reload(); } catch (e) { setErr(e); } };
  return (
    <div className="space-y-3"><p className="text-sm text-slate-600">Days where an employee worked beyond the scheduled shift and no overtime is recorded yet. Figures are calculated by the server from the attendance record. No pay rate or salary link exists.</p>
      <div className="flex flex-wrap items-end gap-2"><Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
      <Card pad={false}><Async state={c} empty={<EmptyState icon={Hourglass} title="Nothing to record" text="No unrecorded overtime in this period." />}>{(rows) => <Table dense rows={rows} rowKey="attendanceId" columns={[{ header: 'Date', render: (r) => fmtHotelDate(r.date) }, { header: 'Employee', render: (r) => r.employee?.fullName }, { header: 'Shift', key: 'shiftName' }, { header: 'Scheduled', render: (r) => mins(r.scheduledMinutes) }, { header: 'Worked', render: (r) => mins(r.actualMinutes) }, { header: 'Overtime', render: (r) => <b>{mins(r.overtimeMinutes)}</b> }, { header: '', className: 'text-right', render: (r) => <Button size="sm" variant="secondary" onClick={() => setRow(r)}>Record</Button> }]} />}</Async></Card>
      <Modal open={!!row} onClose={() => setRow(null)} title="Record overtime" footer={<><Button variant="secondary" onClick={() => setRow(null)}>Cancel</Button><Button loading={busy} onClick={save}>Record</Button></>}>{row && <div className="space-y-3"><p className="text-sm">{row.employee?.fullName} · {fmtHotelDate(row.date)} · <b>{mins(row.overtimeMinutes)}</b> over {mins(row.scheduledMinutes)} scheduled</p><Field label="Reason / notes"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Banquet turnover" /></Field><ConflictList error={err} /></div>}</Modal>
    </div>
  );
}
export default function Overtime() {
  const can = useCan(); const [tab, setTab] = useState('records');
  return (<div className="space-y-4"><PageHeader title="Overtime" subtitle="Operational record of time worked beyond the shift - not payroll" /><Pills items={[{ key: 'records', label: 'Records' }, can('staff.overtime.record') && { key: 'new', label: 'To record' }].filter(Boolean)} value={tab} onChange={setTab} />{tab === 'records' ? <Records /> : <Candidates />}</div>);
}
