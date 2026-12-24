import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileText, Printer } from 'lucide-react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, EmptyState, Kpi, PageHeader, Select, Table } from '../../components/ui';
import { Filters } from '../finance/shared';
import { NaNav, DateBar, useAuditCtx, AUDIT_TONE, STATE_TONE, STATE_LABEL, closeTone, Findings, Notice, Mono, mn, dt, dd } from './shared';

const PRINT_CSS = '@media print { aside, header, nav, .no-print { display: none !important; } main { padding: 0 !important; } body { background: #fff !important; } .card { box-shadow: none !important; break-inside: avoid; } }';

export function Report() {
  const ctx = useAuditCtx(); const can = useAuth((s) => s.can); const [version, setVersion] = useState('');
  const g = useGet(ctx.ready && ctx.audit ? `/night-audit/audits/${ctx.shown}/report${version ? `/${version}` : ''}` : null, {}, [ctx.audit?.status, ctx.audit?.reports?.length]);
  const [run, busy] = useAction(); const open = ctx.audit?.status === 'In Progress';
  const gen = () => run(() => api.post(`/night-audit/audits/${ctx.shown}/report`)).then((r) => { toast.success(`Preview report v${r.data.data.version} generated`); setVersion(''); ctx.reloadAudit(); g.reload(); }).catch((e) => toast.error(e.message));
  return (<div><style>{PRINT_CSS}</style><div className="no-print"><NaNav /></div>
    <div className="no-print"><PageHeader title="Daily report" subtitle="Built from persisted audit records and stored as a snapshot - it does not change when source data changes later" /></div>
    <div className="no-print"><DateBar date={ctx.date} setDate={ctx.setDate} shown={ctx.shown} suggested={ctx.suggested}>
      <Badge tone={AUDIT_TONE[ctx.audit?.status || 'Not Started']}>{ctx.audit?.status || 'Not Started'}</Badge>
      {ctx.audit?.reports?.length > 1 && <Select value={version} onChange={(e) => setVersion(e.target.value)}><option value="">{ctx.audit.status === 'In Progress' ? 'Latest' : 'Final'} version</option>{ctx.audit.reports.map((r) => <option key={r.version} value={r.version}>v{r.version}{r.final ? ' (final)' : ' (preview)'}</option>)}</Select>}
      {open && can('nightaudit.report.generate') && <Button loading={busy} onClick={gen}>Generate preview report</Button>}
      {g.data && <Button variant="secondary" onClick={() => window.print()}><Printer size={15} /> Print / save as PDF</Button>}</DateBar></div>
    {!ctx.audit ? <Card><EmptyState icon={FileText} title="No audit for this date" text="Start the night audit first; the report is generated from its stored verifications." /></Card> : (
      <Async state={g} empty={<Card><EmptyState icon={FileText} title="No report generated yet" text={open ? 'Generate a preview at any time; the final report is created automatically when the audit is completed.' : 'No report is stored for this audit.'} /></Card>} isEmpty={(r) => !r?.data}>{(r) => <ReportBody r={r} />}</Async>)}
  </div>);
}

function Section({ title, children, note }) { return <Card title={title} className="mb-4">{note && <p className="mb-2 text-xs text-amber-700">{note}</p>}{children}</Card>; }
const NV = ({ s }) => (s?.notVerified ? <p className="text-sm text-slate-500">Not verified in this audit.</p> : null);

