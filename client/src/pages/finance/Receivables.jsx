import { useRef, useState } from 'react';
import { Briefcase } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Pills, Select, Table } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { FinNav, Notice, Search_, mn, dd, Stat, ExportButton, Mono, newKey, idem } from './shared';

export default function Receivables() {
  const can = useAuth((s) => s.can); const [type, setType] = useState(''); const [search, setSearch] = useState(''); const g = useGet('/finance/receivables', { partyType: type || undefined, search: search || undefined });
  const [link, setLink] = useState(false); const [pay, setPay] = useState(null); const [hist, setHist] = useState(null); const settings = useGet('/finance/settings');
  return (
    <div><FinNav />
      <PageHeader title="Corporate & travel-agent receivables" subtitle="What companies and travel agents owe, with partial payments and ageing" actions={<span className="flex gap-2"><ExportButton report="receivables" params={{ partyType: type || undefined }} />{can('finance.receivables.manage') && <Button onClick={() => setLink(true)}>Bill a folio to a party</Button>}</span>} />
      <Notice tone="blue" title="Credit terms are not set">{g.data?.terms.note} Parties are the company / agent names already on the guest profile — no separate master record is created. A payment from a party is recorded as a normal payment on the guest folio, so it is counted once.</Notice>
      <div className="mb-3 flex flex-wrap items-end gap-3"><Pills items={[{ key: '', label: 'All' }, { key: 'corporate', label: 'Corporate' }, { key: 'travel-agent', label: 'Travel agents' }]} value={type} onChange={setType} /><Search_ value={search} onChange={setSearch} placeholder="Party, folio, guest, invoice" /></div>
      <Async state={g} empty={<Card><EmptyState icon={Briefcase} title="No receivables" text="When a folio is billed to a company or travel agent, it appears here until paid." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Total outstanding" value={mn(d.totals.outstandingMinor)} tone="amber" /><Kpi label="Corporate" value={mn(d.totals.corporateOutstandingMinor)} /><Kpi label="Travel agents" value={mn(d.totals.travelAgentOutstandingMinor)} /><Kpi label="Received so far" value={mn(d.totals.receivedMinor)} tone="green" sub={`of ${mn(d.totals.billedMinor)} billed`} /></div>
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0"><Card title="Ageing (days since billed)" pad={false}><Table rows={d.ageing} rowKey="bucket" columns={[{ header: 'Days', key: 'bucket' }, { header: 'Corporate', render: (r) => mn(r.corporateMinor) }, { header: 'Travel agents', render: (r) => mn(r.travelAgentMinor) }, { header: 'Total', render: (r) => <b>{mn(r.totalMinor)}</b> }]} /></Card>
          <Card title="By party" pad={false}><Table rows={d.parties} rowKey="party" columns={[{ header: 'Party', render: (r) => <span>{r.party}<span className="block text-xs text-slate-500">{r.partyType}</span></span> }, { header: 'Billed', render: (r) => mn(r.billedMinor) }, { header: 'Outstanding', render: (r) => <b>{mn(r.outstandingMinor)}</b> }]} /></Card></div>
        <Card className="mt-4" title="Billed folios" pad={false}><Table rows={d.rows} columns={[{ header: 'Reference', render: (r) => <span><Mono>{r.linkNumber}</Mono><span className="block text-xs text-slate-500">{r.folioNumber} · {r.guestName}{r.invoiceRef ? ` · ${r.invoiceRef}` : ''}</span></span> }, { header: 'Party', render: (r) => <span>{r.partyName}<span className="block text-xs text-slate-500">{r.partyType}</span></span> }, { header: 'Billed', render: (r) => <span>{mn(r.billedMinor)}<span className="block text-xs text-slate-500">{dd(r.billedDate)}</span></span> },
          { header: 'Received', render: (r) => mn(r.receivedMinor) }, { header: 'Outstanding', render: (r) => <b>{mn(r.outstandingMinor)}</b> }, { header: 'Age / due', render: (r) => <span className="text-xs">{r.ageDays}d ({r.ageBucket})<span className="block"><Badge tone={r.dueStatus === 'Overdue' ? 'red' : 'slate'}>{r.dueStatus}</Badge>{r.dueDate ? ` ${dd(r.dueDate)}` : ''}</span></span> },
          { header: '', render: (r) => <span className="flex gap-1"><Button size="sm" variant="secondary" onClick={() => setHist(r._id)}>History</Button>{can('finance.receivables.manage') && r.outstandingMinor > 0 && <Button size="sm" onClick={() => setPay(r)}>Record payment</Button>}</span> }]} /></Card></>)}</Async>
      {link && <LinkModal onClose={() => setLink(false)} onDone={() => { setLink(false); g.reload(); }} />}
      {pay && <PayModal row={pay} methods={settings.data?.paymentMethods || []} onClose={() => setPay(null)} onDone={() => { setPay(null); g.reload(); }} />}
      <History id={hist} onClose={() => setHist(null)} />
    </div>
  );
}
function LinkModal({ onClose, onDone }) {
  const c = useGet('/finance/receivables/candidates'); const [sel, setSel] = useState(''); const [type, setType] = useState('corporate'); const [name, setName] = useState(''); const [amt, setAmt] = useState(''); const [inv, setInv] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const row = (c.data || []).find((x) => x.folio === sel);
  const go = async () => { setErr(''); try { await run(() => api.post('/finance/receivables', { folio: sel, partyType: type, partyName: name, billedAmount: amt === '' ? '' : Number(amt), invoiceRef: inv })); toast.success('Folio billed to the party'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title="Bill a folio to a corporate / travel agent" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!sel} onClick={go}>Create receivable</Button></>}>
    <Async state={c} empty={<p className="text-sm text-slate-500">No unbilled folio with an outstanding balance and a company / agent on the guest profile.</p>}>{(rows) => (<>
      <Field label="Folio" required><Select value={sel} onChange={(e) => { setSel(e.target.value); const r = rows.find((x) => x.folio === e.target.value); if (r) { setType(r.corporate ? 'corporate' : 'travel-agent'); setName(r.corporate || r.travelAgent || ''); } }}><option value="">Choose…</option>{rows.map((r) => <option key={r.folio} value={r.folio}>{r.folioNumber} · {r.guest} · {mn(r.outstandingMinor)} · {r.corporate || r.travelAgent}</option>)}</Select></Field>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Party type"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="corporate">Corporate</option><option value="travel-agent">Travel agent</option></Select></Field><Field label="Party name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>
        <Field label={`Amount billed (₹)${row ? ` — default ${mn(row.outstandingMinor)}` : ''}`}><Input type="number" min="0.01" step="0.01" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field><Field label="Invoice / bill reference"><Input value={inv} onChange={(e) => setInv(e.target.value)} maxLength={60} /></Field></div></>)}</Async>
    {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}</Modal>;
}
function PayModal({ row, methods, onClose, onDone }) {
  const [amount, setAmount] = useState(''); const [method, setMethod] = useState(''); const [reference, setReference] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState(''); const key = useRef(newKey());
  const go = async () => { setErr(''); try { await run(() => api.post(`/finance/receivables/${row._id}/payments`, { amount: Number(amount), method, reference }, idem(key.current))); toast.success('Payment recorded'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title={`Payment from ${row.partyName}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!amount || !method} onClick={go}>Record payment</Button></>}>
    <p className="mb-3 text-sm text-slate-600">{row.folioNumber} · outstanding {mn(row.outstandingMinor)}. Partial payments are fine; the amount cannot exceed what is owed.</p>
    <Field label="Amount (₹)" required><Input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field><Field label="Method" className="mt-3" required><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Choose…</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select></Field><Field label="Reference (UTR / cheque no.)" className="mt-3"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></Field>{err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}</Modal>;
}
function History({ id, onClose }) {
  const g = useGet(id ? `/finance/receivables/${id}` : null); if (!id) return null;
  return <Modal open onClose={onClose} title="Payment history" size="lg"><Async state={g}>{(d) => (<><p className="mb-3 text-sm text-slate-600">{d.partyName} · {d.folioNumber} · billed {mn(d.billedMinor)} · outstanding {mn(d.outstandingMinor)}</p>
    <Table rows={d.payments} columns={[{ header: 'No.', render: (p) => <Mono>{p.settlementNumber}</Mono> }, { header: 'Received', render: (p) => dd(p.receivedAt || p.createdAt) }, { header: 'Method', render: (p) => `${p.method}${p.reference ? ` · ${p.reference}` : ''}` }, { header: 'By', key: 'byName' }, { header: 'Amount', render: (p) => <b>{mn(p.amountMinor)}</b> }, { header: 'Status', render: (p) => <Stat status={p.status} /> }]} empty={<p className="p-3 text-sm text-slate-500">No payments yet.</p>} /></>)}</Async></Modal>;
}
