import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { useGet, useDebounced } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { Async, Button, EmptyState, Input, PageHeader, Pills, Select, Table } from '../../components/ui';
import { IssueCard, IssuePriority, IssueStatus, UrgentBadge } from '../../components/maintenance';
import { MNT_CATEGORIES } from '../../utils/constants';
import { fmtDateTime } from '../../utils/format';

const VIEWS = [{ key: 'open', label: 'Open' }, { key: 'urgent', label: 'Urgent' }, { key: 'unassigned', label: 'Unassigned' }, { key: 'verify', label: 'Awaiting verification' }, { key: 'closed', label: 'Verified / cancelled' }, { key: 'all', label: 'All' }];
const params = (view, sp) => ({ open: view === 'open' || view === 'urgent' || view === 'unassigned' ? 1 : undefined, urgent: view === 'urgent' ? 1 : undefined, assigned: view === 'unassigned' ? 'none' : undefined,
  status: view === 'verify' ? 'Awaiting Verification' : view === 'closed' ? 'Verified,Cancelled' : sp.get('status') || undefined, holdingRoom: sp.get('holdingRoom') || undefined });

export default function Issues() {
  const can = useAuth((s) => s.can); const [sp] = useSearchParams();
  const initial = sp.get('urgent') ? 'urgent' : sp.get('status') === 'Awaiting Verification' ? 'verify' : sp.get('status') === 'Reported' ? 'unassigned' : sp.get('status') || sp.get('holdingRoom') ? 'all' : 'open';
  const [view, setView] = useState(initial); const [q, setQ] = useState(''); const [category, setCategory] = useState('');
  const dq = useDebounced(q);
  const st = useGet('/maintenance/issues', { ...params(view, sp), category: category || undefined, q: dq || undefined, limit: 200 }, [view]);
  return (<>
    <PageHeader title="Maintenance issues" subtitle={st.raw ? `${st.raw.total} issue(s)` : undefined} actions={can('maintenance.issue.create') && <Link to="/maintenance/issues/new"><Button><Wrench size={16} />Report issue</Button></Link>} />
    <Pills className="mb-3" value={view} onChange={setView} items={VIEWS} />
    <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:max-w-xl"><Input placeholder="Search reference, title, room, equipment…" value={q} onChange={(e) => setQ(e.target.value)} />
      <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category"><option value="">All categories</option>{MNT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select></div>
    <Async state={st} empty={<div className="card"><EmptyState icon={Wrench} title="No issues here" text="Faults that match this view will appear here." /></div>}>
      {(rows) => (<>
        <div className="grid gap-3 md:hidden">{rows.map((i) => <IssueCard key={i._id} i={i} />)}</div>
        <div className="card hidden md:block"><Table rows={rows} columns={[
          { header: 'Issue', render: (r) => <><Link className="font-semibold text-brand-700" to={`/maintenance/issues/${r._id}`}>{r.reference}</Link> <UrgentBadge issue={r} /><br /><span className="text-slate-700">{r.title}</span></> },
          { header: 'Category', render: (r) => r.category }, { header: 'Where', render: (r) => (r.roomNumber ? `Room ${r.roomNumber}` : r.equipmentCode || r.location || r.department || '—') },
          { header: 'Priority', render: (r) => <IssuePriority p={r.priority} /> }, { header: 'Status', render: (r) => <IssueStatus status={r.status} /> },
          { header: 'Technician', render: (r) => r.assignedToName || <span className="text-slate-400">Unassigned</span> }, { header: 'Reported', render: (r) => <span className="text-xs text-slate-500">{fmtDateTime(r.reportedAt)}<br />{r.reportedByName}</span> },
        ]} /></div></>)}
    </Async>
  </>);
}
