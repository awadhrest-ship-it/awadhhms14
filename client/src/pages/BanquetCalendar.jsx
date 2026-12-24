import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { apiError } from '../services/api';
import { Input, PageHeader } from '../components/ui';

const rupees = (p) => `₹${((p || 0) / 100).toLocaleString('en-IN')}`;

export default function BanquetCalendar() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); api.get('/banquet/report', { params: { month } }).then((r) => setD(r.data.data)).catch((e) => setError(apiError(e).message || String(apiError(e)))); }, [month]);
  const [y, m] = month.split('-').map(Number);
  const blanks = new Date(y, m - 1, 1).getDay();
  const days = new Date(y, m, 0).getDate();
  const table = (title, rows) => <><h3 className="mt-4 font-bold">{title}</h3>{rows.map((g) => <p key={g.name}>{g.name}: {g.events} events, {g.hours.toFixed(1)} hours, value {rupees(g.valuePaise)}, received {rupees(g.paidPaise)}</p>)}</>;
  return (
    <div className="text-sm">
      <PageHeader title="Banquet calendar" subtitle="Monthly bookings and report" />
      <Input className="w-auto" type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {d && <>
        <div className="mt-3 overflow-x-auto"><div className="grid min-w-[42rem] grid-cols-7 gap-1">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((x) => <b key={x}>{x}</b>)}
          {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: days }, (_, i) => <div key={i} className="min-h-16 rounded border p-1">{i + 1}
            {d.bookings.filter((b) => new Date(b.start).getDate() === i + 1).map((b) => <Link key={b._id} className="block underline" to={`/banquet/bookings/${b._id}`}>{new Date(b.start).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} {b.venue?.name}</Link>)}
          </div>)}
        </div></div>
        <p className="mt-3">{d.bookings.length} bookings, {d.cancelled} cancelled, outstanding {rupees(d.outstandingPaise)}</p>
        {table('By venue', d.byVenue)}
        {table('By event type', d.byType)}
        <h3 className="mt-4 font-bold">Enquiry pipeline (all time)</h3>{d.pipeline.map((p) => <p key={p._id}>{p._id}: {p.count}</p>)}
      </>}
    </div>
  );
}
