import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BedDouble } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Kpi, PageHeader, Pills, Select, Table } from '../../components/ui';
import { Search_ } from '../finance/shared';
import { NaNav, DateBar, useAuditCtx, STATE_TONE, STATE_LABEL, closeTone, Findings, StoreVerification, ConfirmBox, Notice, Mono, mn, dt, dd, AUDIT_TONE } from './shared';

const Head = ({ ctx, title, subtitle, children }) => (<><NaNav /><PageHeader title={title} subtitle={subtitle} />
  <DateBar date={ctx.date} setDate={ctx.setDate} shown={ctx.shown} suggested={ctx.suggested}><Badge tone={AUDIT_TONE[ctx.audit?.status || 'Not Started']}>{ctx.audit?.status || 'Not Started'}</Badge>{children}</DateBar></>);

/* ------------------------------------------------------------------ room charges */
export function RoomCharges() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const [all, setAll] = useState(false);
  const g = useGet(ctx.ready ? '/night-audit/room-charges' : null, { date: ctx.shown, status: status || undefined, search: q || undefined, includeIneligible: all ? 'true' : undefined }, [ctx.audit?.steps?.roomCharges?.runAt]);
  const [run, busy] = useAction(); const [dlg, setDlg] = useState(null); const open = ctx.audit?.status === 'In Progress'; const canApply = can('nightaudit.charges.apply') && open;
  const post = (reservationId) => run(() => api.post(`/night-audit/audits/${ctx.shown}/room-charges`, reservationId ? { reservationId } : {})).then((r) => { const t = r.data.data.tally; toast.success(`Posted ${t.posted} · already on folio ${t.alreadyOnFolio} · already recorded ${t.skippedAlreadyPosted} · failed ${t.failed} · cannot be priced ${t.unresolvable}`); setDlg(null); g.reload(); ctx.reloadAudit(); }).catch((e) => { toast.error(e.message); setDlg(null); g.reload(); });
  return (<div><Head ctx={ctx} title="Nightly room charges" subtitle="Each in-house night is charged once, using the reservation's own price, to the guest's existing folio">
    {canApply && <Button onClick={() => setDlg('all')}>Apply nightly room charges</Button>}</Head>
    {!ctx.audit && <Notice tone="amber" title="The audit for this date has not been started">Start it from the Audit overview to apply charges. The table below only previews what would happen.</Notice>}
    <Notice tone="blue" title="Nothing is ever charged twice">Nights already on the folio (for example prepaid at check-in) are recorded as “Already on folio”. Retrying, refreshing or double-clicking returns the existing result. A night whose price cannot be determined is shown as “Cannot be priced” - it is never guessed.</Notice>
    <div className="mb-3 flex flex-wrap items-end gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-200"><Search_ value={q} onChange={setQ} placeholder="Reservation, room, guest, folio" />
      <label className="text-xs font-semibold text-slate-600">Status<Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['Pending', 'Posted', 'AlreadyOnFolio', 'Failed', 'Unresolvable', 'Ineligible'].map((s) => <option key={s} value={s}>{STATE_LABEL[s] || s}</option>)}</Select></label>
      <label className="flex items-center gap-2 pb-2 text-xs font-semibold text-slate-600"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Include guests not charged tonight</label></div>
    <Async state={g} empty={<Card><EmptyState icon={BedDouble} title="No in-house reservations for this night" text="Only checked-in guests are candidates for a nightly room charge." /></Card>} isEmpty={(d) => !d.rows.length}>{(d) => (<>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Posted" value={d.summary.posted} sub={mn(d.summary.postedMinor)} tone="green" /><Kpi label="Already on folio" value={d.summary.alreadyOnFolio} /><Kpi label="Pending" value={d.summary.pending} tone={d.summary.pending ? 'amber' : 'slate'} /><Kpi label="Failed" value={d.summary.failed} tone={d.summary.failed ? 'red' : 'slate'} /><Kpi label="Cannot be priced" value={d.summary.unresolvable} tone={d.summary.unresolvable ? 'red' : 'slate'} /></div>
      <Card pad={false}><Table rows={d.rows} rowKey="reservation" columns={[
        { header: 'Reservation', render: (r) => <Link className="text-brand-700 underline" to={`/reservations/${r.reservation}`}><Mono>{r.reservationNumber}</Mono></Link> },
        { header: 'Room', render: (r) => r.roomNumber || '—' }, { header: 'Guest', render: (r) => r.guestName || '—' },
        { header: 'Folio', render: (r) => (r.folio ? <Link className="text-brand-700 underline" to={`/bills/${r.folio}`}><Mono>{r.folioNumber}</Mono></Link> : '—') },
        { header: 'Night', render: (r) => (r.nights ? `${r.nightNumber} of ${r.nights}` : '—') },
        { header: 'Room charge', render: (r) => (r.state === 'Posted' ? mn(r.record.roomMinor) : r.plan === 'post' ? mn(r.roomMinor) : '—'), className: 'text-right' },
        { header: 'Tax / extra bed', render: (r) => (r.state === 'Posted' ? `${mn(r.record.taxMinor)} / ${mn(r.record.extraBedMinor)}` : r.plan === 'post' ? `${mn(r.taxMinor)} / ${mn(r.extraBedMinor)}` : '—'), className: 'text-right' },
        { header: 'Night total', render: (r) => <b>{r.state === 'Posted' ? mn(r.record.totalMinor) : r.plan === 'post' ? mn(r.totalMinor) : '—'}</b>, className: 'text-right' },
        { header: 'Status', render: (r) => <div><Badge tone={STATE_TONE[r.state]}>{STATE_LABEL[r.state] || r.state}</Badge>{(r.record?.error || r.record?.reason || r.reason || r.existing?.note) && <p className="mt-1 max-w-xs text-[11px] text-slate-500">{r.record?.error || r.record?.reason || r.reason || r.existing?.note}</p>}{r.record?.postedAt && <p className="text-[11px] text-slate-400">{dt(r.record.postedAt)} · {r.record.postedByName}</p>}</div> },
        { header: '', render: (r) => (canApply && ['Failed', 'Unresolvable', 'Pending'].includes(r.state) ? <Button size="sm" variant="secondary" onClick={() => post(r.reservation)}>{r.state === 'Failed' ? 'Retry' : 'Apply'}</Button> : null) },
      ]} /></Card></>)}</Async>
    <ConfirmBox open={dlg === 'all'} onClose={() => setDlg(null)} title={`Apply nightly room charges for ${dd(ctx.shown)}?`} confirm="Apply charges" busy={busy} onConfirm={() => post()}><p>Every eligible in-house reservation receives its charge for this night on its guest folio. Charges already posted are not repeated.</p></ConfirmBox>
  </div>);
}

