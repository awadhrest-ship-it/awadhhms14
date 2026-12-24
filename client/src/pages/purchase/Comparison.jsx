import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ShoppingBag } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, PageHeader } from '../../components/ui';
import { ConfirmDialog } from '../../components/feedback';
import { toast } from '../../store/toast';
import { fmtDateTime } from '../../utils/format';
import { SubNav, Notice, Docs, QT_TONE, Tone, Mono, rs, num, dateCell } from './shared';
import { QuotationForm } from './Quotations';

export default function Comparison() {
  const { id } = useParams(); const can = useAuth((s) => s.can); const g = useGet(`/purchase/requests/${id}/comparison`); const reqG = useGet(`/purchase/requests/${id}`); const [pick, setPick] = useState(null); const [edit, setEdit] = useState(null); const [wd, setWd] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const all = async () => { g.reload(); reqG.reload(); };
  const choose = async (reason) => { setErr(''); try { await run(() => api.post(`/purchase/requests/${id}/select-quotation`, { quotationId: pick.id, reason })); toast.success('Quotation selected'); setPick(null); all(); } catch (e) { setErr(e.message); } };
  const withdraw = async (reason) => { try { await run(() => api.post(`/purchase/quotations/${wd.id}/withdraw`, { reason })); setWd(null); all(); } catch (e) { toast.error(e.message); } };
  const manage = can('purchase.quote.manage');
  return (
    <div><SubNav can={can} />
      <Async state={g} isEmpty={() => false}>{(c) => (<>
        <PageHeader back={<Link to={`/purchase/requests/${id}`} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><ArrowLeft size={13} />{c.request.requestNumber}</Link>} title="Quotation comparison" subtitle={`${c.request.requestNumber} · ${c.request.department}`}
          actions={can('purchase.order.manage') && ['Approved', 'Partially Ordered'].includes(c.request.status) && <Link to={`/purchase/orders/new?request=${id}`}><Button><ShoppingBag size={14} />Create purchase order</Button></Link>} />
        <Notice tone="blue" title="You decide — nothing is chosen automatically">{c.note} There is no required number of quotations and no lowest-price rule.</Notice>
        {c.selection && <Notice tone="green" title={`Selected: ${c.selection.selectedVendorName} (${rs(c.selection.selectedTotal)})`}>{c.selection.reason} — {c.selection.selectedByName}, {fmtDateTime(c.selection.selectedAt)}</Notice>}
        {err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
        {!c.quotations.length ? <Card><p className="p-4 text-sm text-slate-500">No quotations recorded for this request yet.</p></Card> : (
          <Card pad={false}><div className="scroll-thin overflow-x-auto"><table className="min-w-full text-sm">
            <thead><tr className="border-b border-slate-100 bg-slate-50/60"><th className="th min-w-[14rem]">Requested item</th>{c.quotations.map((q) => <th key={q.id} className={`th min-w-[13rem] align-top ${q.stale ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-center gap-1"><span className="text-sm font-bold normal-case text-slate-900">{q.vendorName}</span><Tone map={QT_TONE} v={q.status} />{q.isLowestTotal && <Badge tone="blue">Lowest total</Badge>}{q.expired && <Badge tone="red">Expired</Badge>}{q.stale && <Badge tone="amber">Earlier version</Badge>}{!q.complete && !q.stale && <Badge tone="amber">Partial</Badge>}</div>
              <p className="mt-0.5 font-normal normal-case text-slate-500"><Mono>{q.quotationNumber}</Mono>{q.vendorRef ? ` · ${q.vendorRef}` : ''} · {dateCell(q.quotationDate)}{q.validUntil ? ` · valid to ${dateCell(q.validUntil)}` : ''}</p></th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {c.rows.map((r) => <tr key={r.prLine}><td className="td"><span className="font-semibold">{r.description}</span><span className="block text-xs text-slate-500">asked {num(r.quantity)} {r.unit}{r.estUnitPriceMinor != null ? ` · est. ${rs(r.estUnitPrice)}` : ''}</span>{r.differs && <Badge tone="amber" className="mt-1">Prices differ</Badge>}</td>
                {c.quotations.map((q) => { const x = q.cells[r.prLine]; return <td key={q.id} className={`td ${x?.isLowestUnitPrice ? 'bg-emerald-50/60' : ''}`}>{!x ? <span className="text-xs text-slate-400">Not quoted</span> : <><span className="font-semibold">{rs(x.unitPrice)}</span><span className="text-xs text-slate-500"> / {x.unit}</span>{x.isLowestUnitPrice && <Badge tone="green" className="ml-1">Lowest price</Badge>}{x.aboveLowestMinor > 0 && <span className="block text-xs text-red-600">+{rs(x.aboveLowest)} vs lowest</span>}<span className="block text-xs text-slate-500">{num(x.quantity)} {x.unit} = {rs(x.total)}{x.taxPercent != null ? ` (incl. ${x.taxPercent}% tax)` : ''}</span>{(x.qtyMismatch || x.unitMismatch) && <Badge tone="amber">Different {x.qtyMismatch ? 'quantity' : 'unit'}</Badge>}{x.note && <span className="block text-xs italic text-slate-500">{x.note}</span>}</>}</td>; })}</tr>)}
              <tr className="bg-slate-50/60"><td className="td font-semibold">Additional charges</td>{c.quotations.map((q) => <td key={q.id} className="td text-xs">{q.charges.length ? q.charges.map((x) => <span key={x.label} className="block">{x.label}: {rs(x.amount)}</span>) : <span className="text-slate-400">None</span>}</td>)}</tr>
              <tr className="bg-slate-50/60"><td className="td font-bold">Total quoted</td>{c.quotations.map((q) => <td key={q.id} className="td text-base font-extrabold">{rs(q.total)}<span className="block text-xs font-normal text-slate-500">tax {rs(q.tax)} · charges {rs(q.chargesTotal)}</span></td>)}</tr>
              <tr><td className="td font-semibold">Terms & notes</td>{c.quotations.map((q) => <td key={q.id} className="td text-xs text-slate-600">{q.terms || '—'}{q.notes && <span className="block italic">{q.notes}</span>}</td>)}</tr>
              {manage && <tr><td className="td" />{c.quotations.map((q) => <td key={q.id} className="td"><div className="flex flex-wrap gap-1.5">{q.status !== 'Withdrawn' && <Button size="sm" variant={q.status === 'Selected' ? 'secondary' : 'primary'} disabled={q.stale || q.status === 'Selected'} onClick={() => setPick(q)}>{q.status === 'Selected' ? 'Selected' : 'Select this quotation'}</Button>}<Button size="sm" variant="ghost" onClick={() => setEdit(q)}>Revise</Button><Button size="sm" variant="ghost" onClick={() => setWd(q)}>Withdraw</Button></div></td>)}</tr>}
            </tbody></table></div></Card>)}
        {(c.history || []).length > 0 && <Card className="mt-4" title="Selection history"><ul className="space-y-1.5 text-sm">{c.history.map((h) => <li key={h._id} className="flex flex-wrap gap-x-2"><Mono>{h.comparisonNumber}</Mono><span>{h.selectedVendorName} — {rs(h.selectedTotal)}</span><span className="text-slate-500">“{h.reason}” · {h.selectedByName}, {fmtDateTime(h.selectedAt)}</span>{h.active ? <Badge tone="green">Current</Badge> : <Badge tone="slate">Replaced</Badge>}</li>)}</ul></Card>}
        {c.quotations.length > 0 && <Card className="mt-4"><p className="mb-2 text-xs text-slate-500">Attach a vendor's quotation document (PDF or photo) to its record:</p>{c.quotations.map((q) => <div key={q.id} className="mb-3"><p className="mb-1 text-xs font-bold text-slate-600">{q.vendorName} · {q.quotationNumber}</p><Docs type="VendorQuotation" id={q.id} canUpload={manage} /></div>)}</Card>}
        <ConfirmDialog open={!!pick} onClose={() => setPick(null)} title={`Select ${pick?.vendorName}?`} message={pick ? `Total ${rs(pick.total)}. Your reason is recorded with this comparison.` : ''} reason reasonLabel="Why this vendor?" confirmLabel="Select quotation" busy={busy} onConfirm={choose} />
        <ConfirmDialog open={!!wd} onClose={() => setWd(null)} danger title="Withdraw this quotation?" reason confirmLabel="Withdraw" busy={busy} onConfirm={withdraw} />
        {edit && reqG.data && <QuotationFormLoader id={edit.id} request={reqG.data} onClose={() => setEdit(null)} onDone={() => { setEdit(null); all(); }} />}
      </>)}</Async>
    </div>
  );
}
function QuotationFormLoader({ id, request, onClose, onDone }) { const q = useGet(`/purchase/quotations/${id}`); return q.data ? <QuotationForm quotation={q.data} request={request} onClose={onClose} onDone={onDone} /> : null; }
