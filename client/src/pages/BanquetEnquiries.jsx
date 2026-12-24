import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import EditInline from '../components/EditInline';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, Field, Input, Select, PageHeader, Badge } from '../components/ui';

const NEW = [['customerName', 'Customer'], ['phone', 'Phone'], ['eventType', 'Event type'], ['guests', 'Guests', 'number'], ['expectedDate', 'Expected date', 'date'], ['email', 'Email', 'email', true], ['company', 'Company', 'text', true], ['source', 'Lead source', 'text', true], ['requirements', 'Requirements', 'text', true]];
const rupees = (p) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const day = (d) => new Date(d).toLocaleDateString('en-IN');

export default function BanquetEnquiries() {
  const manage = useCan()('banquet.manage');
  const [rows, setRows] = useState([]);
  const [stages, setStages] = useState([]);
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const [pricing, setPricing] = useState({ taxPercent: 0, packages: [] });
  const load = () => Promise.all([api.get('/banquet/enquiries'), api.get('/banquet/pricing')]).then(([r, p]) => { setRows(r.data.data); setStages(r.data.stages); setPricing(p.data.data); });
  useEffect(() => { load().catch(fail); }, []);
  const run = async (url, body, verb = 'post') => { setError(''); try { await api[verb](url, body); await load(); return true; } catch (e) { fail(e); return false; } };
  return (
    <div>
      <PageHeader title="Banquet enquiries" subtitle="Follow-ups and quotations" />
      {error && <p role="alert" className="mb-4 text-sm text-red-600">{error}</p>}
      {manage && (
        <form className="mb-6 grid gap-3 sm:grid-cols-3" onSubmit={async (e) => { e.preventDefault(); if (await run('/banquet/enquiries', form)) setForm({}); }}>
          {NEW.map(([k, label, type = 'text', optional]) => <Field key={k} label={label}><Input type={type} required={!optional} value={form[k] || ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          <Button type="submit" className="self-end">Add enquiry</Button>
        </form>
      )}
      {manage && <PricingSetup pricing={pricing} reload={() => load().catch(fail)} fail={fail} />}
      {rows.length ? rows.map((q) => <Enquiry key={q._id} q={q} stages={stages} packages={pricing.packages} manage={manage && !q.booking} run={run} />) : <p className="text-slate-500">No enquiries yet.</p>}
    </div>
  );
}

function PricingSetup({ pricing, reload, fail }) {
  const [f, setF] = useState({ basis: 'Per person' });
  const [tax, setTax] = useState('');
  const send = (promise) => promise.then(reload).catch(fail);
  const input = (k, p, t = 'text') => <Input className="w-auto" type={t} step="any" placeholder={p} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <details className="mb-4 text-sm"><summary>Packages and tax (tax on new quotations: {pricing.taxPercent}%)</summary>
      {pricing.packages.map((p) => <p key={p._id}>{p.name}: ₹{p.ratePaise / 100} {p.basis}. {p.includes}</p>)}
      <div className="mt-2 flex flex-wrap gap-2">{input('name', 'Package name')}<Select className="w-auto" aria-label="Basis" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value })}><option>Per person</option><option>Fixed</option></Select>{input('rate', 'Rate (₹)', 'number')}{input('includes', 'Includes')}
        <Button size="sm" onClick={() => send(api.post('/banquet/pricing/packages', f))}>Save package</Button></div>
      <div className="mt-2 flex gap-2"><Input className="w-auto" type="number" step="any" placeholder="Banquet tax %" value={tax} onChange={(e) => setTax(e.target.value)} /><Button size="sm" onClick={() => send(api.put('/banquet/pricing/tax', { taxPercent: tax }))}>Save tax</Button></div>
    </details>
  );
}

