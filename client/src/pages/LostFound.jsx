import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Input, PageHeader, Badge } from '../components/ui';
import { Form } from './Security';

const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function LostReports({ items, fail }) {
  const [rows, setRows] = useState([]);
  const [pick, setPick] = useState({});
  const load = () => api.get('/lost-found/lost-reports').then((r) => setRows(r.data.data)).catch(fail);
  useEffect(() => { load(); }, []);
  const act = (p) => p.then(load).catch(fail);
  return (
    <section className="mt-8"><h2 className="font-bold">Lost by guests</h2>
      <Form title="Record a guest's lost item" onSave={async (f) => { try { await api.post('/lost-found/lost-reports', f); await load(); return true; } catch (e) { fail(e); return false; } }}
        fields={[['guestName', 'Guest name'], ['phone', 'Phone'], ['roomNumber', 'Room (if known)'], ['category', 'Category', ['Electronics', 'Jewellery', 'Clothing', 'Documents', 'Bags', 'Accessories', 'Cash / valuables', 'Personal belongings', 'Other']], ['description', 'Description'], ['lostWhere', 'Where it may have been lost']]} />
      {rows.map((r) => <p key={r._id} className="py-1">{r.reference} · {r.guestName} · {r.category}: {r.description} <Badge>{r.status}</Badge>
        {r.status === 'Open' && <> <select aria-label="Found item" value={pick[r._id] || ''} onChange={(e) => setPick({ ...pick, [r._id]: e.target.value })}><option value="">Match to a found item</option>{items.filter((i) => ['Found', 'In Storage'].includes(i.status)).map((i) => <option key={i._id} value={i._id}>{i.reportNumber} {i.title}</option>)}</select>
          <Button size="sm" disabled={!pick[r._id]} onClick={() => act(api.post(`/lost-found/lost-reports/${r._id}/match`, { item: pick[r._id] }))}>Match</Button></>}</p>)}
    </section>
  );
}

export default function LostFound() {
  const can = useCan();
  const [res, setRes] = useState(null);
  const [v, setV] = useState({});
  const [key, setKey] = useState(newKey);
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/lost-found').then((r) => setRes(r.data));
  useEffect(() => { load().catch(fail); }, []);
  const post = async (url, body) => { setError(''); try { await api.post(`/lost-found${url}`, body); await load(); return true; } catch (e) { fail(e); return false; } };
  if (!res) return <p>{error || 'Loading…'}</p>;
  return (
    <div className="text-sm">
      <PageHeader title="Lost & Found" subtitle={`All departments · items are unclaimed after ${res.retentionDays} days`} />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <Form title="Report a found item" onSave={async (f) => { const ok = await post('', { ...f, clientKey: key }); if (ok) setKey(newKey()); return ok; }}
        fields={[['title', 'Item'], ['category', 'Category', res.categories], ['location', 'Found where'], ['description', 'Description and identifying marks']]} />
      {can('lostfound.approve') && <Form title="Retention setting" onSave={async (f) => { try { await api.put('/lost-found/settings', f); await load(); return true; } catch (e) { fail(e); return false; } }} fields={[['retentionDays', 'Days before unclaimed']]} />}
      {res.data.length ? res.data.map((r) => { const open = ['Found', 'In Storage'].includes(r.status);
        return <details key={r._id} className="border-b py-3"><summary>{r.reportNumber} · {r.title} · {r.location} <Badge>{r.status}</Badge> {r.claimState}{r.unclaimed && ' · unclaimed'}</summary>
          <Evidence target="lostfound" id={r._id} canAdd />
          <p>{r.category} {r.department} {r.description} {r.storageLocation && `Stored at ${r.storageLocation}`}</p>
          {r.history?.map((h, i) => <p key={i} className="text-slate-500">{new Date(h.at).toLocaleString('en-IN')} {h.byName}: {h.status} {h.note}</p>)}
          {open && can('lostfound.manage') && <>
            <div className="flex flex-wrap gap-2 py-2"><Input className="w-auto" placeholder="Storage place or note" value={v[r._id] || ''} onChange={(e) => setV({ ...v, [r._id]: e.target.value })} />
              {[['store', 'Store'], ['contact', 'Log guest contact'], ['return', 'Return'], ...(can('lostfound.approve') ? [['dispose', 'Dispose / donate']] : [])].map(([a, label]) => <Button key={a} size="sm" variant="secondary" onClick={() => post(`/${r._id}/${a}`, { note: v[r._id] })}>{label}</Button>)}
              {r.claimState === 'Claim Requested' && can('lostfound.approve') && <Button size="sm" onClick={() => post(`/${r._id}/approve`)}>Approve claim</Button>}</div>
            <Form title="Record a claim" onSave={(f) => post(`/${r._id}/claim`, f)} fields={[['name', 'Claimant'], ['phone', 'Phone'], ['idChecked', 'ID or ownership proof checked']]} />
          </>}
        </details>; }) : <p className="text-slate-500">No items recorded.</p>}
      {can('lostfound.manage') && <LostReports items={res.data} fail={fail} />}
    </div>
  );
}
