import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Undo2 } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { toast } from '../../store/toast';
import { SubNav, Notice, Filters, useSearch, GRN_TONE, Tone, Mono, rs, num, idem, today, useIdemKey, dateCell } from './shared';

export default function Returns() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [f, set, q] = useSearch({ search: '', vendor: '', status: '', from: '', to: '' }); const g = useGet('/purchase/returns', q); const [run, busy] = useAction(); const [dlg, setDlg] = useState(null);
  const act = async (fn, ok) => { try { await run(fn); toast.success(ok); setDlg(null); g.reload(); } catch (e) { toast.error(e.message); g.reload(); } };
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase returns" subtitle="Goods sent back to vendors. Returns of accepted stock reduce inventory; returns of rejected goods do not touch stock." actions={can('purchase.return') && <Link to="/purchase/rejected"><Button variant="secondary">Rejected goods</Button></Link>} />
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{['Posted', 'Stock-out Failed', 'Posting', 'Voided'].map((s) => <option key={s}>{s}</option>)}</Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={Undo2} title="No purchase returns" text="Start a return from a goods receipt or from Rejected goods." />}>{(rows) => <Table rows={rows} columns={[
        { header: 'Return', render: (r) => <span><Mono>{r.returnNumber}</Mono><span className="block text-xs text-slate-500">{dateCell(r.returnDate)} · {r.createdByName}</span></span> }, { header: 'Vendor', render: (r) => r.vendorSnapshot?.name }, { header: 'Receipt', render: (r) => <Link className="text-brand-700 underline" to={`/purchase/receipts/${r.grn}`}>{r.grnNumber}</Link> },
        { header: 'Items', render: (r) => <span className="text-xs">{r.lines.map((l) => `${num(l.quantity)} ${l.unit} ${l.description} (${l.source === 'Accepted stock' ? 'from stock' : 'rejected'})`).join('; ')}</span> }, { header: 'Reason', key: 'reason' }, { header: 'Value', className: 'text-right', render: (r) => rs(r.totalValue) },
        { header: 'Stock', render: (r) => (r.stockMovementNumber ? <Mono>{r.stockMovementNumber}</Mono> : <span className="text-xs text-slate-400">none</span>) }, { header: 'Status', render: (r) => <span><Tone map={GRN_TONE} v={r.status} />{r.status === 'Stock-out Failed' && can('purchase.return') && <span className="ml-1 inline-flex gap-1"><Button size="sm" loading={busy} onClick={() => act(() => api.post(`/purchase/returns/${r._id}/retry`), 'Return completed')}>Retry</Button><Button size="sm" variant="danger" onClick={() => setDlg(r)}>Void</Button></span>}{r.stockError && <span className="block text-xs text-red-600">{r.stockError}</span>}</span> }]} />}</Async></Card>
      <ConfirmDialog open={!!dlg} onClose={() => setDlg(null)} danger title="Void this return?" message="Only possible while no stock has left. The returnable quantity is restored." reason confirmLabel="Void return" busy={busy} onConfirm={(reason) => act(() => api.post(`/purchase/returns/${dlg._id}/void`, { reason }), 'Return voided')} />
    </div>
  );
}
export function ReturnEditor() {
  const [sp] = useSearchParams(); const gid = sp.get('grn'); const nav = useNavigate(); const can = useAuth((s) => s.can); const key = useIdemKey(); const g = useGet(gid ? `/purchase/receipts/${gid}` : null);
  const [f, setF] = useState({ returnDate: today(), reason: '', notes: '' }); const [rows, setRows] = useState({}); const [run, busy] = useAction(); const [err, setErr] = useState('');
  useEffect(() => { if (g.data) setRows(Object.fromEntries(g.data.lines.flatMap((l) => [[`${l._id}|accepted`, { q: '' }], [`${l._id}|rejected`, { q: '' }]]))); }, [g.data]);
  const lines = (g.data?.lines || []).flatMap((l) => ['accepted', 'rejected'].map((s) => ({ l, s, k: `${l._id}|${s}` }))).filter((x) => Number(rows[x.k]?.q) > 0);
  const go = async () => { setErr(''); try { const r = await run(() => api.post('/purchase/returns', { grnId: gid, returnDate: f.returnDate, reason: f.reason, notes: f.notes || undefined, lines: lines.map((x) => ({ grnLine: x.l._id, source: x.s, quantity: Number(rows[x.k].q) })) }, idem(key.get()))); key.renew(); toast.success(`${r.data.data.returnNumber} recorded`); nav('/purchase/returns'); } catch (e) { setErr(e.message); } };
  return (
    <div><SubNav can={can} />
      <PageHeader back={<Link to={gid ? `/purchase/receipts/${gid}` : '/purchase/returns'} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />Back</Link>} title="New purchase return" subtitle="Send goods back to the vendor" />
      {!gid ? <Notice title="Choose a goods receipt first">Open a goods receipt or the Rejected goods list and choose “Return”.</Notice> : <Async state={g} isEmpty={() => false}>{(r) => (<div className="space-y-4">
        <Notice tone="blue" title={`${r.grnNumber} · ${r.vendorSnapshot?.name} · order ${r.poNumber}`}>Returning <b>accepted stock</b> takes it out of inventory. Returning <b>rejected goods</b> only records the return — they never entered stock. You cannot return more than was received, after earlier returns.</Notice>
        {err && <p className="rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
        <Card><div className="grid gap-3 sm:grid-cols-3"><Field label="Return date" required><Input type="date" min={String(r.receiptDate).slice(0, 10)} max={today()} value={f.returnDate} onChange={(e) => setF((x) => ({ ...x, returnDate: e.target.value }))} /></Field><Field label="Reason" required className="sm:col-span-2"><Input value={f.reason} onChange={(e) => setF((x) => ({ ...x, reason: e.target.value }))} placeholder="e.g. Damaged on arrival" /></Field></div></Card>
        <Card pad={false}><Table rows={r.lines} columns={[{ header: 'Item', render: (l) => <span className="font-semibold">{l.description}<span className="block text-xs font-normal text-slate-500">{l.item ? `from ${l.stockDepartment}` : 'Not stocked'}</span></span> },
          { header: 'Return from stock', render: (l) => (l.returnableAcceptedQ > 0 ? <div className="flex items-center gap-2"><Input className="!w-24" type="number" min="0" step="any" value={rows[`${l._id}|accepted`]?.q ?? ''} onChange={(e) => setRows((x) => ({ ...x, [`${l._id}|accepted`]: { q: e.target.value } }))} /><span className="text-xs text-slate-500">max {num(l.returnableAcceptedQuantity)} {l.unit}</span></div> : <span className="text-xs text-slate-400">none left</span>) },
          { header: 'Return rejected goods', render: (l) => (l.returnableRejectedQ > 0 ? <div className="flex items-center gap-2"><Input className="!w-24" type="number" min="0" step="any" value={rows[`${l._id}|rejected`]?.q ?? ''} onChange={(e) => setRows((x) => ({ ...x, [`${l._id}|rejected`]: { q: e.target.value } }))} /><span className="text-xs text-slate-500">max {num(l.returnableRejectedQuantity)} {l.unit}</span></div> : <span className="text-xs text-slate-400">none left</span>) }]} /></Card>
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => setF((x) => ({ ...x, notes: e.target.value }))} /></Field>
        <div className="flex justify-end"><Button loading={busy} disabled={!lines.length || f.reason.trim().length < 3} onClick={go}>Record return</Button></div></div>)}</Async>}
    </div>
  );
}
