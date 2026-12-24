import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select, Switch, Textarea } from '../../components/ui';
import { toast } from '../../store/toast';
import { toISO } from '../../utils/format';
import { SubNav, Notice, ItemPicker, idem, rs, useIdemKey, useDepartments } from './shared';

const blank = () => ({ k: Math.random().toString(36).slice(2), mode: 'item', item: null, description: '', quantity: '', unit: '', estUnitPrice: '', note: '' });
const fromLine = (l) => ({ k: l._id, mode: l.nonCatalogue ? 'free' : 'item', item: l.item ? { _id: l.item, name: l.description, sku: l.sku, units: [l.unit] } : null, description: l.description, quantity: l.quantity, unit: l.unit, estUnitPrice: l.estUnitPriceMinor != null ? l.estUnitPrice : '', note: l.note || '' });

export default function RequestEditor() {
  const { id } = useParams(); const nav = useNavigate(); const can = useAuth((s) => s.can); const user = useAuth((s) => s.user); const deps = useDepartments(); const existing = useGet(id ? `/purchase/requests/${id}` : null);
  const [f, setF] = useState({ department: '', requiredBy: '', reason: '', notes: '' }); const [lines, setLines] = useState([blank()]); const [err, setErr] = useState(''); const [run, busy] = useAction(); const key = useIdemKey();
  useEffect(() => { const r = existing.data; if (!r) return; setF({ department: r.department, requiredBy: toISO(r.requiredBy), reason: r.reason || '', notes: r.notes || '' }); setLines(r.lines.map(fromLine)); }, [existing.data]);
  useEffect(() => { if (!id && deps.data && !f.department) setF((x) => ({ ...x, department: user?.department || deps.data.own })); }, [deps.data, id, f.department, user]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const upd = (k, p) => setLines((ls) => ls.map((l) => (l.k === k ? { ...l, ...p } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.estUnitPrice) || 0), 0);
  const body = () => ({ department: f.department, requiredBy: f.requiredBy || undefined, reason: f.reason, notes: f.notes, lines: lines.map((l) => ({ ...(l.mode === 'item' ? { item: l.item?._id } : { nonCatalogue: true, description: l.description }), quantity: Number(l.quantity), unit: l.unit || undefined, estUnitPrice: l.estUnitPrice === '' ? undefined : l.estUnitPrice, note: l.note || undefined })) });
  const valid = lines.length && lines.every((l) => Number(l.quantity) > 0 && (l.mode === 'item' ? l.item : l.description.trim().length >= 3 && l.unit.trim()));
  const save = async (andSubmit) => {
    setErr('');
    try {
      const r = await run(() => (id ? api.put(`/purchase/requests/${id}`, body()) : api.post('/purchase/requests', body(), idem(key.get()))));
      const rid = r.data.data._id; key.renew();
      if (andSubmit && r.data.data.status === 'Draft') { const s = await run(() => api.post(`/purchase/requests/${rid}/submit`)); toast.success('Submitted for approval'); if (s.data.budget?.state === 'warn') toast.info(s.data.budget.message); } else toast.success(id ? 'Request updated' : 'Draft saved');
      nav(`/purchase/requests/${rid}`);
    } catch (e) { setErr(e.message); }
  };
  const r = existing.data; const material = r && ['Pending Approval', 'Approved'].includes(r.status);
  return (
    <div><SubNav can={can} />
      <PageHeader back={<Link to={id ? `/purchase/requests/${id}` : '/purchase/requests'} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Back</Link>} title={id ? `Edit ${r?.requestNumber || 'request'}` : 'New purchase request'} subtitle="Choose what your department needs. Approvers decide before anything is bought." />
      <Async state={id ? existing : { data: {}, loading: false }} isEmpty={() => false}>{() => (
        <div className="space-y-4">
          {material && <Notice tone="red" title={`This request is ${r.status.toLowerCase()}`}>Changing the items, quantities, units, estimated prices or department {r.status === 'Approved' ? 'cancels the approval' : 'withdraws it from approval'}. The request goes back to draft as version {r.version + 1} and must be submitted and approved again. Your earlier version is kept.</Notice>}
          {err && <p className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
          <Card title="Request details"><div className="grid gap-3 sm:grid-cols-3">
            <Field label="Department" required>{can('purchase.viewAll') ? <Select value={f.department} onChange={(e) => set('department', e.target.value)}>{(deps.data?.departments || []).map((d) => <option key={d}>{d}</option>)}</Select> : <Input value={f.department} disabled />}</Field>
            <Field label="Required by"><Input type="date" value={f.requiredBy} onChange={(e) => set('requiredBy', e.target.value)} /></Field>
            <div className="sm:col-span-3"><Field label="Reason / business justification" required hint="Approvers read this. At least 3 characters to submit."><Textarea rows={2} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field></div>
            <div className="sm:col-span-3"><Field label="Notes"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div></div></Card>
          <Card title="Items" action={<Button size="sm" variant="secondary" onClick={() => setLines((l) => [...l, blank()])}><Plus size={14} />Add item</Button>}>
            <div className="space-y-3">{lines.map((l, i) => (
              <div key={l.k} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                <div className="mb-2 flex items-center justify-between"><span className="text-xs font-bold text-slate-500">Item {i + 1}</span><div className="flex items-center gap-3"><Switch checked={l.mode === 'free'} onChange={(v) => upd(l.k, { mode: v ? 'free' : 'item', item: null, unit: '' })} label="Not in catalogue" />{lines.length > 1 && <button type="button" aria-label="Remove item" onClick={() => setLines((x) => x.filter((y) => y.k !== l.k))} className="text-slate-400 hover:text-red-600"><Trash2 size={15} /></button>}</div></div>
                <div className="grid gap-2 sm:grid-cols-6">
                  <div className="sm:col-span-3">{l.mode === 'item' ? <Field label="Inventory item" required><ItemPicker value={l.item} onPick={(it) => upd(l.k, { item: it, unit: it.purchaseUnit || it.baseUnit, estUnitPrice: l.estUnitPrice || (it.lastPurchase?.unit === (it.purchaseUnit || it.baseUnit) ? it.lastPurchase.unitPrice : '') })} /></Field>
                    : <Field label="What do you need?" required hint="Not an inventory item. Nothing is added to the catalogue automatically."><Input value={l.description} onChange={(e) => upd(l.k, { description: e.target.value })} placeholder="e.g. Tandoor repair kit" /></Field>}</div>
                  <Field label="Quantity" required><Input type="number" min="0" step="any" value={l.quantity} onChange={(e) => upd(l.k, { quantity: e.target.value })} /></Field>
                  <Field label="Unit" required>{l.mode === 'item' ? <Select value={l.unit} onChange={(e) => upd(l.k, { unit: e.target.value })} disabled={!l.item}>{(l.item?.units || [l.unit]).map((u) => <option key={u}>{u}</option>)}</Select> : <Input value={l.unit} onChange={(e) => upd(l.k, { unit: e.target.value })} placeholder="pcs, kit…" />}</Field>
                  <Field label="Est. price / unit (₹)"><Input type="number" min="0" step="0.01" value={l.estUnitPrice} onChange={(e) => upd(l.k, { estUnitPrice: e.target.value })} /></Field>
                </div>
                <Input className="mt-2" value={l.note} onChange={(e) => upd(l.k, { note: e.target.value })} placeholder="Note for this item (optional)" />
              </div>))}</div>
            <p className="mt-3 text-right text-sm text-slate-600">Estimated total <span className="font-bold text-slate-900">{rs(total)}</span> <Badge tone="slate">shown for convenience — the server recalculates</Badge></p>
          </Card>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" loading={busy} disabled={!valid} onClick={() => save(false)}>{id ? 'Save changes' : 'Save as draft'}</Button>
            {(!id || r?.status === 'Draft' || r?.status === 'Rejected' || material) && <Button loading={busy} disabled={!valid || f.reason.trim().length < 3} onClick={() => save(true)}>{id ? 'Save & submit for approval' : 'Save & submit for approval'}</Button>}
          </div>
        </div>)}</Async>
    </div>
  );
}
