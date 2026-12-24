import { useEffect, useState } from 'react';
import EditInline from '../components/EditInline';
import api, { apiError } from '../services/api';
import { useCan } from '../store/auth';
import { Button, PageHeader, Badge } from '../components/ui';
import { Form } from './Security';

const day = (d) => new Date(d).toLocaleDateString('en-IN');
const rupees = (p) => `₹${((p || 0) / 100).toLocaleString('en-IN')}`;

function Commission({ id, can, fail }) {
  const [rows, setRows] = useState([]);
  const load = () => api.get(`/sales/accounts/${id}/commission`).then((r) => setRows(r.data.data)).catch(fail);
  useEffect(() => { load(); }, [id]);
  const act = (p) => p.then(load).catch(fail);
  return (<div className="py-2"><b>Commission</b> {can('sales.manage') && <Button size="sm" variant="secondary" onClick={() => act(api.post(`/sales/accounts/${id}/commission/generate`))}>Calculate from checked-out bookings</Button>}
    {rows.map((c) => <p key={c._id}>{c.label}: ₹{(c.amountMinor / 100).toLocaleString('en-IN')} at {c.percent}% <Badge>{c.status}</Badge> {c.status === 'Calculated' && can('sales.approve') && <Button size="sm" onClick={() => act(api.post(`/sales/commission/${c._id}/approve`))}>Approve</Button>}</p>)}</div>);
}

export default function Sales({ type }) {
  const can = useCan();
  const [res, setRes] = useState(null);
  const [summary, setSummary] = useState({});
  const [error, setError] = useState('');
  const fail = (e) => setError(apiError(e).message || String(apiError(e)));
  const load = () => api.get('/sales/accounts', { params: { type } }).then((r) => setRes(r.data));
  useEffect(() => { load().catch(fail); }, [type]);
  const post = async (url, body, verb = 'post') => { setError(''); try { await api[verb](`/sales/accounts${url}`, body); await load(); return true; } catch (e) { fail(e); return false; } };
  if (!res) return <p>{error || 'Loading…'}</p>;
  const agent = type === 'travel-agent';
  return (
    <div className="text-sm">
      <PageHeader title={agent ? 'Travel agents' : 'Corporate sales'} subtitle="Use the same name as on guest profiles so bookings and dues match" />
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {can('sales.manage') && <Form title="New account or lead" onSave={(v) => post('', { ...v, type })} fields={[['name', agent ? 'Agency name' : 'Company name'], ['contact', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Billing address']]} />}
      {res.data.length ? res.data.map((a) => <details key={a._id} className="border-b py-3" onToggle={(e) => e.target.open && api.get(`/sales/accounts/${a._id}/summary`).then((r) => setSummary((s) => ({ ...s, [a._id]: r.data.data }))).catch(fail)}>
        <summary>{a.name} · {a.contact} {a.phone} <Badge>{a.stage}</Badge>{a.followUpOn && ` · follow up ${day(a.followUpOn)}`}</summary>
        {can('sales.manage') && <EditInline initial={a} fields={[['contact', 'Contact'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Address'], ['gstin', 'GSTIN']]} onSave={(vals) => post(`/${a._id}`, vals, 'patch')} />}
        {summary[a._id] && (() => { const s = summary[a._id]; return <p>{s.bookings} bookings ({s.cancelled} cancelled), {s.roomNights} room nights, booked value ₹{s.bookedValue.toLocaleString('en-IN')}. Outstanding {rupees(s.outstandingMinor)} (0-30: {rupees(s.ageing['0-30'])}, 31-60: {rupees(s.ageing['31-60'])}, 61+: {rupees(s.ageing['61+'])}){agent && `. Commission earned ${rupees(s.commissionMinor)}`}. {s.agreementActive ? 'Agreement active' : 'No active agreement'}{s.overCreditLimit && ' · OVER CREDIT LIMIT'}</p>; })()}
        {a.agreements.map((g) => <p key={g._id}>{day(g.validFrom)} to {day(g.validTo)}: {g.terms}. {g.creditLimit ? `Credit ₹${g.creditLimit}. ` : ''}{g.commissionPercent ? `Commission ${g.commissionPercent}%. ` : ''}{new Date(g.validTo) < new Date() ? 'Expired. ' : ''}{g.approvedAt ? `Approved by ${g.approvedBy}` : can('sales.approve') && <Button size="sm" onClick={() => post(`/${a._id}/agreements/${g._id}/approve`)}>Approve</Button>}</p>)}
        {agent && <Commission id={a._id} can={can} fail={fail} />}
        {a.activities.map((x) => <p key={x._id} className="text-slate-500">{day(x.at)} {x.kind} by {x.by}: {x.note}</p>)}
        {can('sales.manage') && <>
          <Form title="Log activity" onSave={(v) => post(`/${a._id}/activity`, v)} fields={[['kind', 'Type', ['Call', 'Meeting', 'Email', 'Site visit', 'Proposal', 'Complaint', 'Note']], ['stage', 'Stage', res.stages], ['note', 'Note']]} />
          <Form title="New agreement" onSave={(v) => post(`/${a._id}/agreements`, { ...v, ratePlan: v.ratePlan === 'none' ? undefined : v.ratePlan, validFrom: v.fromExpiry, validTo: v.toExpiry })} fields={[['fromExpiry', 'Valid from'], ['toExpiry', 'Valid to'], ['terms', 'Terms'], ['creditLimit', 'Credit limit (₹, 0 if none)'], ...(agent ? [['commissionPercent', 'Commission % (0 if none)']] : []), ['ratePlan', 'Rate plan', [['none', 'None'], ...res.ratePlans.map((r) => [r._id, r.name])]]]} />
        </>}
      </details>) : <p className="text-slate-500">No accounts yet.</p>}
    </div>
  );
}
