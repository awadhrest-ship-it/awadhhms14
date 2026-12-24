import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import EditInline from '../components/EditInline';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Select, PageHeader, Badge } from '../components/ui';
import { Form } from './Security';

export default function Transport() {
  const manage = useCan()('transport.manage');
  const [res, setRes] = useState(null);
  const [pick, setPick] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/transport/overview').then((r) => setRes(r.data));
  useEffect(() => { load().catch(fail); }, []);
  const post = async (url, body, verb = 'post') => { setError(''); try { await api[verb](`/transport/${url}`, body); await load(); return true; } catch (e) { fail(e); return false; } };
  if (!res) return <p>{error || 'Loading…'}</p>;
  const { data: d, meta: m } = res;
  const choose = (trip, key, list, label) => <Select className="w-auto" aria-label={key} value={pick[trip + key] || ''} onChange={(e) => setPick({ ...pick, [trip + key]: e.target.value })}><option value="">{key}</option>{list.filter((x) => x.active).map((x) => <option key={x._id} value={x._id}>{x[label]}</option>)}</Select>;
  return (
    <div className="text-sm">
      <PageHeader title="Transport" subtitle="Pickups, drops and local trips" />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {manage && <>
        <Form title="New trip" onSave={(v) => post('trips', { ...v, pickupAt: new Date(v.pickupAt).toISOString(), folio: v.folio === 'none' ? '' : v.folio })}
          fields={[['type', 'Trip type', m.TYPES], ['guestName', 'Guest / customer'], ['phone', 'Phone'], ['pickupAt', 'Pickup time'], ['minutes', 'Duration (minutes)'], ['from', 'Pickup from'], ['to', 'Destination'], ['passengers', 'Passengers'], ['fare', 'Agreed fare (₹)'], ['folio', 'Bill to', [['none', 'Not on a guest bill'], ...d.stays.map((s) => [s.folio, s.label])]]]} />
        <Form title="Add vehicle" onSave={(v) => post('vehicles', v)} fields={[['registration', 'Registration'], ['type', 'Vehicle type'], ['seats', 'Seats'], ['provider', 'Owner / provider'], ['documentExpiry', 'Documents valid until']]} />
        <Form title="Add driver" onSave={(v) => post('drivers', v)} fields={[['name', 'Name'], ['phone', 'Phone'], ['provider', 'Employer / provider'], ['licenceExpiry', 'Licence valid until']]} />
      </>}
      {manage && [['vehicles', d.vehicles, 'registration'], ['drivers', d.drivers, 'name']].map(([path, list, label]) => <div key={path} className="py-2"><b className="capitalize">{path}</b>
        {list.map((x) => <span key={x._id} className="mr-3 inline-flex items-center gap-1">{x[label]} {!x.active && '(inactive)'}<Button size="sm" variant="secondary" onClick={() => post(`${path}/${x._id}`, { active: !x.active }, 'patch')}>{x.active ? 'Deactivate' : 'Activate'}</Button><EditInline initial={x} fields={path === 'vehicles' ? [['type', 'Type'], ['seats', 'Seats', 'number'], ['provider', 'Provider'], ['documentExpiry', 'Documents until', 'date']] : [['name', 'Name'], ['phone', 'Phone'], ['provider', 'Provider'], ['licenceExpiry', 'Licence until', 'date']]} onSave={(vals) => post(`${path}/${x._id}`, vals, 'patch')} /></span>)}</div>)}
      {d.trips.length ? d.trips.map((t) => <div key={t._id} className="border-b py-3">
        <p>{t.reference} · {t.type} · {new Date(t.pickupAt).toLocaleString('en-IN')} · {t.guestName} ({t.phone}) · {t.from} to {t.to} · ₹{(t.farePaise / 100).toLocaleString('en-IN')} <Badge>{t.status}</Badge></p>
        <Evidence target="trip" id={t._id} canAdd={manage} />
        {t.vehicle && <p>{t.vehicle.registration} · {t.driver?.name} {t.driver?.phone}</p>}
        {manage && <div className="flex flex-wrap gap-2">
          {t.status === 'Requested' && <>{choose(t._id, 'vehicle', d.vehicles, 'registration')}{choose(t._id, 'driver', d.drivers, 'name')}<Button size="sm" onClick={() => post(`trips/${t._id}/assign`, { vehicle: pick[`${t._id}vehicle`], driver: pick[`${t._id}driver`] })}>Assign</Button></>}
          {m.FLOW[t.status]?.map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => post(`trips/${t._id}/status`, { status: s })}>{s}</Button>)}
        </div>}
      </div>) : <p className="text-slate-500">No trips yet.</p>}
    </div>
  );
}
