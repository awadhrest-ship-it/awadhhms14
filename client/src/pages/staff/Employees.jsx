import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, Search, Users } from 'lucide-react';
import { useGet, useDebounced, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { toast } from '../../store/toast';
import { Async, Avatar, Badge, Button, Card, EmptyState, Input, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { DeptSelect, Pager } from '../../components/staff';
import { AuthImage } from '../../components/media';
import { useCan } from '../../store/auth';
import { EMP_STATUS_TONE } from '../../utils/constants';
import { fmtHotelDate } from '../../utils/format';

export default function Employees() {
  const can = useCan(); const nav = useNavigate(); const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(''); const [page, setPage] = useState(1); const dq = useDebounced(q, 300);
  const department = sp.get('department') || ''; const status = sp.get('status') || ''; const linked = sp.get('linked') || ''; const role = sp.get('role') || '';
  const set = (k, v) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); setPage(1); };
  const roles = useGet(can('users.view') ? '/roles' : null);
  const [run, busy] = useAction(); const sum = useGet('/staff/employees/summary'); const list = useGet('/staff/employees', { q: dq || undefined, department: department || undefined, status: status || undefined, linked: linked || undefined, role: role || undefined, page, limit: 25 });
  return (
    <div className="space-y-4">
      <PageHeader title="Employees" subtitle="One record per person: profile, documents, shifts, leave, HR events and tasks" actions={<>{can('staff.employee.create') && can('staff.employee.viewAll') && <Button variant="secondary" loading={busy} title="Create an employee record for every login that does not have one yet" onClick={async () => { try { const r = await run(() => api.post('/staff/employees/backfill')); toast.success(`${r.data.data.created} record(s) created from logins`); list.reload(); sum.reload(); } catch (e) { toast.error(e.message); } }}><RefreshCw size={15} /> Sync from logins</Button>}{can('staff.employee.create') && <Button onClick={() => nav('/staff/employees/new')}><Plus size={16} /> New employee</Button>}</>} />
      {sum.data && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Kpi label="Total" value={sum.data.total} /><Kpi label="Active" value={sum.data.active} tone="green" /><Kpi label="Inactive" value={sum.data.inactive} tone="amber" /><Kpi label="Left" value={sum.data.left} tone="slate" /></div>}
      <Card pad={false}>
        <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative lg:col-span-2"><Search size={15} className="pointer-events-none absolute left-3 top-3 text-slate-400" /><Input className="pl-9" placeholder="Search name, code, phone, email, designation…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search employees" /></div>
          <DeptSelect value={department} onChange={(v) => set('department', v)} />
          <Select value={status} onChange={(e) => set('status', e.target.value)} aria-label="Employment status"><option value="">Any status</option><option>Active</option><option>Inactive</option><option>Left</option></Select>
          <Select value={role} onChange={(e) => set('role', e.target.value)} aria-label="Role" disabled={!roles.data}><option value="">Any role</option>{(roles.data || []).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</Select>
          <Select value={linked} onChange={(e) => set('linked', e.target.value)} aria-label="Login"><option value="">Login: any</option><option value="yes">Has a login</option><option value="no">No login</option></Select>
        </div>
        <Async state={list} empty={<EmptyState icon={Users} title="No employees match" text="Try clearing a filter, or add the first employee." />}>
          {(rows) => (<>
            <Table onRow={(r) => nav(`/staff/employees/${r._id}`)} rows={rows} columns={[
              { header: 'Employee', render: (r) => <div className="flex items-center gap-3">{r.photo ? <AuthImage id={r.photo} zoom={false} className="h-9 w-9 rounded-full" /> : <Avatar name={r.fullName} />}<div><p className="font-semibold text-slate-900">{r.fullName}</p><p className="text-xs text-slate-500">{r.employeeCode}{r.designation ? ` · ${r.designation}` : ''}</p></div></div> },
              { header: 'Department', key: 'department' }, { header: 'Role', render: (r) => r.role?.name || <span className="text-slate-400">—</span> },
              { header: 'Contact', render: (r) => <span className="text-sm">{r.phone || '—'}</span>, className: 'hidden md:table-cell' },
              { header: 'Joined', render: (r) => (r.dateOfJoining ? fmtHotelDate(r.dateOfJoining) : '—'), className: 'hidden lg:table-cell' },
              { header: 'Login', render: (r) => (r.user ? <Badge tone={r.user.active ? 'green' : 'red'}>{r.user.active ? 'Active' : 'Disabled'}</Badge> : <Badge>None</Badge>), className: 'hidden sm:table-cell' },
              { header: 'Status', render: (r) => <Badge tone={EMP_STATUS_TONE[r.employmentStatus]}>{r.employmentStatus}</Badge> }]} />
            <Pager raw={list.raw} page={page} onPage={setPage} />
          </>)}
        </Async>
      </Card>
    </div>
  );
}
