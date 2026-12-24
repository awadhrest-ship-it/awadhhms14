import { useEffect, useState } from 'react';
import { useAction, useGet } from '../../hooks/useApi';
import api from '../../services/api';
import { toast } from '../../store/toast';
import { Async, Button, Card, Field, Input, PageHeader, Switch, TBC } from '../../components/ui';
import { NaNav, Notice } from './shared';

const RULES = [
  ['requireCashierClosing', 'All cashier shifts must be closed before the audit can complete'],
  ['requireRestaurantClosing', 'The restaurant daily closing must be recorded before the audit can complete'],
  ['requireBarClosing', 'Bartender shift closings must be complete before the audit can complete'],
  ['requireDiscrepancyAcknowledgement', 'Every open discrepancy must be acknowledged (with a note) before the audit can complete'],
];
const SECTIONS = { occupancy: 'Rooms & occupancy', roomCharges: 'Nightly room charges', payments: 'Guest payments', outstanding: 'Outstanding balances', cashier: 'Cashier closing', restaurant: 'Restaurant closing', bar: 'Bar closing', discrepancies: 'Discrepancies', history: 'Execution history' };

export default function Settings() {
  const g = useGet('/night-audit/settings'); const [f, setF] = useState(null); const [run, busy] = useAction();
  useEffect(() => { if (g.data) setF(g.data.settings); }, [g.data]);
  const save = () => run(() => api.put('/night-audit/settings', { timezone: f.timezone, auditTime: f.auditTime || null, requireCashierClosing: f.requireCashierClosing, requireRestaurantClosing: f.requireRestaurantClosing, requireBarClosing: f.requireBarClosing, requireDiscrepancyAcknowledgement: f.requireDiscrepancyAcknowledgement, deferRoomChargesToAudit: f.deferRoomChargesToAudit, reportSections: f.reportSections }))
    .then(() => { toast.success('Night-audit settings saved'); g.reload(); }).catch((e) => toast.error(e.message));
  return (<div><NaNav /><PageHeader title="Night audit settings" subtitle="Configuration for decisions the hotel has not confirmed yet. Nothing here is presented as an established hotel policy" actions={<Button loading={busy} onClick={save}>Save settings</Button>} />
    <Async state={g}>{(d) => f && (<>
      <Notice tone="amber" title="Phase 13 — Pending Hotel Confirmations"><ul className="list-disc pl-5">{d.pendingConfirmations.map((p) => <li key={p}>{p}</li>)}</ul></Notice>
      <Card title="Business date & timezone" className="mb-4"><div className="grid gap-3 sm:grid-cols-2"><Field label="Hotel timezone (IANA name)" hint={f.timezoneConfigured ? 'Configured' : 'Not yet confirmed - the rest of the application assumes Asia/Kolkata'}><Input value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></Field>
        <Field label={<span>Night audit time (information only) <TBC /></span>} hint="Nothing is scheduled or enforced from this value"><Input type="time" value={f.auditTime || ''} onChange={(e) => setF({ ...f, auditTime: e.target.value })} /></Field></div></Card>
      <Card title={<span>Completion rules <TBC /></span>} className="mb-4"><div className="space-y-3">{RULES.map(([k, label]) => <Switch key={k} checked={!!f[k]} onChange={(v) => setF({ ...f, [k]: v })} label={label} />)}</div><p className="mt-3 text-xs text-slate-500">All are off by default because the requirements document does not confirm any of them. When off, the item is still shown honestly (missing, open, mismatched) but never blocks completion.</p></Card>
      <Card title={<span>Room charge posting <TBC /></span>} className="mb-4"><Switch checked={!!f.deferRoomChargesToAudit} onChange={(v) => setF({ ...f, deferRoomChargesToAudit: v })} label="Night audit posts each night's room charge (check-in no longer posts the whole stay up front)" />
        <p className="mt-2 text-xs text-slate-500">Off (default) keeps the existing behaviour: the stay is posted at check-in and the audit records those nights as “already on folio”, never charging them twice. Turn on only when the hotel confirms nightly posting; it affects check-ins made afterwards.</p></Card>
      <Card title="Daily report sections" className="mb-4"><div className="grid gap-3 sm:grid-cols-2">{Object.entries(SECTIONS).map(([k, label]) => <Switch key={k} checked={f.reportSections?.[k] !== false} onChange={(v) => setF({ ...f, reportSections: { ...f.reportSections, [k]: v } })} label={label} />)}</div><p className="mt-2 text-xs text-slate-500">The exact report contents are not specified by the hotel; sections are modular and switchable.</p></Card>
    </>)}</Async></div>);
}
