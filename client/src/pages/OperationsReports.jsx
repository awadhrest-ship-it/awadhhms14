import { useEffect, useState } from 'react';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Input, Select, PageHeader } from '../components/ui';

const MODULES = [['events', 'Events', 'event.view'], ['laundry', 'Laundry', 'laundry.view'], ['security', 'Security', 'security.view'], ['visitors', 'Visitors', 'visitor.view'], ['lost-found', 'Lost & Found', 'lostfound.manage'], ['transport', 'Transport', 'transport.view']];

export default function OperationsReports() {
  const can = useCan();
  const allowed = MODULES.filter(([, , p]) => can(p));
  const [module, setModule] = useState(allowed[0]?.[0] || '');
  const [range, setRange] = useState({ from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!module) return;
    setError(''); setData(null);
    api.get(`/operations-reports/${module}`, { params: { from: range.from || undefined, to: range.to || undefined } }).then((r) => setData(r.data.data)).catch((e) => setError(apiError(e).message || String(apiError(e))));
  }, [module, range]);
  if (!allowed.length) return <p>No reports are available to your role.</p>;
  return (
    <div className="text-sm">
      <PageHeader title="Operations reports" subtitle="Last 30 days unless you choose dates" />
      <div className="flex flex-wrap gap-2 print:hidden">
        <Select className="w-auto" aria-label="Report" value={module} onChange={(e) => setModule(e.target.value)}>{allowed.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select>
        {['from', 'to'].map((k) => <Input key={k} className="w-auto" type="date" aria-label={k} value={range[k]} onChange={(e) => setRange({ ...range, [k]: e.target.value })} />)}
        <Button size="sm" variant="secondary" onClick={() => window.print()}>Print / save as PDF</Button>
      </div>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {data && <>
        {Object.entries(data.totals).map(([k, v]) => <p key={k} className="mt-1"><b>{k}:</b> {v.toLocaleString('en-IN')}</p>)}
        {Object.entries(data.groups).map(([title, group]) => <section key={title} className="mt-4"><h3 className="font-bold">{title}</h3>
          {Object.keys(group).length ? Object.entries(group).map(([k, v]) => <p key={k}>{k}: {v}</p>) : <p className="text-slate-500">No records.</p>}</section>)}
      </>}
    </div>
  );
}
