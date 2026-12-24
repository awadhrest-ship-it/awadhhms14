/** Phase 10 shared pieces: badges, issue card, technician picker. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, BedDouble, Cpu, User } from 'lucide-react';
import { useGet } from '../hooks/useApi';
import { Async, Badge, EmptyState, Field, Input, cx } from './ui';
import { Modal } from './feedback';
import { Button } from './ui';
import { MNT_PRIORITY_TONE, MNT_STATUS_TONE } from '../utils/constants';
import { fmtDateTime } from '../utils/format';

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);
export const IssueStatus = ({ status }) => <Badge tone={MNT_STATUS_TONE[status] || 'slate'}>{status}</Badge>;
export const IssuePriority = ({ p }) => (p ? <Badge tone={MNT_PRIORITY_TONE[p] || 'slate'}>{p}</Badge> : null);
export const UrgentBadge = ({ issue }) => (issue?.urgent?.flag ? <Badge tone="red" className="animate-pulse"><AlertTriangle size={11} className="mr-0.5 inline" />URGENT</Badge> : null);

/** Touch-friendly card used on phones (technician work list, mobile issue list). */
export function IssueCard({ i, to }) {
  return (
    <Link to={to || `/maintenance/issues/${i._id}`} className={cx('card block p-4 active:bg-slate-50', i.urgent?.flag && 'border-red-300')}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs font-semibold text-slate-400">{i.reference}</p><p className="font-bold leading-snug text-slate-900">{i.title}</p></div><IssueStatus status={i.status} /></div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
        <UrgentBadge issue={i} /><IssuePriority p={i.priority} /><Badge>{i.category}</Badge>
        {i.roomNumber && <span className="inline-flex items-center gap-1"><BedDouble size={12} />Room {i.roomNumber}</span>}
        {i.equipmentCode && <span className="inline-flex items-center gap-1"><Cpu size={12} />{i.equipmentCode}</span>}
        {!i.roomNumber && !i.equipmentCode && i.location && <span>{i.location}</span>}
      </div>
      <p className="mt-2 flex items-center justify-between text-[11px] text-slate-400"><span className="inline-flex items-center gap-1"><User size={11} />{i.assignedToName || 'Unassigned'}</span><span>{fmtDateTime(i.reportedAt)}</span></p>
    </Link>
  );
}

/** Pick a technician (users whose role holds maintenance.repair.update). */
export function TechPicker({ open, onClose, onPick, busy, error, title = 'Assign technician', current }) {
  const [sel, setSel] = useState(''); const [note, setNote] = useState('');
  const st = useGet(open ? '/maintenance/technicians' : null, null, [open]);
  useEffect(() => { if (open) { setSel(''); setNote(''); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!sel} onClick={() => onPick(sel, note.trim() || undefined)}>Assign</Button></>}>
      <Async state={st} empty={<EmptyState title="No technicians available" text="Create users with the Technician role (Settings → Users). Technicians are ordinary users; nobody can be assigned without a login." />}>
        {(rows) => <ul className="space-y-1.5" role="radiogroup" aria-label="Technicians">{rows.map((u) => (
          <li key={u._id}><label className={cx('flex min-h-[48px] cursor-pointer items-center justify-between rounded-xl border px-3 py-2', sel === u._id ? 'border-brand-600 bg-brand-50' : 'border-slate-200', current === u._id && 'opacity-50')}>
            <span className="flex items-center gap-3"><input type="radio" name="tech" disabled={current === u._id} checked={sel === u._id} onChange={() => setSel(u._id)} /><span><b className="text-sm">{u.name}</b><br /><span className="text-xs text-slate-400">{u.role}</span></span></span>
            <Badge tone={u.openIssues ? 'amber' : 'green'}>{u.openIssues} open</Badge></label></li>))}</ul>}
      </Async>
      <Field label="Note (optional)" className="mt-3"><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}
    </Modal>
  );
}

export const BackLink = ({ to, children = 'Back' }) => <Link to={to} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-brand-700"><ArrowLeft size={13} />{children}</Link>;
