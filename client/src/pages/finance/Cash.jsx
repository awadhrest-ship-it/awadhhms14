import { useRef, useState } from 'react';
import { Wallet } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Field, Input, Kpi, PageHeader, Pills, Select, Table, Textarea, Switch } from '../../components/ui';
import { Drawer, Modal } from '../../components/feedback';
import { FinNav, Notice, Filters, usePeriod, mn, dt, Stat, ExportButton, Mono, newKey, idem } from './shared';

export default function Cash() {
  const can = useAuth((s) => s.can); const mgr = can('finance.cash.shift.manage') || can('finance.cash.report.view');
  const [tab, setTab] = useState('shifts'); const [f, set, q] = usePeriod({ status: '' });
  const shifts = useGet('/finance/cash/shifts', { ...q, search: undefined }, [tab]); const counters = useGet('/finance/cash/counters'); const rep = useGet(mgr && tab === 'reports' ? '/finance/cash/closing-report' : null, { from: q.from, to: q.to });
  const [open, setOpen] = useState(false); const [sel, setSel] = useState(null);
  const mine = shifts.data?.mine;
  const tabs = [{ key: 'shifts', label: 'Shifts' }, ...(mgr ? [{ key: 'reports', label: 'Closing & mismatch reports' }] : []), ...(can('finance.cash.counter.manage') ? [{ key: 'counters', label: 'Counters' }] : [])];
  return (
    <div><FinNav />
      <PageHeader title="Cash counters & cashier closing" subtitle="Expected cash is calculated by the server from recorded cash transactions" actions={<span className="flex gap-2">{mgr && <ExportButton report="cash-closing" params={{ from: q.from, to: q.to }} />}{can('finance.cash.shift.open') && !mine && <Button onClick={() => setOpen(true)}>Open my shift</Button>}</span>} />
      <Pills items={tabs} value={tab} onChange={setTab} className="mb-3" />
      {tab === 'shifts' && (<>
        {mine && <Notice tone="green" title="You have an open shift">Open it below to see the live expected cash, request adjustments, or close it with your counted cash.</Notice>}
        <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}><label className="text-xs font-semibold text-slate-600">Status<Select value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">All</option><option>Open</option><option>Closed</option></Select></label></Filters>
        <Async state={shifts} empty={<Card><EmptyState icon={Wallet} title="No shifts" text="Open a cashier shift on a counter to start tracking cash." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (
          <Card pad={false}><Table rows={d.rows} onRow={(r) => setSel(r._id)} columns={[{ header: 'Shift', render: (r) => <span><Mono>{r.shiftNumber}</Mono><span className="block text-xs text-slate-500">{r.counter} · {r.cashier}{r.label ? ` · ${r.label}` : ''}</span></span> }, { header: 'Opened', render: (r) => dt(r.openedAt) }, { header: 'Opening', render: (r) => mn(r.openingMinor) },
            { header: 'Expected', render: (r) => (r.status === 'Closed' ? mn(r.expectedMinor) : '—') }, { header: 'Counted', render: (r) => (r.status === 'Closed' ? mn(r.countedMinor) : '—') }, { header: 'Difference', render: (r) => (r.status === 'Closed' ? <span className={r.differenceMinor ? 'font-bold text-red-600' : ''}>{r.result} {r.differenceMinor ? mn(Math.abs(r.differenceMinor)) : ''}</span> : '—') }, { header: 'Status', render: (r) => <Stat status={r.status} /> }]} /></Card>)}</Async></>)}
      {tab === 'reports' && <Reports rep={rep} />}
      {tab === 'counters' && <Counters g={counters} />}
      {open && <OpenShift counters={(counters.data || []).filter((c) => c.active)} onClose={() => setOpen(false)} onDone={() => { setOpen(false); shifts.reload(); }} />}
      <ShiftDrawer id={sel} onClose={() => setSel(null)} onChanged={() => shifts.reload()} />
    </div>
  );
}
function OpenShift({ counters, onClose, onDone }) {
  const [counter, setCounter] = useState(''); const [amount, setAmount] = useState(''); const [label, setLabel] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState(''); const key = useRef(newKey());
  const go = async () => { setErr(''); try { await run(() => api.post('/finance/cash/shifts', { counter, openingAmount: Number(amount), label }, idem(key.current))); toast.success('Shift opened'); onDone(); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title="Open cashier shift" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!counter || amount === ''} onClick={go}>Open shift</Button></>}>
    <Field label="Counter" required><Select value={counter} onChange={(e) => setCounter(e.target.value)}><option value="">Choose…</option>{counters.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}</Select></Field>
    <Field label="Opening cash in the drawer (₹)" className="mt-3" required><Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
    <Field label="Shift label (free text)" className="mt-3"><Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="Optional - shift names and timings are not fixed by the hotel yet" /></Field>
    {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}</Modal>;
}
function ShiftDrawer({ id, onClose, onChanged }) {
  const can = useAuth((s) => s.can); const user = useAuth((s) => s.user); const g = useGet(id ? `/finance/cash/shifts/${id}` : null); const d = g.data; const [counted, setCounted] = useState(''); const [note, setNote] = useState(''); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const [adj, setAdj] = useState({ direction: 'out', amount: '', reason: '' }); const ck = useRef(newKey());
  const own = d && String(d.cashier) === String(user?.id); const live = d?.live;
  const close = async () => { setErr(''); try { await run(() => api.post(`/finance/cash/shifts/${id}/close`, { countedAmount: Number(counted), note }, idem(ck.current))); toast.success('Shift closed'); setCounted(''); g.reload(); onChanged(); } catch (e) { setErr(e.message); } };
  const reqAdj = async () => { setErr(''); try { await run(() => api.post(`/finance/cash/shifts/${id}/adjustments`, { ...adj, amount: Number(adj.amount) }, idem(newKey()))); toast.success('Adjustment requested'); setAdj({ direction: 'out', amount: '', reason: '' }); g.reload(); } catch (e) { setErr(e.message); } };
  const decide = async (a, approve) => { setErr(''); try { await run(() => api.post(`/finance/cash/adjustments/${a._id}/decide`, { approve, note: approve ? undefined : 'Rejected' })); g.reload(); onChanged(); } catch (e) { setErr(e.message); } };
  return (
    <Drawer open={!!id} onClose={onClose} title={d ? `${d.shiftNumber} — ${d.counterName}` : 'Shift'} subtitle={d ? `${d.cashierName} · opened ${dt(d.openedAt)}` : ''} width="max-w-xl">
      <Async state={g}>{() => d && (<div className="space-y-4 text-sm">
        {d.status === 'Open' ? (<>
          <div className="grid grid-cols-2 gap-2"><Kpi label="Opening" value={mn(live.openingMinor)} /><Kpi label="Expected cash now" value={mn(live.expectedMinor)} big /><Kpi label="Cash received" value={mn(live.cashInMinor)} tone="green" sub={`${live.counts.in} transaction(s)`} /><Kpi label="Cash paid out" value={mn(live.cashOutMinor)} tone="amber" sub={`${live.counts.out} transaction(s)`} /></div>
          <p className="text-xs text-slate-500">Adjustments (approved): {mn(live.adjustmentsMinor)}. Only cash methods recorded by this cashier during the shift are counted; card / UPI / bank, room-service postings and other cashiers’ money are not.</p>
          <Card title="Included transactions" pad={false}><Table dense rows={live.lines} rowKey="sourceRef" columns={[{ header: 'Reference', render: (r) => <Mono>{r.sourceRef}</Mono> }, { header: 'What', render: (r) => <span className="text-xs">{r.label}</span> }, { header: '±', render: (r) => <span className={r.direction === 'in' ? 'text-green-700' : 'text-red-600'}>{r.direction === 'in' ? '+' : '−'}{mn(r.amountMinor)}</span> }]} empty={<p className="p-3 text-xs text-slate-500">No cash transactions yet.</p>} /></Card>
          {(own || can('finance.cash.shift.manage')) && <Card title="Close shift"><Field label="Cash counted in the drawer (₹)" required><Input type="number" min="0" step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field><Field label="Note" className="mt-2"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} /></Field>
            <p className="mt-2 text-xs text-slate-500">The system recalculates the expected cash at the moment of closing and stores an unchangeable closing record. {!own && 'You are closing another cashier’s shift as a manager.'}</p><Button className="mt-3" loading={busy} disabled={counted === ''} onClick={close}>Close shift</Button></Card>}
        </>) : (<>
          <div className="grid grid-cols-2 gap-2"><Kpi label="Expected" value={mn(d.closing.expectedMinor)} /><Kpi label="Counted" value={mn(d.closing.countedMinor)} /><Kpi label={d.closing.result} value={mn(Math.abs(d.closing.differenceMinor))} tone={d.closing.differenceMinor ? 'red' : 'green'} sub={`closed ${dt(d.closing.closedAt)} by ${d.closing.closedByName}`} /><Kpi label="After reconciliation" value={mn(d.reconciledDifferenceMinor)} sub={`post-close entries ${mn(d.postCloseAdjustmentsMinor)}`} /></div>
          <Notice tone="blue" title="Closing record is permanent">Figures above are frozen. Late entries and approved post-close adjustments are shown separately; the original payments and this closing are never edited.</Notice>
          <Card title="Frozen snapshot" pad={false}><Table dense rows={d.closing.snapshot.lines || []} rowKey="sourceRef" columns={[{ header: 'Reference', render: (r) => <Mono>{r.sourceRef}</Mono> }, { header: 'What', render: (r) => <span className="text-xs">{r.label}</span> }, { header: '±', render: (r) => <span>{r.direction === 'in' ? '+' : '−'}{mn(r.amountMinor)}</span> }]} empty={<p className="p-3 text-xs text-slate-500">No cash transactions.</p>} /></Card>
          {d.lateEntries?.length > 0 && <Notice title={`${d.lateEntries.length} cash entr${d.lateEntries.length > 1 ? 'ies were' : 'y was'} recorded inside this shift's window after it closed`}>Not part of the snapshot. Review and reconcile with an adjustment if needed.</Notice>}
        </>)}
        <Card title="Cash adjustments" pad={false}><Table dense rows={d.adjustments} columns={[{ header: 'No.', render: (a) => <Mono>{a.adjustmentNumber}</Mono> }, { header: 'Effect', render: (a) => `${a.direction === 'in' ? '+' : '−'}${mn(a.amountMinor)}` }, { header: 'Reason', render: (a) => <span className="text-xs">{a.reason}{a.phase === 'post-close' ? ' (post-close)' : ''}</span> }, { header: 'Status', render: (a) => <Stat status={a.status} /> },
          { header: '', render: (a) => a.status === 'Pending' && can('finance.cash.adjust.approve') ? <span className="flex gap-1"><Button size="sm" onClick={() => decide(a, true)}>Approve</Button><Button size="sm" variant="secondary" onClick={() => decide(a, false)}>Reject</Button></span> : null }]} empty={<p className="p-3 text-xs text-slate-500">None.</p>} /></Card>
        {((d.status === 'Open' && (own ? can('finance.cash.adjust.request') : can('finance.cash.shift.manage'))) || (d.status === 'Closed' && can('finance.cash.shift.manage'))) && <Card title={d.status === 'Closed' ? 'Reconcile after closing' : 'Request an adjustment'}><div className="grid gap-2 sm:grid-cols-3"><Select value={adj.direction} onChange={(e) => setAdj({ ...adj, direction: e.target.value })}><option value="out">Cash taken out (−)</option><option value="in">Cash added (+)</option></Select><Input type="number" min="0.01" step="0.01" placeholder="Amount ₹" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /><Button loading={busy} disabled={!adj.amount || adj.reason.trim().length < 5} onClick={reqAdj}>Request</Button></div><Textarea className="mt-2" placeholder="Reason (required)" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Card>}
        {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
      </div>)}</Async>
    </Drawer>
  );
}
function Reports({ rep }) {
  return <Async state={rep}>{(d) => (<>
    <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Closed shifts" value={d.totals.shifts} /><Kpi label="Shortage" value={mn(d.totals.shortageMinor)} tone="red" /><Kpi label="Excess" value={mn(d.totals.excessMinor)} tone="amber" /><Kpi label="Unclosed shifts" value={d.unclosed.length} tone={d.unclosed.length ? 'red' : 'green'} /></div>
    <Notice title="Attribution limit">{d.limitation}</Notice>
    {d.unattributedCash.count > 0 && <Notice tone="red" title={`${d.unattributedCash.count} cash transaction(s) were recorded by someone without an open cashier shift`}>Received {mn(d.unattributedCash.inMinor)} · paid out {mn(d.unattributedCash.outMinor)}. They are not counted in any shift.</Notice>}
    <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
      <Card title="Cashier-wise" pad={false}><Table rows={d.byCashier} rowKey="key" columns={[{ header: 'Cashier', key: 'key' }, { header: 'Shifts', key: 'shifts' }, { header: 'Shortage', render: (r) => mn(r.shortageMinor) }, { header: 'Excess', render: (r) => mn(r.excessMinor) }]} empty={<p className="p-3 text-xs text-slate-500">No closed shifts.</p>} /></Card>
      <Card title="Counter-wise" pad={false}><Table rows={d.byCounter} rowKey="key" columns={[{ header: 'Counter', key: 'key' }, { header: 'Shifts', key: 'shifts' }, { header: 'Shortage', render: (r) => mn(r.shortageMinor) }, { header: 'Excess', render: (r) => mn(r.excessMinor) }]} empty={<p className="p-3 text-xs text-slate-500">No closed shifts.</p>} /></Card>
      <Card title="Date-wise" pad={false}><Table rows={d.byDate} rowKey="key" columns={[{ header: 'Date', key: 'key' }, { header: 'Shifts', key: 'shifts' }, { header: 'Expected', render: (r) => mn(r.expectedMinor) }, { header: 'Net difference', render: (r) => mn(r.netDifferenceMinor) }]} empty={<p className="p-3 text-xs text-slate-500">No closed shifts.</p>} /></Card>
      <Card title="Unclosed shifts" pad={false}><Table rows={d.unclosed} columns={[{ header: 'Shift', render: (r) => <Mono>{r.shiftNumber}</Mono> }, { header: 'Cashier', key: 'cashier' }, { header: 'Counter', key: 'counter' }, { header: 'Opened', render: (r) => dt(r.openedAt) }]} empty={<p className="p-3 text-xs text-slate-500">Every shift in this period is closed.</p>} /></Card></div>
    <Card className="mt-4" title="Closing history" pad={false}><Table rows={d.rows} columns={[{ header: 'Shift', render: (r) => <Mono>{r.shiftNumber}</Mono> }, { header: 'Closed', render: (r) => dt(r.closedAt) }, { header: 'Counter / cashier', render: (r) => `${r.counter} · ${r.cashier}` }, { header: 'Expected', render: (r) => mn(r.expectedMinor) }, { header: 'Counted', render: (r) => mn(r.countedMinor) }, { header: 'Result', render: (r) => <Stat status={r.result} /> }, { header: 'Difference', render: (r) => mn(r.differenceMinor) }, { header: 'After reconciliation', render: (r) => mn(r.reconciledDifferenceMinor) }]} empty={<p className="p-3 text-xs text-slate-500">No closings.</p>} /></Card></>)}</Async>;
}
function Counters({ g }) {
  const [edit, setEdit] = useState(null); const [run, busy] = useAction(); const [err, setErr] = useState('');
  const save = async () => { setErr(''); try { const body = { code: edit.code, name: edit.name, kind: edit.kind, coverageNote: edit.coverageNote, active: edit.active }; await run(() => (edit._id ? api.put(`/finance/cash/counters/${edit._id}`, body) : api.post('/finance/cash/counters', body))); toast.success('Saved'); setEdit(null); g.reload(); } catch (e) { setErr(e.message); } };
  return (<>
    <Notice title="What a counter covers is not decided yet">The hotel named a Reception counter and one common counter. What the common counter covers, how many cashiers and shifts exist are open questions — record them here as free text; nothing is assumed.</Notice>
    <div className="mb-3"><Button onClick={() => setEdit({ code: '', name: '', kind: 'Other', coverageNote: '', active: true })}>Add counter</Button></div>
    <Async state={g}>{(rows) => <Card pad={false}><Table rows={rows} columns={[{ header: 'Code', render: (r) => <Mono>{r.code}</Mono> }, { header: 'Counter', key: 'name' }, { header: 'Kind', key: 'kind' }, { header: 'Coverage (free text)', render: (r) => r.coverageNote || <span className="text-slate-400">not defined</span> }, { header: 'Active', render: (r) => <Badge tone={r.active ? 'green' : 'slate'}>{r.active ? 'active' : 'inactive'}</Badge> }, { header: '', render: (r) => <Button size="sm" variant="secondary" onClick={() => setEdit({ ...r })}>Edit</Button> }]} /></Card>}</Async>
    {edit && <Modal open onClose={() => setEdit(null)} title={edit._id ? 'Edit counter' : 'New counter'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={!edit.code || !edit.name} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Code" required><Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} maxLength={20} /></Field><Field label="Name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={60} /></Field>
        <Field label="Kind"><Select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}><option>Reception</option><option>Common</option><option>Other</option></Select></Field><Field label="Status"><Switch checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active" /></Field></div>
      <Field label="What it covers (free text)" className="mt-3"><Textarea value={edit.coverageNote || ''} onChange={(e) => setEdit({ ...edit, coverageNote: e.target.value })} maxLength={300} /></Field>{err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}</Modal>}</>);
}
