import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Button, Card, Field, Input, PageHeader, Select } from '../../components/ui';
import { toast } from '../../store/toast';
import { SubNav, Notice, idem, rs, today, useIdemKey } from './shared';

const blank = () => ({ k: Math.random().toString(36).slice(2), poLine: undefined, description: '', quantity: '', unit: '', unitPrice: '', taxPercent: '' });
export default function InvoiceEditor() {
  const [sp] = useSearchParams(); const poId = sp.get('po'); const nav = useNavigate(); const can = useAuth((s) => s.can); const key = useIdemKey(); const draft = useGet(poId ? `/purchase/orders/${poId}/invoice-draft` : null); const vendors = useGet('/purchase/vendors');
  const [f, setF] = useState({ vendorId: '', vendorInvoiceNumber: '', invoiceDate: today(), dueDate: '', notes: '' }); const [lines, setLines] = useState([blank()]); const [charges, setCharges] = useState([]); const [grns, setGrns] = useState([]); const [run, busy] = useAction(); const [err, setErr] = useState('');
  useEffect(() => { const d = draft.data; if (!d) return; setF((x) => ({ ...x, vendorId: d.po.vendor })); setLines(d.lines.length ? d.lines.map((l) => ({ k: l.poLine, poLine: l.poLine, description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, taxPercent: l.taxPercent ?? '' })) : [blank()]); setGrns(d.grns.map((g) => g._id)); }, [draft.data]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const upd = (k, p) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...p } : l)));
  const sub = lines.reduce((s, l) => { const a = Number(l.quantity) * Number(l.unitPrice || 0); return s + a + (l.taxPercent === '' ? 0 : a * Number(l.taxPercent) / 100); }, 0) + charges.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const go = async (asDraft) => { setErr(''); try { const body = { vendorId: f.vendorId, vendorInvoiceNumber: f.vendorInvoiceNumber, invoiceDate: f.invoiceDate, dueDate: f.dueDate || undefined, poId: poId || undefined, grnIds: grns, notes: f.notes || undefined, draft: asDraft || undefined,
      lines: lines.map((l) => ({ poLine: l.poLine, description: l.description, quantity: Number(l.quantity), unit: l.unit || undefined, unitPrice: l.unitPrice, taxPercent: l.taxPercent === '' ? null : l.taxPercent })), charges: charges.filter((c) => c.label && c.amount !== '') };
    const r = await run(() => api.post('/purchase/invoices', body, idem(key.get()))); key.renew(); toast.success(`${r.data.data.invoiceNumber} recorded`); nav(`/purchase/invoices/${r.data.data._id}`); } catch (e) { setErr(e.message); } };
  const ok = f.vendorId && f.vendorInvoiceNumber.trim() && lines.length && lines.every((l) => l.description.trim().length >= 2 && Number(l.quantity) > 0 && l.unitPrice !== '');
  return (
    <div><SubNav can={can} />
      <PageHeader back={<Link to={poId ? `/purchase/orders/${poId}` : '/purchase/invoices'} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Back</Link>} title="Record vendor invoice" subtitle={draft.data ? `Against ${draft.data.po.poNumber} — ${draft.data.po.vendorName}` : 'Enter the invoice exactly as the vendor billed it'} />
      <Notice tone="blue" title="Enter what the vendor billed">Quantities and prices are prefilled from what was received, but change them to match the vendor's invoice. Differences from the order and receipt are shown afterwards as a reconciliation — nothing is adjusted to make them match. The server calculates the totals.</Notice>
      {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
      <Card className="mb-4"><div className="grid gap-3 sm:grid-cols-4">
        <Field label="Vendor" required className="sm:col-span-2"><Select value={f.vendorId} disabled={!!poId} onChange={(e) => set('vendorId', e.target.value)}><option value="">Choose…</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></Field>
        <Field label="Vendor's invoice no." required><Input value={f.vendorInvoiceNumber} onChange={(e) => set('vendorInvoiceNumber', e.target.value)} /></Field><Field label="Invoice date" required><Input type="date" value={f.invoiceDate} onChange={(e) => set('invoiceDate', e.target.value)} /></Field>
        <Field label="Due date" hint="If the invoice states one"><Input type="date" min={f.invoiceDate} value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} /></Field><Field label="Notes" className="sm:col-span-3"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div></Card>
      <Card title="Invoice lines" action={<Button size="sm" variant="secondary" onClick={() => setLines((l) => [...l, blank()])}><Plus size={14} />Add line</Button>}>
        <div className="space-y-2">{lines.map((l) => <div key={l.k} className="grid items-end gap-2 rounded-xl bg-slate-50 p-2.5 sm:grid-cols-12"><Field label="Description" className="sm:col-span-4"><Input value={l.description} onChange={(e) => upd(l.k, { description: e.target.value })} /></Field>
          <Field label="Qty" className="sm:col-span-2"><Input type="number" min="0" step="any" value={l.quantity} onChange={(e) => upd(l.k, { quantity: e.target.value })} /></Field><Field label="Unit" className="sm:col-span-1"><Input value={l.unit} onChange={(e) => upd(l.k, { unit: e.target.value })} /></Field>
          <Field label="Price ₹" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={l.unitPrice} onChange={(e) => upd(l.k, { unitPrice: e.target.value })} /></Field><Field label="Tax %" className="sm:col-span-2"><Input type="number" min="0" step="0.01" value={l.taxPercent} onChange={(e) => upd(l.k, { taxPercent: e.target.value })} /></Field>
          <button type="button" aria-label="Remove line" className="pb-2 text-slate-400 hover:text-red-600 sm:col-span-1" onClick={() => setLines((x) => x.filter((y) => y.k !== l.k))}><Trash2 size={15} /></button></div>)}</div>
        <div className="mt-3"><div className="mb-1 flex items-center justify-between"><p className="text-xs font-semibold text-slate-600">Additional charges on the invoice</p><Button size="sm" variant="ghost" onClick={() => setCharges((c) => [...c, { label: '', amount: '' }])}>+ Add</Button></div>
          {charges.map((c, i) => <div key={i} className="mb-1.5 grid grid-cols-6 gap-2"><Input className="col-span-4" placeholder="Label" value={c.label} onChange={(e) => setCharges((x) => x.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} /><Input className="col-span-2" type="number" min="0" step="0.01" placeholder="₹" value={c.amount} onChange={(e) => setCharges((x) => x.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} /></div>)}</div>
        <p className="mt-3 text-right text-sm text-slate-600">Invoice total ≈ <b className="text-slate-900">{rs(sub)}</b> <span className="text-xs">(server-calculated on save)</span></p></Card>
      <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" loading={busy} disabled={!ok} onClick={() => go(true)}>Save as draft</Button><Button loading={busy} disabled={!ok} onClick={() => go(false)}>Record invoice</Button></div>
    </div>
  );
}
