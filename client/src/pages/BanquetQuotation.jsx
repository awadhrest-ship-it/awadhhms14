import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../services/api';
import { Button } from '../components/ui';

const rupees = (p) => `₹${((p || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

export default function BanquetQuotation() {
  const { id, version } = useParams();
  const [q, setQ] = useState(null);
  useEffect(() => { api.get('/banquet/enquiries').then((r) => setQ(r.data.data.find((x) => x._id === id) || false)).catch(() => setQ(false)); }, [id]);
  const v = q?.quotations.find((x) => String(x.version) === version);
  if (q === null) return <p>Loading…</p>;
  if (!v) return <p>Quotation not found.</p>;
  const approved = !v.discountStatus || v.discountStatus === 'Approved';
  return (
    <div className="max-w-2xl text-sm">
      <h1 className="text-xl font-bold">Awadh Palace — Banquet Quotation</h1>
      <p>{q.reference} · version {v.version} · {new Date(v.at).toLocaleDateString('en-IN')}</p>
      <p>{q.customerName} {q.company} · {q.phone}</p>
      <p>{q.eventType}, {q.guests} guests, {new Date(q.expectedDate).toLocaleDateString('en-IN')}</p>
      <table className="my-3 w-full"><thead><tr className="text-left"><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
        <tbody>{v.items.map((i, n) => <tr key={n}><td>{i.description}</td><td>{i.quantity}</td><td>{rupees(i.unitPaise)}</td><td>{rupees(i.quantity * i.unitPaise)}</td></tr>)}</tbody></table>
      {v.discountPaise > 0 && <p>Discount: {rupees(v.discountPaise)}</p>}
      {v.taxPaise > 0 && <p>Tax ({v.taxPercent}%): {rupees(v.taxPaise)}</p>}
      <p className="font-bold">Total: {rupees(v.totalPaise)}</p>
      <p>Valid until {new Date(v.validUntil).toLocaleDateString('en-IN')}</p>
      {approved
        ? <Button size="sm" className="mt-3 print:hidden" onClick={() => window.print()}>Print / save as PDF</Button>
        : <p className="mt-3 text-red-600">The discount is {v.discountStatus.toLowerCase()}. Do not send this quotation.</p>}
    </div>
  );
}