/* ------------------------------------------------------------------ occupancy */
export function Occupancy() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const g = useGet(ctx.ready ? '/night-audit/occupancy' : null, { date: ctx.shown });
  return (<div><Head ctx={ctx} title="Occupancy verification" subtitle="Room status compared with reservations and check-ins. Findings are for investigation - nothing is changed automatically">
    <Button size="sm" variant="secondary" onClick={g.reload}>Refresh</Button><StoreVerification date={ctx.shown} kind="occupancy" audit={ctx.audit} canRun={can('nightaudit.execute')} onDone={() => { ctx.reloadAudit(); g.reload(); }} /></Head>
    <Async state={g}>{(d) => (<>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Occupied rooms" value={d.summary.occupiedRooms} /><Kpi label="Checked-in reservations" value={d.summary.checkedInGuests} sub={d.summary.occupiedRooms === d.summary.checkedInGuests ? 'matches occupied rooms' : 'differs from occupied rooms'} tone={d.summary.occupiedRooms === d.summary.checkedInGuests ? 'green' : 'amber'} /><Kpi label="Vacant & clean" value={d.summary.vacantClean} /><Kpi label="Vacant & dirty" value={d.summary.vacantDirty} /><Kpi label="Blocked / out of order" value={`${d.summary.blockedRooms} / ${d.summary.outOfOrderRooms}`} /></div>
      <Card title="Room status counts" className="mb-3"><div className="flex flex-wrap gap-2">{Object.entries(d.summary.byStatus).map(([k, v]) => <Badge key={k} tone="slate">{k}: {v}</Badge>)}</div></Card>
      <h3 className="mb-2 text-sm font-bold text-slate-700">Findings ({d.discrepancies.length})</h3><Findings items={d.discrepancies} empty="Room statuses and check-ins agree." />
      <h3 className="mb-2 mt-4 text-sm font-bold text-slate-700">In-house guests</h3>
      <Card pad={false}><Table rows={d.rows} rowKey="reservation" columns={[{ header: 'Reservation', render: (r) => <Link className="text-brand-700 underline" to={`/reservations/${r.reservation}`}><Mono>{r.reservationNumber}</Mono></Link> }, { header: 'Room', render: (r) => (r.room ? <Link className="text-brand-700 underline" to={`/rooms/${r.room}`}>{r.roomNumber}</Link> : '—') }, { header: 'Room status', key: 'roomStatus' }, { header: 'Guest', key: 'guestName' }, { header: 'Stay', render: (r) => `${dd(r.checkIn)} → ${dd(r.checkOut)}` }]} /></Card>
    </>)}</Async></div>);
}

