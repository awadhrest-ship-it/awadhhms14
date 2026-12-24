import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Scale } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { toISO } from '../../utils/format';
import { SubNav, Filters, Search_, useSearch, QT_TONE, Tone, Mono, rs, num, dateCell, today } from './shared';

export default function Quotations() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [f, set, q] = useSearch({ status: '', vendor: '', from: '', to: '' }); const g = useGet('/purchase/quotations', q); const vendors = useGet('/purchase/vendors'); const [pick, setPick] = useState(false);
  return (
    <div><SubNav can={can} />
      <PageHeader title="Vendor quotations" subtitle="Prices received from vendors for approved purchase requests" actions={can('purchase.quote.manage') && <Button onClick={() => setPick(true)}><Plus size={15} />Record quotation</Button>} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{Object.keys(QT_TONE).map((s) => <option key={s}>{s}</option>)}</Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={Scale} title="No quotations yet" text="Open an approved purchase request and record the quotations you receive." />}>{(rows) => <Table rows={rows} onRow={(x) => nav(`/purchase/requests/${x.request}/compare`)} columns={[
        { header: 'Quotation', render: (x) => <span><Mono>{x.quotationNumber}</Mono><span className="block text-xs text-slate-500">{x.vendorRef || '—'}</span></span> }, { header: 'Vendor', render: (x) => x.vendorSnapshot?.name }, { header: 'Request', key: 'requestNumber' }, { header: 'Date', render: (x) => dateCell(x.quotationDate) },
        { header: 'Valid until', render: (x) => dateCell(x.validUntil) }, { header: 'Total', className: 'text-right', render: (x) => rs(x.total) }, { header: 'Status', render: (x) => <Tone map={QT_TONE} v={x.status} /> }]} />}</Async></Card>
      {pick && <RequestPicker onClose={() => setPick(false)} onPick={(r) => nav(`/purchase/requests/${r._id}`)} />}
    </div>
  );
}
function RequestPicker({ onClose, onPick }) {
  const g = useGet('/purchase/requests', { status: 'Approved,Partially Ordered' });
  return <Modal open onClose={onClose} title="Choose the approved request" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>{!(g.data || []).length ? <p className="text-sm text-slate-500">There are no approved requests waiting for quotations.</p> : <ul className="space-y-1">{g.data.map((r) => <li key={r._id}><button onClick={() => onPick(r)} className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50"><span><Mono>{r.requestNumber}</Mono> · {r.department}<span className="block text-xs text-slate-500">{r.lines.map((l) => l.description).join(', ')}</span></span><span className="text-xs text-slate-500">{rs(r.estTotal)}</span></button></li>)}</ul>}</Modal>;
}

/** Record or revise a quotation against the lines of ONE approved request. */
export function QuotationForm({ request, quotation, onClose, onDone }) {
  const vendors = useGet('/purchase/vendors', { active: 'true' }); const edit = !!quotation;
  const [f, setF] = useState({ vendorId: quotation?.vendor || '', vendorRef: quotation?.vendorRef || '', quotationDate: toISO(quotation?.quotationDate) || today(), validUntil: toISO(quotation?.validUntil) || '', terms: quotation?.terms || '', notes: quotation?.notes || '', changeReason: '' });
  const init = () => Object.fromEntries(request.lines.map((l) => { const q = quotation?.lines.find((x) => String(x.prLine) === String(l._id)); return [l._id, { on: edit ? !!q : true, quantity: q?.quantity ?? l.quantity, unit: q?.unit ?? l.unit, unitPrice: q ? q.unitPrice : '', taxPercent: q?.taxPercent ?? '' }]; }));
  const [rows, setRows] = useState(init); const [charges, setCharges] = useState((quotation?.charges || []).map((c) => ({ label: c.label, amount: c.amount }))); const [run, busy] = useAction(); const [err, setErr] = useState('');
  useEffect(() => { setRows(init()); /* eslint-disable-next-line */ }, [request._id]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const row = (id, p) => setRows((r) => ({ ...r, [id]: { ...r[id], ...p } }));
  const body = () => ({ requestId: request._id, vendorId: f.vendorId, vendorRef: f.vendorRef, quotationDate: f.quotationDate, validUntil: f.validUntil || undefined, terms: f.terms, notes: f.notes, changeReason: f.changeReason,
    lines: request.lines.filter((l) => rows[l._id]?.on && rows[l._id].unitPrice !== '').map((l) => ({ prLine: l._id, quantity: Number(rows[l._id].quantity), unit: rows[l._id].unit, unitPrice: rows[l._id].unitPrice, taxPercent: rows[l._id].taxPercent === '' ? null : rows[l._id].taxPercent })), charges: charges.filter((c) => c.label && c.amount !== '') });
  const total = request.lines.reduce((s, l) => { const r = rows[l._id]; if (!r?.on || r.unitPrice === '') return s; const sub = Number(r.quantity) * Number(r.unitPrice); return s + sub + (r.taxPercent === '' ? 0 : sub * Number(r.taxPercent) / 100); }, 0) + charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const go = async () => { setErr(''); try { await run(() => (edit ? api.put(`/purchase/quotations/${quotation._id}`, body()) : api.post('/purchase/quotations', body()))); toast.success('Quotation saved'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} size="lg" title={edit ? `Revise ${quotation.quotationNumber}` : `Record quotation for ${request.requestNumber}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.vendorId || !body().lines.length} onClick={go}>Save quotation</Button></>}>
    <div className="space-y-3">{err && <p className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700" role="alert">{err}</p>}
      <div className="grid gap-3 sm:grid-cols-4"><Field label="Vendor" required className="sm:col-span-2"><Select value={f.vendorId} disabled={edit} onChange={(e) => set('vendorId', e.target.value)}><option value="">Choose…</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></Field>
        <Field label="Vendor's reference"><Input value={f.vendorRef} onChange={(e) => set('vendorRef', e.target.value)} /></Field><Field label="Quotation date" required><Input type="date" value={f.quotationDate} max={today()} onChange={(e) => set('quotationDate', e.target.value)} /></Field><Field label="Valid until"><Input type="date" value={f.validUntil} min={f.quotationDate} onChange={(e) => set('validUntil', e.target.value)} /></Field></div>
      <div className="space-y-2">{request.lines.map((l) => { const r = rows[l._id] || {}; return <div key={l._id} className={`grid items-end gap-2 rounded-xl p-2.5 ring-1 sm:grid-cols-12 ${r.on ? 'bg-white ring-slate-200' : 'bg-slate-50 opacity-60 ring-slate-100'}`}>
        <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-4"><input type="checkbox" checked={!!r.on} onChange={(e) => row(l._id, { on: e.target.checked })} />{l.description}<span className="text-xs font-normal text-slate-500">asked {num(l.quantity)} {l.unit}</span></label>
        <Field label="Qty" className="sm:col-span-2"><Input type="number" min="0" step="any" value={r.quantity} disabled={!r.on} onChange={(e) => row(l._id, { quantity: e.target.value })} /></Field><Field label="Unit" className="sm:col-span-2"><Input value={r.unit} disabled={!r.on} onChange={(e) => row(l._id, { unit: e.target.value })} /></Field>
        <Field label="Price / unit ₹" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={r.unitPrice} disabled={!r.on} onChange={(e) => row(l._id, { unitPrice: e.target.value })} /></Field><Field label="Tax %" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={r.taxPercent} disabled={!r.on} onChange={(e) => row(l._id, { taxPercent: e.target.value })} placeholder="if quoted" /></Field></div>; })}</div>
      <div><div className="mb-1 flex items-center justify-between"><p className="text-xs font-semibold text-slate-600">Additional charges quoted (freight, packing…)</p><Button size="sm" variant="ghost" onClick={() => setCharges((c) => [...c, { label: '', amount: '' }])}>+ Add</Button></div>
        {charges.map((c, i) => <div key={i} className="mb-1.5 grid grid-cols-6 gap-2"><Input className="col-span-4" placeholder="Label" value={c.label} onChange={(e) => setCharges((x) => x.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} /><Input className="col-span-2" type="number" min="0" step="0.01" placeholder="₹" value={c.amount} onChange={(e) => setCharges((x) => x.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} /></div>)}</div>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Delivery / other terms"><Textarea rows={2} value={f.terms} onChange={(e) => set('terms', e.target.value)} /></Field><Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div>
      {edit && <Field label="Why is it being revised?" hint="The earlier figures are kept as a revision"><Input value={f.changeReason} onChange={(e) => set('changeReason', e.target.value)} /></Field>}
      <p className="text-right text-sm text-slate-600">Quoted total ≈ <b className="text-slate-900">{rs(total)}</b> <span className="text-xs">(the server recalculates)</span></p>
      <p className="text-xs text-slate-500">Attach the vendor's quotation document after saving, from the comparison screen. <Link to="/purchase/vendors" className="underline">Add a vendor</Link> if they are not listed.</p></div></Modal>;
}