function Enquiry({ q, stages, packages, manage, run }) {
  const [discount, setDiscount] = useState({ amount: '', reason: '' });
  const [f, setF] = useState({ status: q.status, note: '', followUpOn: '' });
  const [items, setItems] = useState([{}]);
  const [validUntil, setValidUntil] = useState('');
  const base = `/banquet/enquiries/${q._id}`;
  const edit = (i, k, v) => setItems(items.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  return (
    <details className="border-b py-3 text-sm">
      <summary className="cursor-pointer">{q.reference} · {q.customerName} · {q.eventType} · {q.guests} guests · {day(q.expectedDate)} <Badge>{q.status}</Badge>{q.followUpOn && ` · follow up ${day(q.followUpOn)}`}</summary>
      <p className="mt-2">{q.phone} {q.email} {q.requirements}</p>
      {manage && <EditInline initial={q} fields={[['customerName', 'Customer'], ['phone', 'Phone'], ['email', 'Email', 'email'], ['guests', 'Guests', 'number'], ['expectedDate', 'Expected date', 'date'], ['requirements', 'Requirements']]} onSave={(vals) => run(`${base}`, vals, 'patch')} />}
      {q.notes.map((n) => <p key={n._id} className="text-slate-500">{day(n.at)} {n.by}: {n.text} ({n.status})</p>)}
      {q.quotations.map((v) => <div key={v._id} className="mt-2"><b>Quotation v{v.version}: {rupees(v.totalPaise)}</b>, valid until {day(v.validUntil)} <Link className="underline" to={`/banquet/enquiries/${q._id}/quotation/${v.version}`}>Print view</Link>
        {v.discountPaise > 0 && <p>Discount {rupees(v.discountPaise)} ({v.discountStatus})</p>}{v.taxPaise > 0 && <p>Tax {v.taxPercent}%: {rupees(v.taxPaise)}</p>}
        {v.items.map((i, n) => <p key={n}>{i.description}: {i.quantity} × {rupees(i.unitPaise)}</p>)}</div>)}
      {manage && <>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(`${base}/follow-up`, { ...f, followUpOn: f.followUpOn || undefined })) setF({ ...f, note: '', followUpOn: '' }); }}>
          <Select className="w-auto" aria-label="Stage" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{stages.map((s) => <option key={s}>{s}</option>)}</Select>
          <Input className="w-auto" required placeholder="Follow-up note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          <Input className="w-auto" type="date" aria-label="Next follow-up" value={f.followUpOn} onChange={(e) => setF({ ...f, followUpOn: e.target.value })} />
          <Button size="sm" type="submit">Save follow-up</Button>
        </form>
        <form className="mt-3 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await run(`${base}/quotations`, { items, validUntil: `${validUntil}T23:59:59+05:30`, discount: discount.amount || undefined, discountReason: discount.reason || undefined })) setItems([{}]); }}>
          <Select className="w-auto" aria-label="Add package" value="" onChange={(e) => { const p = packages.find((x) => x._id === e.target.value); if (p) setItems([...items.filter((x) => x.description), { description: p.name, quantity: p.basis === 'Fixed' ? 1 : q.guests, unitPrice: p.ratePaise / 100 }]); }}><option value="">Add a package…</option>{packages.filter((p) => p.active).map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}</Select>
          <div className="flex flex-wrap gap-2">{[['amount', 'Discount (₹)', 'number'], ['reason', 'Discount reason', 'text']].map(([k, p, t]) => <Input key={k} className="w-auto" type={t} step="any" placeholder={p} value={discount[k]} onChange={(e) => setDiscount({ ...discount, [k]: e.target.value })} />)}</div>
          {items.map((x, i) => <div key={i} className="flex flex-wrap gap-2">
            {[['description', 'Item or package', 'text'], ['quantity', 'Quantity', 'number'], ['unitPrice', 'Unit price (₹)', 'number']].map(([k, p, t]) => <Input key={k} className="w-auto" type={t} step="any" required placeholder={p} value={x[k] || ''} onChange={(e) => edit(i, k, e.target.value)} />)}
          </div>)}
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" type="button" onClick={() => setItems([...items, {}])}>Add line</Button>
            <Input className="w-auto" type="date" required aria-label="Valid until" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
            <Button size="sm" type="submit">Save quotation</Button></div>
        </form>
      </>}
    </details>
  );
}