/* ------------------------------------------------------------------ cashier */
export function Cashier() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const g = useGet(ctx.ready ? '/night-audit/cashier' : null, { date: ctx.shown });
  return (<div><Head ctx={ctx} title="Cashier closing verification" subtitle="Shown exactly as recorded by Finance (Phase 12). The audit never changes a cashier's declared closing">
    <Button size="sm" variant="secondary" onClick={g.reload}>Refresh</Button><StoreVerification date={ctx.shown} kind="cashier" audit={ctx.audit} canRun={can('nightaudit.execute')} onDone={() => { ctx.reloadAudit(); g.reload(); }} /></Head>
    <Async state={g}>{(d) => (<>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Shifts closed" value={d.summary.closed} tone="green" /><Kpi label="Shifts still open" value={d.summary.open} tone={d.summary.open ? 'amber' : 'slate'} /><Kpi label="Shortage / excess" value={`${mn(d.summary.shortageMinor)} / ${mn(d.summary.excessMinor)}`} tone={d.summary.withMismatch ? 'amber' : 'green'} sub={`${d.summary.withMismatch} shift(s) with a mismatch`} /><Kpi label="Pending adjustments" value={d.summary.pendingAdjustments} tone={d.summary.pendingAdjustments ? 'amber' : 'slate'} sub={`${d.summary.unattributed.count} cash transaction(s) outside a shift`} /></div>
      <Findings items={d.discrepancies} empty="Every cashier shift is closed and balanced." />
      <Card pad={false} className="mt-3"><Table rows={d.rows} rowKey="id" columns={[{ header: 'Shift', render: (r) => <Link className="text-brand-700 underline" to="/finance/cash"><Mono>{r.shiftNumber}</Mono></Link> }, { header: 'Cashier / counter', render: (r) => `${r.cashier} · ${r.counter}` }, { header: 'Business date', render: (r) => dd(r.businessDate) },
        { header: 'Opening', render: (r) => mn(r.openingMinor), className: 'text-right' }, { header: 'Expected', render: (r) => (r.expectedMinor != null ? mn(r.expectedMinor) : '—'), className: 'text-right' }, { header: 'Declared', render: (r) => (r.countedMinor != null ? mn(r.countedMinor) : '—'), className: 'text-right' },
        { header: 'Difference', render: (r) => (r.status === 'Closed' ? <Badge tone={r.differenceMinor ? 'amber' : 'green'}>{r.result} {r.differenceMinor ? mn(Math.abs(r.differenceMinor)) : ''}</Badge> : <Badge tone="amber">Open</Badge>) }, { header: 'Adjustments', render: (r) => (r.pendingAdjustments ? <Badge tone="amber">{r.pendingAdjustments} pending</Badge> : r.postCloseAdjustments ? `${r.postCloseAdjustments} after close` : '—') }, { header: 'Closed', render: (r) => (r.closedAt ? `${dt(r.closedAt)} · ${r.closedBy}${r.closedByManager ? ' (manager)' : ''}` : '—') }]} /></Card>
    </>)}</Async></div>);
}

