import { useEffect, useState } from 'react';
import Evidence from '../components/Evidence';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const rupees = (p) => `₹${(p / 100).toLocaleString('en-IN')}`;
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function Linen({ manage }) {
  const [data, setData] = useState(null);
  const [department, setDepartment] = useState('Housekeeping');
  const [send, setSend] = useState({});
  const [back, setBack] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/laundry/linen', { params: { department } }).then((r) => setData(r.data));
  useEffect(() => { load().catch(fail); }, [department]);
  const run = async (url, body) => { setError(''); try { await api.post(url, body); setSend({}); await load(); } catch (e) { fail(e); } };
  if (!data) return <p>{error}</p>;
  return (
    <section className="mt-8">
      <h2 className="font-bold">Hotel linen and uniforms</h2>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <Select className="w-auto" aria-label="Department" value={department} onChange={(e) => setDepartment(e.target.value)}>{data.departments.map((d) => <option key={d}>{d}</option>)}</Select>
      {data.data.items.length ? data.data.items.map((i) => <div key={i._id} className="flex flex-wrap items-center gap-2 py-1 text-sm">
        <span>{i.name}: {i.clean} clean, {i.inLaundry} in laundry, {i.total} total</span>
        {manage && <Input className="w-24" type="number" min="0" placeholder="Send" value={send[i._id] || ''} onChange={(e) => setSend({ ...send, [i._id]: e.target.value })} />}
      </div>) : <p className="text-sm text-slate-500">Add linen or uniform items in Inventory first.</p>}
      {manage && <Button size="sm" disabled={!Object.values(send).some(Number)} onClick={() => run('/laundry/linen/batches', { department, lines: Object.entries(send).filter(([, v]) => Number(v)).map(([item, sent]) => ({ item, sent })) })}>Send soiled linen</Button>}
      {data.data.batches.map((b) => <div key={b._id} className="border-b py-3 text-sm">
        <p>{b.reference} <Badge>{b.status}</Badge></p>
        {b.lines.map((l) => <div key={l.item} className="flex flex-wrap items-center gap-2">
          <span>{l.itemName}: sent {l.sent}, returned {l.returned || 0}, damaged {l.damaged || 0}, lost {l.lost || 0}</span>
          {manage && b.status === 'Washing' && ['returned', 'damaged', 'lost'].map((k) => <Input key={k} className="w-28" type="number" min="0" placeholder={k} value={back[b._id + l.item + k] || ''} onChange={(e) => setBack({ ...back, [b._id + l.item + k]: e.target.value })} />)}
        </div>)}
        {manage && b.status === 'Soiled' && <Button size="sm" onClick={() => run(`/laundry/linen/batches/${b._id}/wash`)}>Start washing</Button>}
        {manage && b.status === 'Washing' && <Button size="sm" onClick={() => run(`/laundry/linen/batches/${b._id}/receive`, { lines: b.lines.map((l) => ({ item: l.item, returned: back[b._id + l.item + 'returned'] || 0, damaged: back[b._id + l.item + 'damaged'] || 0, lost: back[b._id + l.item + 'lost'] || 0 })) })}>Receive linen</Button>}
      </div>)}
    </section>
  );
}

