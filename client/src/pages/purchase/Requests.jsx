import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ClipboardList, Plus } from 'lucide-react';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Button, Card, EmptyState, PageHeader, Select, Table } from '../../components/ui';
import { DEPARTMENTS } from '../../utils/constants';
import { SubNav, Filters, Search_, useSearch, PR_TONE, Tone, Mono, rs, dateCell, monthStart, today } from './shared';

export default function Requests() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [sp] = useSearchParams();
  const [f, set, q] = useSearch({ search: '', status: sp.get('status') || '', department: '', from: '', to: '', mine: sp.get('mine') || '' });
  const g = useGet('/purchase/requests', q);
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase requests" subtitle={can('purchase.viewAll') ? 'Requests from every department' : 'Requests from your department'} actions={can('purchase.request.create') && <Link to="/purchase/requests/new"><Button><Plus size={15} />New request</Button></Link>} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Number, item, requester" />
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{Object.keys(PR_TONE).map((s) => <option key={s}>{s}</option>)}</Select></label>
        {can('purchase.viewAll') && <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></label>}
        {(f.from || f.to) && <Button variant="ghost" size="sm" onClick={() => { set('from', ''); set('to', ''); }}>Clear dates</Button>}</Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={ClipboardList} title="No purchase requests" text="Raise a request for items your department needs. It goes to the approvers before anything is bought." />}>{(rows) => <Table rows={rows} onRow={(r) => nav(`/purchase/requests/${r._id}`)} columns={[
        { header: 'Request', render: (r) => <span><Mono>{r.requestNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(r.requestDate)} · {r.requestedByName}</span></span> },
        { header: 'Department', key: 'department' },
        { header: 'Items', render: (r) => <span>{r.lines.length}<span className="block max-w-[16rem] truncate text-xs text-slate-500">{r.lines.map((l) => l.description).join(', ')}</span></span> },
        { header: 'Estimated', className: 'text-right', render: (r) => (r.estimatesComplete ? rs(r.estTotal) : <span title="Not every line has an estimated price">{r.estTotal ? `${rs(r.estTotal)}+` : '—'}</span>) },
        { header: 'Required by', render: (r) => dateCell(r.requiredBy) },
        { header: 'Status', render: (r) => <span><Tone map={PR_TONE} v={r.status} />{r.version > 1 && <span className="ml-1 text-[10px] text-slate-500">v{r.version}</span>}</span> },
      ]} />}</Async></Card>
    </div>
  );
}
export { monthStart, today };
