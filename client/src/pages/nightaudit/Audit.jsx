import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Moon } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, Kpi, PageHeader, Textarea } from '../../components/ui';
import { NaNav, DateBar, useAuditDate, AUDIT_TONE, Findings, ConfirmBox, Notice, mn, dt, dd } from './shared';

const STEPS = [
  { key: 'roomCharges', label: 'Apply nightly room charges', to: '/night-audit/room-charges' },
  { key: 'occupancy', label: 'Verify occupancy', to: '/night-audit/occupancy' },
  { key: 'cashier', label: 'Verify cashier closing', to: '/night-audit/cashier', perm: 'cashier' },
  { key: 'payments', label: 'Verify payments', to: '/night-audit/payments', perm: 'payments' },
  { key: 'closings', label: 'Review restaurant, bar & cashier closings', to: '/night-audit/closings', perm: 'closings' },
];

export default function Audit() {
  const [date, setDate] = useAuditDate(); const g = useGet('/night-audit/overview', { date: date || undefined });
  const [dlg, setDlg] = useState(null); const [note, setNote] = useState(''); const [run, busy] = useAction();
  const detail = useGet(g.data?.audit?._id ? `/night-audit/audits/${g.data.date}` : null, {}, [g.data?.audit?.status, g.data?.audit?.steps]);
  const act = (fn, ok) => run(fn).then((r) => { toast.success(typeof ok === 'function' ? ok(r) : ok); setDlg(null); g.reload(); detail.reload(); }).catch((e) => { toast.error(e.message); setDlg(null); g.reload(); });
  return (
    <div><NaNav />
      <PageHeader title="Night audit" subtitle="Close each hotel day: room charges, occupancy, cashier closing and payments checked, then the daily report" />
      <Async state={g}>{(d) => { const p = d.permissions; const a = d.audit; const inProgress = a.status === 'In Progress'; const done = /^Completed/.test(a.status);
        return (<>
          <DateBar date={date} setDate={setDate} shown={d.date} suggested={d.suggestedDate}>
            <Badge tone={AUDIT_TONE[a.status]}>{a.status}</Badge>
            {a.status === 'Not Started' && p.execute && !d.future && <Button onClick={() => setDlg('start')}><Moon size={15} /> Start night audit</Button>}
            {inProgress && p.execute && <Button onClick={() => setDlg('complete')}>Complete audit</Button>}
          </DateBar>
          <Notice tone="blue" title={`Hotel timezone: ${d.timezone}${d.timezoneConfigured ? '' : ' (application default - not yet confirmed)'}`}>The business date is never advanced by opening this screen. {d.businessDateSet ? `Current business date: ${dd(d.suggestedDate)}.` : `No business date has been set; today in the hotel timezone (${dd(d.todayInHotelTimezone)}) is only suggested.`} Audit time, discrepancy handling and which closings are mandatory are still to be confirmed by the hotel and are configurable in Settings.</Notice>
          {a.lock && <Notice tone="amber" title={`Another operation is running (${a.lock.op}${a.lock.byName ? ` by ${a.lock.byName}` : ''}). Actions are paused until it finishes.`} />}
          {d.future && <Notice tone="amber" title="This date is in the future in the hotel timezone; a night cannot be audited before it begins." />}

          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Occupied rooms" value={d.occupancy.occupiedRooms} sub={`${d.occupancy.checkedInGuests} checked-in reservation(s)`} to={`/night-audit/occupancy?date=${d.date}`} />
            <Kpi label="Vacant & clean" value={d.occupancy.vacantClean} sub={`${d.occupancy.vacantDirty} vacant & dirty`} />
            <Kpi label="Reserved" value={d.occupancy.reservedRooms} sub={`${d.occupancy.blockedRooms} blocked · ${d.occupancy.outOfOrderRooms} out of order`} />
            <Kpi label="Active checked-in guests" value={d.occupancy.checkedInGuests} sub={`${d.occupancy.discrepancies} occupancy finding(s)`} tone={d.occupancy.discrepancies ? 'amber' : 'green'} />
            <Kpi label="Expected room charges" value={mn(d.roomCharges.expectedMinor)} sub={`${d.roomCharges.eligibleReservations} eligible night(s)`} to={`/night-audit/room-charges?date=${d.date}`} />
            <Kpi label="Posted by this audit" value={mn(d.roomCharges.postedMinor)} sub={`${d.roomCharges.posted} posted · ${d.roomCharges.alreadyOnFolio} already on folio`} tone="green" />
            <Kpi label="Pending room charges" value={mn(d.roomCharges.pendingMinor)} sub={`${d.roomCharges.pending} pending · ${d.roomCharges.failed} failed · ${d.roomCharges.unresolvable} cannot be priced`} tone={d.roomCharges.pending || d.roomCharges.failed || d.roomCharges.unresolvable ? 'amber' : 'green'} />
            <Kpi label="Unresolved discrepancies" value={d.discrepancies.open} sub={`${d.discrepancies.acknowledged} acknowledged · ${d.discrepancies.critical} critical`} tone={d.discrepancies.open ? 'red' : 'green'} />
            {d.payments && <Kpi label="Guest payments recorded" value={mn(d.payments.totalMinor)} sub={`${d.payments.paymentCount} payment(s) · refunds ${mn(d.payments.refundsExecutedMinor)}`} to={`/night-audit/payments?date=${d.date}`} />}
            {d.payments && <Kpi label="Outstanding guest balances" value={mn(d.payments.outstandingMinor)} sub={`${d.payments.outstandingFolios} open folio(s)`} tone={d.payments.outstandingMinor ? 'amber' : 'green'} />}
            {d.cashier && <Kpi label="Cashier closing" value={`${d.cashier.closed} closed / ${d.cashier.open} open`} sub={d.cashier.withMismatch ? `${d.cashier.withMismatch} with a mismatch` : 'no mismatch recorded'} tone={d.cashier.open || d.cashier.withMismatch ? 'amber' : 'green'} to={`/night-audit/cashier?date=${d.date}`} />}
            {d.closings && <Kpi label="Restaurant closing" value={d.closings.restaurantClosed ? 'Recorded' : 'Not recorded'} sub={d.requirements.requireRestaurantClosing ? 'required to complete' : 'not a blocker (TBC)'} tone={d.closings.restaurantClosed ? 'green' : 'slate'} to={`/night-audit/closings?date=${d.date}`} />}
            {d.closings && <Kpi label="Bar shift closings" value={`${d.closings.barShiftsClosed} / ${d.closings.barShifts}`} sub={d.requirements.requireBarClosing ? 'required to complete' : 'not a blocker (TBC)'} tone={d.closings.barShifts && d.closings.barShifts === d.closings.barShiftsClosed ? 'green' : 'slate'} />}
          </div>

          <Card title="Audit steps" className="mb-4">
            <ol className="space-y-2">{STEPS.filter((s) => !s.perm || p[s.perm]).map((s, i) => { const st = a.steps?.[s.key]; return (
              <li key={s.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-2.5 text-sm">
                <span className="flex items-center gap-2">{st?.runAt ? <CheckCircle2 size={18} className="text-emerald-600" /> : <Circle size={18} className="text-slate-300" />}<b>{i + 1}. {s.label}</b>{st?.runAt && <span className="text-xs text-slate-500">last run {dt(st.runAt)} by {st.byName}{st.discrepancies != null ? ` · ${st.discrepancies} finding(s)` : ''}</span>}</span>
                <Link to={`${s.to}?date=${d.date}`}><Button size="sm" variant="secondary">{inProgress ? 'Open' : 'View'}</Button></Link>
              </li>); })}
              <li className="flex items-center gap-2 rounded-lg bg-slate-50 p-2.5 text-sm">{done ? <CheckCircle2 size={18} className="text-emerald-600" /> : <Circle size={18} className="text-slate-300" />}<b>Review discrepancies, generate the daily report, complete</b>{done && <span className="text-xs text-slate-500">completed {dt(a.completedAt)} by {a.completedByName}</span>}</li>
            </ol>
            {inProgress && <p className="mt-3 text-xs text-slate-500">The audit is resumable: leave at any time. Completed operations are never repeated - room charges already posted are returned as they are.</p>}
          </Card>

          {a._id && <Card title="Discrepancies found" className="mb-4" badge={<Badge tone="slate">stored against this audit</Badge>}>
            <Async state={detail} empty={<Findings items={[]} />} isEmpty={(x) => !x.discrepancies?.length}>{(x) => <DiscrepancyList items={x.discrepancies} editable={p.execute && inProgress} onAck={(it) => { setNote(''); setDlg({ ack: it }); }} />}</Async>
            <p className="mt-2 text-xs text-slate-500">Acknowledging records that someone reviewed the finding. It changes no room, reservation, payment or closing record - those stay with their own modules.</p>
          </Card>}

          {detail.data?.history?.length > 0 && <Card title="Audit history" className="mb-4"><ul className="max-h-72 space-y-1 overflow-y-auto text-xs">{[...detail.data.history].reverse().map((h, i) => <li key={i} className="flex flex-wrap gap-x-2 border-b border-slate-100 py-1"><span className="text-slate-500">{dt(h.at)}</span><b>{h.byName || 'system'}</b><span className="text-slate-600">{h.action}{h.note ? ` — ${h.note}` : ''}</span></li>)}</ul></Card>}

          {done && p.advance && d.suggestedDate === d.date && <Card title="Business date"><p className="mb-2 text-sm text-slate-600">This audit is complete. Moving the hotel business date on is an explicit action and is recorded in the audit log.</p><Button onClick={() => setDlg('advance')}>Advance business date to {dd(new Date(new Date(`${d.date}T00:00:00Z`).getTime() + 864e5).toISOString().slice(0, 10))}</Button></Card>}

          <ConfirmBox open={dlg === 'start'} onClose={() => setDlg(null)} title={`Start night audit for ${dd(d.date)}?`} confirm="Start audit" busy={busy} onConfirm={() => act(() => api.post('/night-audit/audits', { businessDate: d.date }), (r) => (r.data.resumed ? 'Audit resumed' : 'Night audit started'))}><p>This creates the one audit record for this business date. If another user has already started it you will simply continue it.</p></ConfirmBox>
          <ConfirmBox open={dlg === 'complete'} onClose={() => setDlg(null)} title="Complete this night audit?" confirm="Complete audit" busy={busy} onConfirm={() => act(() => api.post(`/night-audit/audits/${d.date}/complete`), (r) => `Audit ${r.data.data.audit.status.toLowerCase()}`)}>
            <p>The server re-runs every verification, checks that no room charge is left unposted, and decides the final status itself. A completed audit and its report can no longer be changed.</p>
            {d.requirements.requireDiscrepancyAcknowledgement && <p className="font-semibold text-amber-800">Every open discrepancy must have an acknowledgement note first.</p>}
          </ConfirmBox>
          <ConfirmBox open={dlg === 'advance'} onClose={() => setDlg(null)} title="Advance the hotel business date?" confirm="Advance" busy={busy} onConfirm={() => act(() => api.post('/night-audit/business-date/advance', { businessDate: d.date }), (r) => `Business date is now ${r.data.data.businessDate}`).then(() => setDate(''))}><p>All screens will default to the next business date. This does not happen automatically.</p></ConfirmBox>
          <ConfirmBox open={!!dlg?.ack} onClose={() => setDlg(null)} title="Acknowledge discrepancy" confirm="Acknowledge" busy={busy} onConfirm={() => act(() => api.post(`/night-audit/discrepancies/${dlg.ack._id}/acknowledge`, { note }), 'Acknowledged')}>
            <p>{dlg?.ack?.message}</p><label className="block text-xs font-semibold text-slate-600">What was reviewed? (required)<Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
          </ConfirmBox>
        </>); }}
      </Async>
    </div>
  );
}

function DiscrepancyList({ items, editable, onAck }) {
  return <div className="space-y-2">{items.map((x) => <div key={x._id} className="flex flex-wrap items-start gap-2"><div className="min-w-0 flex-1"><Findings items={[x]} /></div>{editable && x.status === 'Open' && <Button size="sm" variant="secondary" onClick={() => onAck(x)}>Acknowledge</Button>}</div>)}</div>;
}
