import { useState } from 'react';
import { RefreshCw, Wrench } from 'lucide-react';
import { useGet } from '../../hooks/useApi';
import { Async, Button, EmptyState, PageHeader, Pills } from '../../components/ui';
import { IssueCard } from '../../components/maintenance';

/** The technician's own list. The server only ever returns issues assigned to the signed-in user. Phone first: one column of large cards. */
export default function MyWork() {
  const [tab, setTab] = useState('open');
  const st = useGet('/maintenance/issues', { mine: 1, status: tab === 'open' ? 'Assigned,In Progress,Reopened' : 'Awaiting Verification,Verified', limit: 100 }, [tab]);
  return (<>
    <PageHeader title="My repairs" subtitle="Repairs assigned to you: start work, add before / after photos, record spare parts and cost, then send for verification." actions={<Button variant="secondary" size="sm" onClick={st.reload}><RefreshCw size={14} /></Button>} />
    <Pills className="mb-4" value={tab} onChange={setTab} items={[{ key: 'open', label: 'To do' }, { key: 'done', label: 'Sent / verified' }]} />
    <Async state={st} empty={<div className="card"><EmptyState icon={Wrench} title={tab === 'open' ? 'No repairs assigned to you' : 'Nothing here yet'} text={tab === 'open' ? 'When a manager assigns you a fault it appears here and you get a notification.' : 'Completed repairs waiting for a manager, and verified repairs, appear here.'} /></div>}>
      {(rows) => <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((i) => <IssueCard key={i._id} i={i} />)}</div>}
    </Async>
  </>);
}