/* ------------------------------------------------------------------ payments */
export function Payments() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const g = useGet(ctx.ready ? '/night-audit/payments' : null, { date: ctx.shown }); const [tab, setTab] = useState('payments');
  return (<div><Head ctx={ctx} title="Payment verification" subtitle="Guest payments, refunds and balances traced to the folio and to the Finance ledger. Read-only: no payment or ledger entry is created or changed">
    <Button size="sm" variant="secondary" onClick={g.reload}>Refresh</Button><StoreVerification date={ctx.shown} kind="payments" audit={ctx.audit} canRun={can('nightaudit.execute')} onDone={() => { ctx.reloadAudit(); g.reload(); }} /></Head>
    <Async state={g}>{(d) => (<>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Guest payments" value={mn(d.summary.totalMinor)} sub={`${d.summary.paymentCount} payment(s)`} tone="green" /><Kpi label="Refunds executed" value={mn(d.summary.refundsExecutedMinor)} sub={`${d.summary.refundCount} refund(s)`} /><Kpi label="Outstanding guest balances" value={mn(d.summary.outstandingMinor)} sub={`${d.summary.outstandingFolios} open folio(s)`} tone={d.summary.outstandingMinor ? 'amber' : 'green'} /><Kpi label="Findings" value={d.discrepancies.length} tone={d.discrepancies.length ? 'red' : 'green'} sub={`${d.summary.openFoliosChecked} folio(s) checked`} /></div>
      <div className="mb-3 flex flex-wrap gap-2">{Object.entries(d.summary.byMethodMinor).map(([m, v]) => <Badge key={m}>{m}: {mn(v)}</Badge>)}</div>
      <Pills items={[{ key: 'payments', label: 'Payments' }, { key: 'balances', label: 'Outstanding balances' }, { key: 'findings', label: `Findings (${d.discrepancies.length})` }]} value={tab} onChange={setTab} className="mb-3" />
      {tab === 'findings' && <Findings items={d.discrepancies} empty="Payments, folio totals, refunds and the Finance ledger agree." />}
      {tab === 'payments' && <Card pad={false}><Table rows={d.rows} rowKey="id" empty="No guest payments were recorded in this business date." columns={[{ header: 'When', render: (r) => dt(r.receivedAt) }, { header: 'Guest', key: 'guestName' }, { header: 'Folio', render: (r) => (r.folio ? <Link className="text-brand-700 underline" to={`/bills/${r.folio}`}><Mono>{r.folioNumber}</Mono></Link> : '—') }, { header: 'Method', render: (r) => `${r.method}${r.reference ? ` · ${r.reference}` : ''}` }, { header: 'Amount', render: (r) => <b>{mn(r.amountMinor)}</b>, className: 'text-right' }, { header: 'In Finance', render: (r) => <Badge tone={r.inFinance ? 'green' : 'red'}>{r.inFinance ? 'Yes' : 'Missing'}</Badge> }]} /></Card>}
      {tab === 'balances' && <Card pad={false}><Table rows={d.balances} rowKey="folio" empty="No open folio has an outstanding balance." columns={[{ header: 'Folio', render: (r) => <Link className="text-brand-700 underline" to={`/bills/${r.folio}`}><Mono>{r.folioNumber}</Mono></Link> }, { header: 'Guest', key: 'guestName' }, { header: 'Outstanding', render: (r) => <b>{mn(r.outstandingMinor)}</b>, className: 'text-right' }]} /></Card>}
    </>)}</Async></div>);
}

