import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Button, Card, Field, Input, PageHeader, Select, Textarea } from '../../components/ui';
import { toast } from '../../store/toast';
import { SubNav, Notice, idem, rs, num, useIdemKey } from './shared';

export default function OrderEditor() {
  const [sp] = useSearchParams(); const rid = sp.get('request'); const nav = useNavigate(); const can = useAuth((s) => s.can); const key = useIdemKey();
  const r = useGet(rid ? `/purchase/requests/${rid}` : null); const qs = useGet(rid ? '/purchase/quotations' : null, { request: rid }); const vendors = useGet('/purchase/vendors', { active: 'true' }); const deps = useGet('/purchase/departments');
  const [f, setF] = useState({ vendorId: '', deliverTo: '', expectedDate: '', terms: '', notes: '' }); const [rows, setRows] = useState({}); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const sel = (qs.data || []).find((x) => x.status === 'Selected' && x.requestVersion === r.data?.version);
  useEffect(() => { if (!r.data) return; setRows(Object.fromEntries(r.data.lines.filter((l) => l.remainingQ > 0).map((l) => { const ql = sel?.lines.find((x) => String(x.prLine) === String(l._id)); return [l._id, { on: sel ? !!ql : true, quantity: Math.round((l.remainingQ / 1e6 / (l.baseFactor || 1)) * 1e6) / 1e6, unit: ql?.unit || l.unit, unitPrice: ql ? ql.unitPrice : (l.estUnitPriceMinor != null ? l.estUnitPrice : ''), taxPercent: ql?.taxPercent ?? '' }]; }))); }, [r.data, sel]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const row = (id, p) => setRows((x) => ({ ...x, [id]: { ...x[id], ...p } }));
  const lines = (r.data?.lines || []).filter((l) => rows[l._id]?.on);
  const total = lines.reduce((s, l) => { const x = rows[l._id]; const sub = Number(x.quantity) * Number(x.unitPrice || 0); return s + sub + (x.taxPercent === '' ? 0 : sub * Number(x.taxPercent) / 100); }, 0);
  const go = async () => { setErr(''); try { const body = { requestId: rid, quotationId: sel?._id, vendorId: sel ? undefined : f.vendorId, deliverTo: f.deliverTo || undefined, expectedDate: f.expectedDate || undefined, terms: f.terms || undefined, notes: f.notes || undefined, lines: lines.map((l) => ({ prLine: l._id, quantity: Number(rows[l._id].quantity), unitPrice: sel ? undefined : rows[l._id].unitPrice, taxPercent: sel ? undefined : (rows[l._id].taxPercent === '' ? null : rows[l._id].taxPercent) })) };
    const x = await run(() => api.post('/purchase/orders', body, idem(key.get()))); key.renew(); toast.success(`${x.data.data.poNumber} created as a draft`); nav(`/purchase/orders/${x.data.data._id}`); } catch (e) { setErr(e.message); } };
  return (
    <div><SubNav can={can} />
      <PageHeader back={<Link to={rid ? `/purchase/requests/${rid}` : '/purchase/orders'} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Back</Link>} title="New purchase order" subtitle="Orders are made from an approved request. Quantities cannot exceed what was approved." />
      {!rid ? <Notice title="Choose an approved request first">Open an approved purchase request and choose “Create purchase order”.</Notice> : (
        <Async state={r} isEmpty={() => false}>{(pr) => (
          <div className="space-y-4">
            {!['Approved', 'Partially Ordered'].includes(pr.status) && <Notice tone="red" title={`This request is ${pr.status.toLowerCase()}`}>Only an approved request can be ordered.</Notice>}
            {sel ? <Notice tone="green" title={`Using selected quotation ${sel.quotationNumber} — ${sel.vendorSnapshot?.name}`}>Prices, taxes and charges come from the quotation and cannot be changed here. Reason it was chosen is in the comparison.</Notice>
              : <Notice tone="blue" title="Direct order (no quotation selected)">You can order straight from a vendor, or <Link to={`/purchase/requests/${rid}/compare`} className="font-semibold underline">compare quotations</Link> first. The order will be marked as direct.</Notice>}
            {err && <p className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
            <Card title={`${pr.requestNumber} · ${pr.department}`}><div className="grid gap-3 sm:grid-cols-4">
              {!sel && <Field label="Vendor" required className="sm:col-span-2"><Select value={f.vendorId} onChange={(e) => set('vendorId', e.target.value)}><option value="">Choose…</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></Field>}
              <Field label="Goods are received into" hint="A stock department (e.g. Bar for liquor)"><Select value={f.deliverTo} onChange={(e) => set('deliverTo', e.target.value)}><option value="">Default store</option>{(deps.data?.stockDepartments || []).map((d) => <option key={d}>{d}</option>)}</Select></Field>
              <Field label="Expected delivery"><Input type="date" value={f.expectedDate} onChange={(e) => set('expectedDate', e.target.value)} /></Field>
              <Field label="Terms" className="sm:col-span-2"><Input value={f.terms} onChange={(e) => set('terms', e.target.value)} /></Field><Field label="Notes" className="sm:col-span-2"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div></Card>
            <Card title="Lines to order">{!pr.lines.some((l) => l.remainingQ > 0) ? <p className="text-sm text-slate-500">Everything approved is already on an order.</p> : <div className="space-y-2">{pr.lines.filter((l) => l.remainingQ > 0).map((l) => { const x = rows[l._id] || {}; const inQuote = !sel || sel.lines.some((q) => String(q.prLine) === String(l._id));
              return <div key={l._id} className={`grid items-end gap-2 rounded-xl p-2.5 ring-1 sm:grid-cols-12 ${x.on ? 'bg-white ring-slate-200' : 'bg-slate-50 opacity-60 ring-slate-100'}`}>
                <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-5"><input type="checkbox" disabled={!inQuote} checked={!!x.on} onChange={(e) => row(l._id, { on: e.target.checked })} />{l.description}<span className="text-xs font-normal text-slate-500">approved {num(l.quantity)} {l.unit}</span>{!inQuote && <span className="text-xs text-amber-700">not quoted</span>}</label>
                <Field label={`Qty (${x.unit || l.unit})`} className="sm:col-span-3"><Input type="number" min="0" step="any" value={x.quantity ?? ''} disabled={!x.on} onChange={(e) => row(l._id, { quantity: e.target.value })} /></Field>
                <Field label="Price / unit ₹" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={x.unitPrice ?? ''} disabled={!x.on || !!sel} onChange={(e) => row(l._id, { unitPrice: e.target.value })} /></Field>
                <Field label="Tax %" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={x.taxPercent ?? ''} disabled={!x.on || !!sel} onChange={(e) => row(l._id, { taxPercent: e.target.value })} /></Field></div>; })}</div>}
              <p className="mt-3 text-right text-sm text-slate-600">Order value ≈ <b className="text-slate-900">{rs(total)}</b>{sel && ' + quoted charges'} <span className="text-xs">(the server recalculates)</span></p></Card>
            <div className="flex justify-end"><Button loading={busy} disabled={!lines.length || (!sel && !f.vendorId) || lines.some((l) => !(Number(rows[l._id].quantity) > 0) || (!sel && rows[l._id].unitPrice === ''))} onClick={go}>Create draft order</Button></div>
          </div>)}</Async>)}
    </div>
  );
}
