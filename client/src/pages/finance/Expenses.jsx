import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Receipt as ReceiptIcon, Paperclip } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api, { apiError } from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { ConfirmDialog, Modal } from '../../components/feedback';
import { DEPARTMENTS } from '../../utils/constants';
import { FinNav, Notice, Filters, Search_, usePeriod, mn, dd, Stat, ExportButton, Mono, todayISO, newKey, idem } from './shared';

export default function Expenses() {
  const can = useAuth((s) => s.can); const [f, set, q] = usePeriod({ status: '', department: '' }); const g = useGet('/finance/expenses', q); const st = useGet('/finance/settings');
  const [form, setForm] = useState(false); const [pay, setPay] = useState(null); const [cancel, setCancel] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const doCancel = async (reason) => { setErr(''); try { await run(() => api.post(`/finance/expenses/${cancel._id}/cancel`, { reason })); toast.success('Expense cancelled'); setCancel(null); g.reload(); } catch (e) { setErr(e.message); } };
  const attach = async (e, file) => { if (!file) return; try { await api.post(`/finance/expenses/${e._id}/files`, file, { headers: { 'Content-Type': file.type }, params: { name: file.name } }); toast.success('Receipt attached'); g.reload(); } catch (x) { toast.error(apiError(x).message); } };
  return (
    <div><FinNav />
      <PageHeader title="Expenses" subtitle="Requested → approved → paid. Only paid expenses reach cash closing and profit & loss" actions={<span className="flex gap-2"><ExportButton report="expenses" params={q} />{can('finance.expense.create') && <Button onClick={() => setForm(true)}>New expense</Button>}</span>} />
      <Notice tone="blue" title="Approval">Every expense needs approval from a General Manager or Owner in <Link to="/approvals" className="underline">Approvals</Link> (no thresholds are set unless the hotel configures them). Vendor invoices are paid through Purchase, not here — recording them here would count them twice.</Notice>
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Number, description, reference" />
        <label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option>{['Requested', 'Approved', 'Paid', 'Rejected', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></label></Filters>
      <Async state={g} empty={<Card><EmptyState icon={ReceiptIcon} title="No expenses" text="Create an expense to send it for approval." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">{['Requested', 'Approved', 'Paid'].map((s) => { const x = d.summary.byStatus.find((b) => b.status === s); return <Kpi key={s} label={s === 'Requested' ? 'Requested (awaiting approval)' : s === 'Approved' ? 'Approved (recorded, unpaid)' : 'Paid'} value={mn(x?.amountMinor || 0)} sub={`${x?.count || 0} expense(s)`} tone={s === 'Paid' ? 'green' : s === 'Requested' ? 'amber' : 'blue'} />; })}</div>
        <Card pad={false}><Table rows={d.rows} columns={[{ header: 'Expense', render: (r) => <span><Mono>{r.expenseNumber}</Mono><span className="block text-xs text-slate-500">{dd(r.expenseDate)} · {r.requestedByName}</span></span> }, { header: 'Department', render: (r) => <span>{r.department}<span className="block text-xs text-slate-500">{r.category || 'Uncategorised'}</span></span> },
          { header: 'Description', render: (r) => <span className="text-xs">{r.description}{r.reference ? ` · ${r.reference}` : ''}</span> }, { header: 'Amount', render: (r) => <b>{mn(r.amountMinor)}</b> }, { header: 'Status', render: (r) => <span><Stat status={r.status} />{r.decidedByName && <span className="block text-xs text-slate-500">{r.decidedByName}</span>}</span> },
          { header: 'Receipts', render: (r) => <label className="inline-flex cursor-pointer items-center gap-1 text-xs text-brand-700"><Paperclip size={13} />{r.attachments || 0}{can('finance.expense.create') && !['Rejected', 'Cancelled'].includes(r.status) && <><span className="underline">add</span><input type="file" className="sr-only" accept="image/*,application/pdf" onChange={(e) => attach(r, e.target.files[0])} /></>}</label> },
          { header: '', render: (r) => <span className="flex gap-1">{r.status === 'Approved' && can('finance.expense.pay') && <Button size="sm" onClick={() => setPay(r)}>Record payment</Button>}{['Requested', 'Approved'].includes(r.status) && <Button size="sm" variant="secondary" onClick={() => setCancel(r)}>Cancel</Button>}</span> }]} /></Card></>)}</Async>
      {form && <ExpenseForm settings={st.data} onClose={() => setForm(false)} onDone={() => { setForm(false); g.reload(); }} />}
      {pay && <PayModal e={pay} settings={st.data} onClose={() => setPay(null)} onDone={() => { setPay(null); g.reload(); }} />}
      <ConfirmDialog open={!!cancel} onClose={() => setCancel(null)} onConfirm={doCancel} title="Cancel this expense?" message="A paid expense cannot be cancelled." confirmLabel="Cancel expense" danger reason busy={busy} error={err} />
    </div>
  );
}
function ExpenseForm({ settings, onClose, onDone }) {
  const [v, setV] = useState({ department: '', category: '', description: '', amount: '', expenseDate: todayISO(), paymentMethod: '', reference: '' }); const [run, busy] = useAction(); const [err, setErr] = useState(''); const key = useRef(newKey());
  const cats = settings?.expenses?.categories || []; const methods = settings?.expenses?.methods?.length ? settings.expenses.methods : settings?.paymentMethods || [];
  const s = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const go = async () => { setErr(''); try { await run(() => api.post('/finance/expenses', { ...v, amount: Number(v.amount) }, idem(key.current))); toast.success('Expense sent for approval'); onDone(); } catch (e) { setErr(e.message); } };
  return (
    <Modal open onClose={onClose} title="New expense" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!v.department || !v.description || !v.amount} onClick={go}>Send for approval</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Department" required><Select value={v.department} onChange={s('department')}><option value="">Choose…</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>
        <Field label={cats.length ? 'Category' : 'Category (none configured)'} required={!!cats.length}>{cats.length ? <Select value={v.category} onChange={s('category')}><option value="">Choose…</option>{cats.map((c) => <option key={c}>{c}</option>)}</Select> : <Input value={v.category} onChange={s('category')} maxLength={60} placeholder="Optional" />}</Field>
        <Field label="Amount (₹)" required><Input type="number" min="0.01" step="0.01" value={v.amount} onChange={s('amount')} /></Field>
        <Field label="Expense date" required><Input type="date" max={todayISO()} value={v.expenseDate} onChange={s('expenseDate')} /></Field>
        <Field label="Intended payment method"><Select value={v.paymentMethod} onChange={s('paymentMethod')}><option value="">—</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Reference / bill no."><Input value={v.reference} onChange={s('reference')} maxLength={80} /></Field></div>
      <Field label="Description" className="mt-3" required><Textarea value={v.description} onChange={s('description')} maxLength={500} /></Field>
      <p className="mt-2 text-xs text-slate-500">After saving you can attach the bill or receipt from the list.</p>
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}
function PayModal({ e, settings, onClose, onDone }) {
  const methods = settings?.expenses?.methods?.length ? settings.expenses.methods : settings?.paymentMethods || []; const [method, setMethod] = useState(e.paymentMethod || ''); const [reference, setReference] = useState(e.reference || ''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const go = async () => { setErr(''); try { await run(() => api.post(`/finance/expenses/${e._id}/pay`, { method, reference })); toast.success('Payment recorded'); onDone(); } catch (x) { setErr(x.message); } };
  return (
    <Modal open onClose={onClose} title={`Record payment — ${e.expenseNumber}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!method} onClick={go}>Confirm {mn(e.amountMinor)} paid</Button></>}>
      <p className="mb-3 text-sm text-slate-600">Record this once the money has really been paid. Cash payments count towards the paying person’s open cashier shift.</p>
      <Field label="Method" required><Select value={method} onChange={(x) => setMethod(x.target.value)}><option value="">Choose…</option>{methods.map((m) => <option key={m}>{m}</option>)}</Select></Field>
      <Field label="Reference" className="mt-3"><Input value={reference} onChange={(x) => setReference(x.target.value)} maxLength={80} /></Field>
      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
    </Modal>
  );
}
