import { useEffect, useState } from 'react';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select, Switch, TBC } from '../../components/ui';
import { MNT_CATEGORIES } from '../../utils/constants';

const toggle = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
const Chips = ({ options, value, onChange, label }) => <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>{options.map((o) => { const k = typeof o === 'string' ? o : o.key; const l = typeof o === 'string' ? o : o.name; const on = value.includes(k); return <button type="button" key={k} aria-pressed={on} onClick={() => onChange(toggle(value, k))} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600'}`}>{l}</button>; })}</div>;

/** Everything the PDF leaves "to be confirmed" is configured here, not hard-coded. */
export default function MaintenanceSettings() {
  const can = useAuth((s) => s.can)('maintenance.configure'); const st = useGet('/maintenance/settings'); const [s, setS] = useState(null); const [run, busy] = useAction(); const [pri, setPri] = useState('');
  const users = useGet(can ? '/users' : null);
  useEffect(() => { if (st.data) { setS(st.data); setPri(st.data.priorities.join(', ')); } }, [st.data]);
  const save = async () => { const priorities = pri.split(',').map((x) => x.trim()).filter(Boolean);
    try { const r = await run(() => api.put('/maintenance/settings', { priorities, defaultPriority: s.defaultPriority, urgent: { criteria: s.urgent.criteria, recipients: s.urgent.recipients, requireReason: s.urgent.requireReason }, assignment: s.assignment, repair: s.repair, verification: s.verification, preventive: { upcomingDays: Number(s.preventive.upcomingDays), autoGenerate: s.preventive.autoGenerate, defaultPriority: s.preventive.defaultPriority || null } })); setS(r.data.data); toast.success('Maintenance settings saved'); st.reload(); } catch (e) { toast.error(e.message); } };
  const upd = (path, val) => setS((cur) => { const n = JSON.parse(JSON.stringify(cur)); const ks = path.split('.'); let o = n; ks.slice(0, -1).forEach((k) => { o = o[k]; }); o[ks.at(-1)] = val; return n; });
  const roles = st.raw?.roles || [];
  return (<>
    <PageHeader title="Maintenance settings" subtitle="The PDF leaves these decisions open, so nothing here is a built-in hotel policy." actions={can && <Button loading={busy} onClick={save}>Save settings</Button>} />
    <Async state={st}>{() => s && (<div className="mx-auto max-w-3xl space-y-4">
      <Card title="What counts as urgent?" badge={<TBC />}>
        <Switch checked={s.urgent.criteria.enabled} disabled={!can} onChange={(v) => upd('urgent.criteria.enabled', v)} label="Flag issues urgent automatically when they match the rules below" />
        <p className="mt-1 text-xs text-slate-500">Off by default: nothing is urgent unless an authorised person marks it. Urgent is separate from priority.</p>
        {s.urgent.criteria.enabled && <div className="mt-3 space-y-3"><div><p className="label">Priorities that count as urgent</p><Chips label="Urgent priorities" options={s.priorities} value={s.urgent.criteria.priorities} onChange={(v) => can && upd('urgent.criteria.priorities', v)} /></div>
          <div><p className="label">Categories that count as urgent</p><Chips label="Urgent categories" options={MNT_CATEGORIES} value={s.urgent.criteria.categories} onChange={(v) => can && upd('urgent.criteria.categories', v)} /></div></div>}
        <div className="mt-3"><Switch checked={s.urgent.requireReason} disabled={!can} onChange={(v) => upd('urgent.requireReason', v)} label="Require a reason when marking urgent" /></div>
      </Card>
      <Card title="Who is notified of urgent issues?" badge={<TBC />}>
        <p className="mb-2 text-xs text-slate-500">In-app notification only (no WhatsApp, SMS or email). {s.urgent.recipients.roles.length + s.urgent.recipients.users.length === 0 ? <b>Nobody is configured, so for now everyone who can assign technicians is notified.</b> : 'Only the people below are notified.'}</p>
        <p className="label">Everyone in these roles</p><Chips label="Recipient roles" options={roles} value={s.urgent.recipients.roles} onChange={(v) => can && upd('urgent.recipients.roles', v)} />
        {users.data && <><p className="label mt-3">Specific people</p><Chips label="Recipient users" options={(users.data || []).filter((u) => u.active).map((u) => ({ key: u._id, name: u.name }))} value={s.urgent.recipients.users} onChange={(v) => can && upd('urgent.recipients.users', v)} /></>}
      </Card>
      <Card title="Who can verify repairs?" badge={<TBC />}>
        <p className="mb-2 text-xs text-slate-500">Anyone whose role holds the “Verify repairs” permission (General Manager and Owner by default; change it under Roles). Tick roles here to narrow it further; leave empty for no extra restriction.</p>
        <Chips label="Eligible roles" options={roles} value={s.verification.eligibleRoles} onChange={(v) => can && upd('verification.eligibleRoles', v)} />
        <div className="mt-3"><Switch checked={s.verification.verifierMustDifferFromTechnician} disabled={!can} onChange={(v) => upd('verification.verifierMustDifferFromTechnician', v)} label="The technician who completed a repair cannot verify it" /></div>
      </Card>
      <Card title="Priority levels"><Field label="Levels (comma separated, lowest first)" hint="Labels only: no response time is attached to any level."><Input value={pri} disabled={!can} onChange={(e) => setPri(e.target.value)} /></Field>
        <Field label="Default for new issues" className="mt-3"><Select value={s.defaultPriority} disabled={!can} onChange={(e) => upd('defaultPriority', e.target.value)}>{pri.split(',').map((x) => x.trim()).filter(Boolean).map((p) => <option key={p}>{p}</option>)}</Select></Field></Card>
      <Card title="Repair completion">
        <div className="space-y-2"><Switch checked={s.repair.requireBeforePhoto} disabled={!can} onChange={(v) => upd('repair.requireBeforePhoto', v)} label="Require a before photo to complete a repair" /><Switch checked={s.repair.requireAfterPhoto} disabled={!can} onChange={(v) => upd('repair.requireAfterPhoto', v)} label="Require an after photo to complete a repair" /><Switch checked={s.repair.requireNotes} disabled={!can} onChange={(v) => upd('repair.requireNotes', v)} label="Require repair notes" /><Switch checked={s.assignment.notifyTechnician} disabled={!can} onChange={(v) => upd('assignment.notifyTechnician', v)} label="Notify the technician when work is assigned" /></div></Card>
      <Card title="Preventive maintenance" badge={<TBC />}>
        <Field label="Show as “upcoming” within (days)"><Input type="number" min="1" max="365" value={s.preventive.upcomingDays} disabled={!can} onChange={(e) => upd('preventive.upcomingDays', e.target.value)} /></Field>
        <div className="mt-3"><Switch checked={s.preventive.autoGenerate} disabled={!can} onChange={(v) => upd('preventive.autoGenerate', v)} label="Create work automatically when a schedule falls due" /></div>
        <p className="mt-1 text-xs text-slate-500">Off by default: managers create work from the Schedules page. When on, the server checks every 10 minutes; the same occurrence is never created twice.</p></Card>
      {!can && <p className="text-xs text-slate-400">You can view these settings; changing them needs the “configure maintenance” permission.</p>}
    </div>)}</Async>
  </>);
}
