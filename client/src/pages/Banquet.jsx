import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import EditInline from '../components/EditInline';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const VENUE = [['name', 'Venue name'], ['capacity', 'Maximum guests', 'number'], ['bufferMinutes', 'Setup/teardown minutes', 'number']];
const BOOKING = [['customerName', 'Customer'], ['phone', 'Phone'], ['eventType', 'Event type'], ['guests', 'Guests', 'number'], ['start', 'Starts', 'datetime-local'], ['end', 'Ends', 'datetime-local']];
const rupees = (p) => `₹${((p || 0) / 100).toLocaleString('en-IN')}`;

export default function Banquet() {
  const manage = useCan()('banquet.manage');
  const [venues, setVenues] = useState([]);
  const [rows, setRows] = useState(null);
  const [venue, setVenue] = useState({});
  const [booking, setBooking] = useState({});
  const [error, setError] = useState('');
  const [enquiries, setEnquiries] = useState([]);
  const load = () => Promise.all([api.get('/banquet/venues'), api.get('/banquet/bookings'), api.get('/banquet/enquiries')])
    .then(([v, b, q]) => { setEnquiries(q.data.data.filter((x) => !x.booking && !['Lost', 'Cancelled'].includes(x.status))); setVenues(v.data.data); setRows(b.data.data); }).catch((e) => setError(apiError(e).message || String(apiError(e))));
  useEffect(() => { load(); }, []);
  const run = async (fn) => { setError(''); try { await fn(); await load(); } catch (e) { setError(apiError(e).message || String(apiError(e))); } };
  const fields = (list, value, set) => list.map(([k, label, type = 'text']) => (
    <Field key={k} label={label}><Input type={type} required value={value[k] || ''} onChange={(e) => set({ ...value, [k]: e.target.value })} /></Field>
  ));
  const form = (title, onSubmit, children) => (
    <form className="mb-6 grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run(onSubmit); }}>
      <h2 className="font-bold sm:col-span-3">{title}</h2>{children}<Button type="submit" className="self-end">Save</Button>
    </form>
  );
  return (
    <div>
      <PageHeader title="Banquet" subtitle="Venues and confirmed bookings" />
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {manage && form('Add venue', async () => { await api.post('/banquet/venues', venue); setVenue({}); }, fields(VENUE, venue, setVenue))}
      {manage && form('New booking', async () => {
        await api.post('/banquet/bookings', { ...booking, start: new Date(booking.start).toISOString(), end: new Date(booking.end).toISOString() }); setBooking({});
      }, <>
        <Field label="Venue"><Select required value={booking.venue || ''} onChange={(e) => setBooking({ ...booking, venue: e.target.value })}>
          <option value="">Choose a venue</option>{venues.filter((v) => v.active).map((v) => <option key={v._id} value={v._id}>{v.name} (up to {v.capacity})</option>)}
        </Select></Field>
        <Field label="From enquiry (optional)"><Select value={booking.enquiry || ''} onChange={(e) => { const q = enquiries.find((x) => x._id === e.target.value); setBooking({ ...booking, enquiry: q?._id, ...(q && { customerName: q.customerName, phone: q.phone, eventType: q.eventType, guests: q.guests }) }); }}>
          <option value="">None</option>{enquiries.map((q) => <option key={q._id} value={q._id}>{q.reference} · {q.customerName}</option>)}
        </Select></Field>
        {fields(BOOKING, booking, setBooking)}
        <Field label="Agreed price (₹, optional)"><Input type="number" step="any" value={booking.agreedPrice || ''} onChange={(e) => setBooking({ ...booking, agreedPrice: e.target.value || undefined })} /></Field>
      </>)}
      {manage && venues.length > 0 && <p className="mb-4 flex flex-wrap items-center gap-2 text-sm"><b>Venues:</b>{venues.map((v) => <span key={v._id}>{v.name} ({v.capacity}){!v.active && ' inactive'} <Button size="sm" variant="secondary" onClick={() => run(() => api.patch(`/banquet/venues/${v._id}`, { active: !v.active }))}>{v.active ? 'Deactivate' : 'Activate'}</Button><EditInline initial={v} fields={[['name', 'Name'], ['capacity', 'Capacity', 'number'], ['bufferMinutes', 'Buffer (min)', 'number']]} onSave={async (vals) => { try { await api.patch(`/banquet/venues/${v._id}`, vals); await load(); return true; } catch (e) { setError(apiError(e).message || String(apiError(e))); return false; } }} /></span>)}</p>}
      {!rows ? <p>Loading…</p> : !rows.length ? <p className="text-slate-500">No bookings yet.</p> : (
        <ul className="divide-y">{rows.map((r) => (
          <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span>{r.reference} · {r.venue?.name} · {r.customerName} · {new Date(r.start).toLocaleString('en-IN')} to {new Date(r.end).toLocaleString('en-IN')}</span>
            <span className="flex gap-2"><Badge>{r.status}</Badge>
              {manage && r.status === 'Confirmed' && <CancelButton onCancel={(reason) => run(async () => { const x = await api.post(`/banquet/bookings/${r._id}/cancel`, { reason }); if (x.data.pendingApproval) window.alert(`Cancellation sent for approval (${x.data.approval}). Money was received, so a manager must approve.`); })} />}
            </span>
            <Link className="underline" to={`/banquet/bookings/${r._id}`}>Event order</Link>
            <Money b={r} manage={manage && r.status === 'Confirmed'} run={run} />
          </li>
        ))}</ul>
      )}
    </div>
  );
}
function Money({ b, manage, run }) {
  const can = useCan();
  const [f, setF] = useState({});
  const [methods, setMethods] = useState([]);
  const post = (path, body) => run(async () => { await api.post(`/banquet/bookings/${b._id}/${path}`, body); setF({}); });
  const input = (k, placeholder, type = 'text') => <Input className="w-auto" type={type} step="any" placeholder={placeholder} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <details className="w-full" onToggle={(e) => e.target.open && api.get('/banquet/payment-methods').then((r) => setMethods(r.data.data))}>
      <summary className="cursor-pointer">Total {rupees(b.totalPaise)} · Paid {rupees(b.paidPaise)} · Due {rupees(b.totalPaise - b.paidPaise)}</summary>
      {b.charges?.map((c) => <p key={c._id}>Extra: {c.description} {rupees(c.amountPaise)}</p>)}
      {b.payments?.map((p) => <p key={p._id}>Received {rupees(p.amountPaise)} by {p.method} on {new Date(p.receivedAt).toLocaleDateString('en-IN')} {p.reference}
        {can('finance.refund.request') && <Button size="sm" variant="secondary" onClick={() => run(async () => { const amount = window.prompt('Refund amount (₹)'); const reason = amount && window.prompt('Reason for the refund'); if (reason) await api.post('/finance/refunds', { sourceRef: `bq:${p._id}`, amount, reason, idempotencyKey: `bq-${p._id}-${amount}-${Date.now()}` }); })}>Request refund</Button>}</p>)}
      {manage && <div className="mt-2 space-y-2">
        {b.agreedPaise == null && <div className="flex flex-wrap gap-2">{input('price', 'Agreed price (₹)', 'number')}<Button size="sm" onClick={() => post('price', { amount: f.price })}>Set price</Button></div>}
        <div className="flex flex-wrap gap-2">{input('description', 'Extra charge')}{input('charge', 'Amount (₹)', 'number')}<Button size="sm" onClick={() => post('charges', { description: f.description, amount: f.charge })}>Add charge</Button></div>
        <div className="flex flex-wrap gap-2">{input('amount', 'Payment (₹)', 'number')}
          <Select className="w-auto" aria-label="Payment method" value={f.method || ''} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="">Method</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select>
          {input('reference', 'Reference')}
          <Button size="sm" onClick={() => post('payments', { amount: f.amount, method: f.method, reference: f.reference, key: `${Date.now()}-${Math.random().toString(36).slice(2)}` })}>Record payment</Button>
          <Button size="sm" variant="secondary" onClick={() => post('complete')}>Close event</Button></div>
      </div>}
    </details>
  );
}
function CancelButton({ onCancel }) {
  const [reason, setReason] = useState(null);
  if (reason === null) return <Button size="sm" variant="secondary" onClick={() => setReason('')}>Cancel booking</Button>;
  return <><Input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} /><Button size="sm" disabled={reason.trim().length < 3} onClick={() => onCancel(reason)}>Confirm</Button></>;
}