export default function Laundry() {
  const can = useCan();
  const [data, setData] = useState({ orders: [], services: [], stays: [], flow: {} });
  const [order, setOrder] = useState({ key: newKey(), items: [{}] });
  const [service, setService] = useState({});
  const [notes, setNotes] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = async () => {
    const [o, s, st] = await Promise.all([api.get('/laundry/orders'), api.get('/laundry/services'), can('laundry.manage') ? api.get('/laundry/stays') : null]);
    setData({ orders: o.data.data, flow: o.data.flow, services: s.data.data, stays: st?.data.data || [] });
  };
  useEffect(() => { load().catch(fail); }, []);
  const run = async (fn) => { setError(''); try { await fn(); await load(); } catch (e) { fail(e); } };
  const item = (i, k, v) => setOrder({ ...order, items: order.items.map((x, n) => (n === i ? { ...x, [k]: v } : x)) });
  return (
    <div>
      <PageHeader title="Guest laundry" subtitle="Charges go to the guest bill when items are collected" />
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {can('laundry.configure') && <form className="mb-6 grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/laundry/services', service); setService({}); }); }}>
        {[['name', 'Service name', 'text'], ['rate', 'Price per piece (₹)', 'number'], ['turnaroundHours', 'Turnaround (hours)', 'number']].map(([k, label, type]) => <Field key={k} label={label}><Input type={type} step="any" required value={service[k] || ''} onChange={(e) => setService({ ...service, [k]: e.target.value })} /></Field>)}
        <Button type="submit" className="self-end">Save service</Button>
      </form>}
      {can('laundry.manage') && <form className="mb-6 space-y-2" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.post('/laundry/orders', order); setOrder({ key: newKey(), items: [{}] }); }); }}>
        <Field label="Checked-in guest"><Select required value={order.folio || ''} onChange={(e) => setOrder({ ...order, folio: e.target.value })}><option value="">Choose</option>{data.stays.map((s) => <option key={s.folio} value={s.folio}>Room {s.room} · {s.guest}</option>)}</Select></Field>
        {order.items.map((x, i) => <div key={i} className="flex flex-wrap gap-2">
          <Select className="w-auto" required aria-label="Service" value={x.service || ''} onChange={(e) => item(i, 'service', e.target.value)}><option value="">Service</option>{data.services.filter((s) => s.active).map((s) => <option key={s._id} value={s._id}>{s.name} · {rupees(s.ratePaise)}</option>)}</Select>
          {[['description', 'Garment'], ['quantity', 'Qty'], ['colour', 'Colour'], ['condition', 'Condition / stains']].map(([k, p]) => <Input key={k} className="w-auto" type={k === 'quantity' ? 'number' : 'text'} required={k === 'description' || k === 'quantity'} placeholder={p} value={x[k] || ''} onChange={(e) => item(i, k, e.target.value)} />)}
        </div>)}
        <Input placeholder="Special instructions" value={order.instructions || ''} onChange={(e) => setOrder({ ...order, instructions: e.target.value })} />
        <div className="flex gap-2"><Button type="button" variant="secondary" onClick={() => setOrder({ ...order, items: [...order.items, {}] })}>Add item</Button><Button type="submit">Create request</Button></div>
      </form>}
      {data.orders.length ? <ul className="divide-y">{data.orders.map((o) => <li key={o._id} className="py-3 text-sm">
        <p>{o.reference} · Room {o.roomNumber} · {o.guestName} · {rupees(o.totalPaise)} <Badge>{o.status}</Badge>{!['Delivered', 'Cancelled', 'Issue Reported'].includes(o.status) && new Date(o.dueAt) < new Date() ? ' · overdue' : ''}</p>
        <p className="text-slate-500">{o.items.map((i) => `${i.quantity} × ${i.description} (${[i.service, i.colour, i.condition].filter(Boolean).join(', ')})`).join('; ')} {o.instructions}</p>
        {o.rewashes > 0 && <p>Rewashed {o.rewashes} time(s)</p>}{o.adjustments?.map((a) => <p key={a._id}>Credit {rupees(a.amountPaise)} ({a.status}): {a.reason}</p>)}
        {can('laundry.manage') && o.chargedAt && <Button size="sm" variant="secondary" onClick={() => run(async () => { const amount = window.prompt('Credit amount (₹) for damaged or missing items'); const reason = amount && window.prompt('Reason'); if (reason) await api.post(`/laundry/orders/${o._id}/adjustment`, { amount, reason }); })}>Request credit</Button>}
        <Evidence target="laundry" id={o._id} canAdd={can('laundry.manage')} />
        <details><summary>History</summary>{o.history.map((h) => <p key={h._id}>{new Date(h.at).toLocaleString('en-IN')} · {h.status} · {h.by} {h.note}</p>)}</details>
        {can('laundry.manage') && data.flow[o.status] && <div className="mt-1 flex flex-wrap gap-2">
          <Input className="w-auto" placeholder="Note" value={notes[o._id] || ''} onChange={(e) => setNotes({ ...notes, [o._id]: e.target.value })} />
          {data.flow[o.status].map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => run(() => api.post(`/laundry/orders/${o._id}/status`, { status: s, note: notes[o._id] }))}>{s}</Button>)}
        </div>}
      </li>)}</ul> : <p className="text-slate-500">No laundry requests yet.</p>}
      <Linen manage={can('laundry.manage')} />
    </div>
  );
}
