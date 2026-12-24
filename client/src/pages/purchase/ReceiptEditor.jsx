import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select } from '../../components/ui';
import { toast } from '../../store/toast';
import { SubNav, Notice, idem, rs, num, today, useIdemKey } from './shared';

export default function ReceiptEditor() {
  const { id } = useParams(); const nav = useNavigate(); const can = useAuth((s) => s.can); const key = useIdemKey(); const g = useGet(`/purchase/orders/${id}`); const deps = useGet('/purchase/departments');
  const [f, setF] = useState({ receiptDate: today(), deliveryNote: '', notes: '' }); const [rows, setRows] = useState({}); const [run, busy] = useAction(); const [err, setErr] = useState('');
  useEffect(() => { if (g.data) setRows(Object.fromEntries(g.data.lines.map((l) => [l._id, { received: '', rejected: '', reason: '', price: l.unitPrice, lot: '', expiry: '', dept: '' }]))); }, [g.data]);
  const row = (k, p) => setRows((r) => ({ ...r, [k]: { ...r[k], ...p } })); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const used = (g.data?.lines || []).filter((l) => Number(rows[l._id]?.received) > 0);
  const issues = used.flatMap((l) => { const x = rows[l._id]; const out = []; if (Number(x.rejected || 0) > Number(x.received)) out.push(`${l.description}: rejected is more than received`); if (Number(x.rejected) > 0 && x.reason.trim().length < 3) out.push(`${l.description}: give the rejection reason`); if (Number(x.received) > l.remainingQuantity + 1e-9) out.push(`${l.description}: only ${num(l.remainingQuantity)} ${l.unit} outstanding`); return out; });
  const go = async () => { setErr(''); try { const body = { poId: id, receiptDate: f.receiptDate, deliveryNote: f.deliveryNote || undefined, notes: f.notes || undefined,
      lines: used.map((l) => { const x = rows[l._id]; return { poLine: l._id, receivedQuantity: Number(x.received), rejectedQuantity: Number(x.rejected || 0), rejectionReason: x.reason || undefined, unitPrice: x.price, lotNo: x.lot || undefined, expiryDate: x.expiry || undefined, toDepartment: x.dept || undefined }; }) };
    const r = await run(() => api.post('/purchase/receipts', body, idem(key.get()))); key.renew(); toast.success(`${r.data.data.grnNumber} recorded — accepted goods added to stock`); nav(`/purchase/receipts/${r.data.data._id}`); }
    catch (e) { setErr(e.message); if (/was saved but/.test(e.message)) toast.error('Saved, but stock-in needs a retry'); } };
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(o) => (<>
        <PageHeader back={<Link to={`/purchase/orders/${id}`} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />{o.poNumber}</Link>} title="Receive goods" subtitle={`${o.poNumber} · ${o.vendorSnapshot?.name} · receives into ${o.deliverTo}`} />
        {!['Issued', 'Partially Received'].includes(o.status) && <Notice tone="red" title={`This order is ${o.status.toLowerCase()}`}>Goods can only be received against an issued order with something outstanding.</Notice>}
        <Notice tone="blue" title="Count what actually arrived">Enter the quantity received, and how much of it you reject. Only the accepted quantity goes into stock; rejected goods are recorded separately and never touch stock. You cannot receive more than is outstanding.</Notice>
        {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
        <Card className="mb-4"><div className="grid gap-3 sm:grid-cols-3"><Field label="Receipt date" required><Input type="date" max={today()} value={f.receiptDate} onChange={(e) => set('receiptDate', e.target.value)} /></Field><Field label="Delivery note / challan no."><Input value={f.deliveryNote} onChange={(e) => set('deliveryNote', e.target.value)} /></Field><Field label="Notes"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div></Card>
        <div className="space-y-3">{o.lines.map((l) => { const x = rows[l._id] || {}; const acc = Math.max(0, (Number(x.received) || 0) - (Number(x.rejected) || 0)); const done = l.remainingQuantity <= 0;
          return <Card key={l._id} className={done ? 'opacity-60' : ''}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{l.description}<span className="ml-2 text-xs font-normal text-slate-500">{l.item ? l.sku : 'Not stocked'}</span></p><div className="flex gap-1.5 text-xs"><Badge tone="slate">Ordered {num(l.quantity)} {l.unit}</Badge><Badge tone="green">Accepted so far {num(l.acceptedQuantity)}</Badge><Badge tone={done ? 'green' : 'amber'}>Remaining {num(l.remainingQuantity)}</Badge></div></div>
            <div className="grid gap-2 sm:grid-cols-6">
              <Field label={`Received (${l.unit})`}><Input type="number" min="0" step="any" disabled={done} value={x.received ?? ''} onChange={(e) => row(l._id, { received: e.target.value })} /></Field>
              <Field label="Of which rejected"><Input type="number" min="0" step="any" disabled={done} value={x.rejected ?? ''} onChange={(e) => row(l._id, { rejected: e.target.value })} /></Field>
              <div className="flex flex-col justify-end pb-2 text-sm"><span className="text-xs text-slate-500">Goes into stock</span><b className="text-green-700">{num(acc)} {l.unit}</b></div>
              <Field label="Actual price ₹" hint={Number(x.price) !== l.unitPrice ? `Order price ${rs(l.unitPrice)}` : undefined}><Input type="number" min="0" step="0.01" disabled={done} value={x.price ?? ''} onChange={(e) => row(l._id, { price: e.target.value })} /></Field>
              {l.item && <><Field label="Batch / lot"><Input disabled={done} value={x.lot ?? ''} onChange={(e) => row(l._id, { lot: e.target.value })} /></Field><Field label="Expiry date"><Input type="date" disabled={done} value={x.expiry ?? ''} onChange={(e) => row(l._id, { expiry: e.target.value })} /></Field></>}</div>
            {Number(x.rejected) > 0 && <Field label="Why was it rejected?" required className="mt-2"><Input value={x.reason} onChange={(e) => row(l._id, { reason: e.target.value })} placeholder="e.g. Torn bags, wrong grade, expired" /></Field>}
            {l.item && !done && can('purchase.receive') && <div className="mt-2 max-w-xs"><Field label="Receive into"><Select value={x.dept ?? ''} onChange={(e) => row(l._id, { dept: e.target.value })}><option value="">{o.deliverTo} (order default)</option>{(deps.data?.stockDepartments || []).filter((d) => d !== o.deliverTo).map((d) => <option key={d}>{d}</option>)}</Select></Field></div>}
          </Card>; })}</div>
        {issues.length > 0 && <ul className="mt-3 list-disc pl-5 text-sm text-red-700">{issues.map((m) => <li key={m}>{m}</li>)}</ul>}
        <div className="mt-4 flex justify-end"><Button loading={busy} disabled={!used.length || issues.length > 0} onClick={go}>Record receipt & add accepted goods to stock</Button></div>
      </>)}</Async>
    </div>
  );
}