/* ------------------------------------------------------------------ department closings (unified) */
export function Closings() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const g = useGet(ctx.ready ? '/night-audit/closings' : null, { date: ctx.shown }); const cfg = ctx.cfg.data?.settings;
  return (<div><Head ctx={ctx} title="Department closings" subtitle="Restaurant (Phase 6), bartender (Phase 8) and cashier (Phase 12) closings - each stays in its own module; this page only brings them together">
    <Button size="sm" variant="secondary" onClick={g.reload}>Refresh</Button><StoreVerification date={ctx.shown} kind="closings" audit={ctx.audit} canRun={can('nightaudit.execute')} onDone={() => { ctx.reloadAudit(); g.reload(); }} /></Head>
    <Notice tone="blue" title="Whether restaurant and bar closings must be verified is not yet confirmed by the hotel">{cfg ? `Currently: restaurant closing ${cfg.requireRestaurantClosing ? 'required' : 'not required'}, bar closing ${cfg.requireBarClosing ? 'required' : 'not required'}, all cashier shifts closed ${cfg.requireCashierClosing ? 'required' : 'not required'}.` : ''} A missing record is shown as “Not recorded” - it is never reported as completed.</Notice>
    <Async state={g}>{(d) => (<>
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Completed" value={d.summary.completed} tone="green" /><Kpi label="Pending" value={d.summary.pending} tone={d.summary.pending ? 'amber' : 'slate'} /><Kpi label="Not recorded" value={d.summary.notRecorded} /><Kpi label="With discrepancy" value={d.summary.withDiscrepancy} tone={d.summary.withDiscrepancy ? 'amber' : 'slate'} /></div>
      <Card pad={false}><Table rows={d.items} rowKey="key" columns={[{ header: 'Source', render: (r) => <div><b>{r.source}</b><p className="text-[11px] text-slate-500">{r.owner}</p></div> }, { header: 'Record', render: (r) => (r.ref ? <Mono>{r.ref}</Mono> : '—') }, { header: 'Who', render: (r) => r.who || r.by || '—' },
        { header: 'Status', render: (r) => <div><Badge tone={closeTone(r.status)}>{r.status}</Badge>{r.note && <p className="mt-1 text-[11px] text-slate-500">{r.note}</p>}</div> }, { header: 'Closed at', render: (r) => (r.at ? dt(r.at) : '—') },
        { header: 'Details', render: (r) => <span className="text-xs text-slate-600">{r.source === 'Restaurant' && r.totals ? `${r.totals.orders ?? '—'} orders · sales ${r.totals.sales?.total ?? '—'}` : r.source === 'Bar' && r.ref ? `${r.openingLines} opening / ${r.closingLines} closing lines · variance on ${r.linesWithVariance} · wastage ${r.wastageRecords} · breakage ${r.breakageRecords}${r.sales ? ` · sales ${r.sales.revenue ?? ''}` : ''}` : r.source === 'Cashier' && r.ref ? `${r.counter}${r.differenceMinor ? ` · difference ${mn(Math.abs(r.differenceMinor))}` : ''}${r.pendingAdjustments ? ` · ${r.pendingAdjustments} pending adjustment(s)` : ''}` : '—'}</span> }, { header: '', render: (r) => <Link className="text-xs text-brand-700 underline" to={r.source === 'Restaurant' ? '/restaurant/closing' : r.source === 'Bar' ? '/bar/shifts' : '/finance/cash'}>Open in module</Link> }]} /></Card>
      <h3 className="mb-2 mt-4 text-sm font-bold text-slate-700">Findings ({d.discrepancies.length})</h3><Findings items={d.discrepancies} empty="All closings are recorded." />
    </>)}</Async></div>);
}
