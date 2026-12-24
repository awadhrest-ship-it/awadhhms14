import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, PageHeader, Table } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { BackLink, IssuePriority, IssueStatus } from '../../components/maintenance';
import { EquipmentForm } from './Equipment';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

export default function EquipmentDetail() {
  const { id } = useParams(); const can = useAuth((s) => s.can); const st = useGet(`/maintenance/equipment/${id}`); const [dlg, setDlg] = useState(null); const [run, busy] = useAction();
  const toggle = async (reason) => { try { await run(() => api.post(`/maintenance/equipment/${id}/${st.data.active ? 'deactivate' : 'activate'}`, { reason })); toast.success('Updated'); setDlg(null); st.reload(); } catch (e) { toast.error(e.message); } };
  return (<Async state={st}>{(e) => (<>
    <PageHeader back={<BackLink to="/maintenance/equipment">Equipment</BackLink>} title={`${e.assetCode} · ${e.name}`} subtitle={<span className="flex gap-1.5"><Badge>{e.category}</Badge>{e.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</span>}
      actions={<>{can('maintenance.issue.create') && e.active && <Link to={`/maintenance/issues/new?equipment=${e._id}`}><Button><Wrench size={16} />Report a fault</Button></Link>}
        {can('maintenance.equipment.manage') && <><Button variant="secondary" onClick={() => setDlg('edit')}>Edit</Button><Button variant="ghost" onClick={() => setDlg('toggle')}>{e.active ? 'Deactivate' : 'Activate'}</Button></>}</>} />
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Details" className="lg:col-span-1"><dl className="space-y-1.5 text-sm">{[['Department', e.department], ['Location', e.roomNumber ? `Room ${e.roomNumber}` : e.location], ['Manufacturer', e.manufacturer], ['Model', e.model], ['Serial number', e.serialNumber], ['Installed', e.installedOn && fmtHotelDate(e.installedOn)]].map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v || '—'}</dd></div>)}</dl>
        {e.description && <p className="mt-3 text-sm text-slate-600">{e.description}</p>}{e.notes && <p className="mt-2 text-xs text-slate-500">{e.notes}</p>}{!e.active && <p className="mt-3 rounded-lg bg-slate-100 p-2 text-xs">Deactivated: {e.deactivatedReason}</p>}</Card>
      <div className="space-y-4 lg:col-span-2">
        <Card title="Repair history" pad={false}>{!e.issues.length ? <p className="p-4 text-sm text-slate-400">No issues reported for this equipment.</p> : <Table dense rows={e.issues} columns={[{ header: 'Issue', render: (r) => <><Link className="font-semibold text-brand-700" to={`/maintenance/issues/${r._id}`}>{r.reference}</Link><br />{r.title}</> }, { header: 'Priority', render: (r) => <IssuePriority p={r.priority} /> }, { header: 'Status', render: (r) => <IssueStatus status={r.status} /> }, { header: 'Reported', render: (r) => fmtDateTime(r.reportedAt) }]} />}</Card>
        {can('maintenance.schedule.view') && <Card title="Preventive schedules" pad={false}>{!e.schedules.length ? <p className="p-4 text-sm text-slate-400">No schedules for this equipment.</p> : <Table dense rows={e.schedules} columns={[{ header: 'Schedule', render: (r) => <Link className="font-semibold text-brand-700" to={`/maintenance/schedules/${r._id}`}>{r.scheduleNumber} · {r.title}</Link> }, { header: 'Every', render: (r) => (r.frequency?.unit ? `${r.frequency.every} ${r.frequency.unit}(s)` : '—') }, { header: 'Next due', render: (r) => (r.nextDueDate ? fmtHotelDate(r.nextDueDate) : '—') }]} />}</Card>}
      </div></div>
    <EquipmentForm open={dlg === 'edit'} initial={e} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); st.reload(); }} />
    <ConfirmDialog open={dlg === 'toggle'} onClose={() => setDlg(null)} title={e.active ? 'Deactivate equipment' : 'Activate equipment'} message={e.active ? 'It is kept with its history, but cannot be chosen for new issues and its schedules stop generating work.' : undefined} reason={e.active} reasonLabel="Why?" confirmLabel={e.active ? 'Deactivate' : 'Activate'} busy={busy} onConfirm={toggle} />
  </>)}</Async>);
}
