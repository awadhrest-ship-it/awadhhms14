import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, Clock } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Badge, EmptyState, PageHeader, Pills } from '../../components/ui';
import { TASK_PRIORITY_TONE, TASK_TONE } from '../../utils/constants';
import { fmtDateTime } from '../../utils/format';

/** Phone-first list of the tasks assigned to the signed-in employee. */
export default function MyTasks() {
  const [tab, setTab] = useState('open'); const list = useGet('/staff/tasks/mine', { status: tab });
  return (
    <div className="mx-auto max-w-2xl space-y-4"><PageHeader title="My tasks" subtitle="Tasks your managers have assigned to you" /><Pills items={[{ key: 'open', label: 'To do' }, { key: 'history', label: 'History' }]} value={tab} onChange={setTab} />
      <Async state={list} empty={<EmptyState icon={ClipboardCheck} title={tab === 'open' ? 'Nothing to do right now' : 'No finished tasks yet'} text={tab === 'open' ? 'New tasks appear here and in your notifications.' : 'Completed and cancelled tasks are listed here.'} />}>{(rows) => (
        <ul className="space-y-3">{rows.map((t) => (
          <li key={t._id}><Link to={`/staff/tasks/${t._id}`} className={`block rounded-2xl border bg-white p-4 shadow-sm active:bg-slate-50 ${t.overdue ? 'border-red-300' : 'border-slate-200'}`}>
            <div className="flex items-start justify-between gap-2"><p className="text-base font-bold text-slate-900">{t.title}</p><Badge tone={TASK_PRIORITY_TONE[t.priority]}>{t.priority}</Badge></div>
            <p className="mt-0.5 text-xs text-slate-500">{t.taskNumber} · from {t.assignedByName || 'manager'}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><Badge tone={TASK_TONE[t.status]}>{t.status}</Badge>{t.dueAt && <span className={`inline-flex items-center gap-1 ${t.overdue ? 'font-semibold text-red-600' : 'text-slate-600'}`}><Clock size={13} />{fmtDateTime(t.dueAt)}{t.overdue && ' · overdue'}</span>}{t.checklist?.length > 0 && <span className="text-slate-500">{t.checklist.filter((c) => c.done).length}/{t.checklist.length} steps</span>}{t.status === 'Reopened' && <span className="font-semibold text-amber-700">Needs rework: {t.reopenReason}</span>}{t.status === 'Completed' && <CheckCircle2 size={14} className="text-green-600" />}</div>
          </Link></li>))}</ul>)}</Async>
    </div>
  );
}