function ReportBody({ r }) {
  const d = r.data; const s = d.sections;
  return (<div>
    <Notice tone="amber" title="Layout not an approved hotel format">{d.notice}</Notice>
    <div className="mb-4 flex flex-wrap items-center gap-3"><h2 className="text-xl font-extrabold text-slate-900">Night audit report · {dd(d.businessDate)}</h2><Badge tone={AUDIT_TONE[d.status]}>{d.status}</Badge><Badge tone={r.final ? 'green' : 'blue'}>{r.final ? 'Final snapshot' : 'Preview'} v{r.version}</Badge></div>
    <p className="mb-4 text-xs text-slate-500">Hotel timezone {d.timezone} · started {dt(d.audit.startedAt)} by {d.audit.startedBy}{d.audit.completedAt ? ` · completed ${dt(d.audit.completedAt)} by ${d.audit.completedBy}` : ''} · generated {dt(r.generatedAt)}{r.generatedByName ? ` by ${r.generatedByName}` : ''}</p>
    {s.occupancy && <Section title="Rooms & occupancy"><NV s={s.occupancy} />{s.occupancy.summary && <div className="grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Occupied" value={s.occupancy.summary.occupiedRooms} /><Kpi label="Checked-in guests" value={s.occupancy.summary.checkedInGuests} /><Kpi label="Vacant & clean" value={s.occupancy.summary.vacantClean} /><Kpi label="Vacant & dirty" value={s.occupancy.summary.vacantDirty} /><Kpi label="Blocked / out of order" value={`${s.occupancy.summary.blockedRooms} / ${s.occupancy.summary.outOfOrderRooms}`} /></div>}</Section>}
    {s.roomCharges && <Section title="Nightly room charges"><div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Posted" value={s.roomCharges.summary.posted} sub={mn(s.roomCharges.summary.postedMinor)} tone="green" /><Kpi label="Already on folio" value={s.roomCharges.summary.alreadyOnFolio} /><Kpi label="Pending" value={s.roomCharges.summary.pending} /><Kpi label="Failed" value={s.roomCharges.summary.failed} /><Kpi label="Cannot be priced" value={s.roomCharges.summary.unresolvable} /></div>
      <Table dense rowKey="reservationNumber" rows={s.roomCharges.rows} empty="No room charge records." columns={[{ header: 'Reservation', render: (x) => <Mono>{x.reservationNumber}</Mono> }, { header: 'Room', key: 'roomNumber' }, { header: 'Guest', key: 'guestName' }, { header: 'Folio', key: 'folioNumber' }, { header: 'Status', render: (x) => <Badge tone={STATE_TONE[x.status]}>{STATE_LABEL[x.status] || x.status}</Badge> }, { header: 'Total', render: (x) => (x.status === 'Posted' ? mn(x.totalMinor) : '—'), className: 'text-right' }]} /></Section>}
    {s.payments && <Section title="Guest payments"><NV s={s.payments} />{s.payments.summary && <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Received" value={mn(s.payments.summary.totalMinor)} sub={`${s.payments.summary.paymentCount} payment(s)`} /><Kpi label="Refunds executed" value={mn(s.payments.summary.refundsExecutedMinor)} /><Kpi label="Outstanding" value={mn(s.payments.summary.outstandingMinor)} sub={`${s.payments.summary.outstandingFolios} folio(s)`} /></div><div className="mt-2 flex flex-wrap gap-2">{Object.entries(s.payments.summary.byMethodMinor || {}).map(([m, v]) => <Badge key={m}>{m}: {mn(v)}</Badge>)}</div></>}</Section>}
    {s.outstanding?.balances && <Section title="Outstanding guest balances"><Table dense rowKey="folioNumber" rows={s.outstanding.balances} empty="No outstanding balances." columns={[{ header: 'Folio', render: (x) => <Mono>{x.folioNumber}</Mono> }, { header: 'Guest', key: 'guestName' }, { header: 'Outstanding', render: (x) => <b>{mn(x.outstandingMinor)}</b>, className: 'text-right' }]} /></Section>}
    {s.cashier && <Section title="Cashier closing"><NV s={s.cashier} />{s.cashier.rows && <Table dense rowKey="shiftNumber" rows={s.cashier.rows} empty="No cashier shift record for this date." columns={[{ header: 'Shift', render: (x) => <Mono>{x.shiftNumber}</Mono> }, { header: 'Cashier', render: (x) => `${x.cashier} · ${x.counter}` }, { header: 'Expected', render: (x) => (x.expectedMinor != null ? mn(x.expectedMinor) : '—'), className: 'text-right' }, { header: 'Declared', render: (x) => (x.countedMinor != null ? mn(x.countedMinor) : '—'), className: 'text-right' }, { header: 'Result', render: (x) => (x.status === 'Closed' ? `${x.result}${x.differenceMinor ? ` ${mn(Math.abs(x.differenceMinor))}` : ''}` : 'Open') }]} />}</Section>}
    {(s.restaurant || s.bar) && <Section title="Restaurant & bar closings" note="Whether these are verified during night audit is not yet confirmed by the hotel."><NV s={s.restaurant || s.bar} />{[...(s.restaurant?.items || []), ...(s.bar?.items || [])].length > 0 && <Table dense rowKey="key" rows={[...(s.restaurant?.items || []), ...(s.bar?.items || [])]} columns={[{ header: 'Source', key: 'source' }, { header: 'Record', render: (x) => x.ref || '—' }, { header: 'Who', render: (x) => x.who || x.by || '—' }, { header: 'Status', render: (x) => <Badge tone={closeTone(x.status)}>{x.status}</Badge> }]} />}</Section>}
    {s.discrepancies && <Section title={`Discrepancies (${s.discrepancies.items.length})`}><p className="mb-2 text-xs text-slate-500">{s.discrepancies.open} open · {s.discrepancies.acknowledged} acknowledged · {s.discrepancies.clearedDuringAudit} cleared during the audit</p><Findings items={s.discrepancies.items} empty="No discrepancies." /></Section>}
    {s.history && <Section title="Audit execution history"><ul className="space-y-1 text-xs">{s.history.map((h, i) => <li key={i} className="flex flex-wrap gap-x-2"><span className="text-slate-500">{dt(h.at)}</span><b>{h.byName}</b><span>{h.action}{h.note ? ` — ${h.note}` : ''}</span></li>)}</ul></Section>}
  </div>);
}

export function History() {
  const nav = useNavigate(); const [status, setStatus] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(1);
  const g = useGet('/night-audit/audits', { status: status || undefined, from: from || undefined, to: to || undefined, page });
  return (<div><NaNav /><PageHeader title="Audit history" subtitle="Every business date that has been audited. Completed audits keep their original snapshot even if source records are corrected later" />
    <Filters from={from} to={to} setFrom={(v) => { setFrom(v); setPage(1); }} setTo={(v) => { setTo(v); setPage(1); }}><label className="text-xs font-semibold text-slate-600">Status<Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{['In Progress', 'Completed', 'Completed with Discrepancies'].map((s) => <option key={s}>{s}</option>)}</Select></label></Filters>
    <Async state={g} empty={<Card><EmptyState icon={FileText} title="No audits found" text="Audits appear here once they have been started." /></Card>} isEmpty={(d) => !d.items.length}>{(d) => (<>
      <Card pad={false}><Table rows={d.items} onRow={(a) => nav(`/night-audit?date=${a.businessDate}`)} columns={[{ header: 'Business date', render: (a) => <b>{dd(a.businessDate)}</b> }, { header: 'Status', render: (a) => <Badge tone={AUDIT_TONE[a.status]}>{a.status}</Badge> }, { header: 'Started', render: (a) => `${dt(a.startedAt)} · ${a.startedByName}` }, { header: 'Completed', render: (a) => (a.completedAt ? `${dt(a.completedAt)} · ${a.completedByName}` : '—') },
        { header: 'Room charges', render: (a) => (a.steps?.roomCharges ? `${a.steps.roomCharges.posted} posted · ${a.steps.roomCharges.alreadyOnFolio} on folio` : '—') }, { header: 'Discrepancies', render: (a) => (a.completion ? `${a.completion.openDiscrepancies} open · ${a.completion.acknowledgedDiscrepancies} acknowledged` : '—') }, { header: '', render: (a) => <Link className="text-xs text-brand-700 underline" onClick={(e) => e.stopPropagation()} to={`/night-audit/report?date=${a.businessDate}`}>Report</Link> }]} /></Card>
      <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>Page {d.page} of {Math.max(1, d.pages)} · {d.total} audit(s)</span><span className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>Next</Button></span></div></>)}</Async></div>);
}
