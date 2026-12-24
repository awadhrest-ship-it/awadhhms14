import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import { useAction, useGet } from '../../hooks/useApi';
import { useAuth } from '../../store/auth';
import { toast } from '../../store/toast';
import { Button, Card, Field, Input, PageHeader, Select, Switch, Textarea } from '../../components/ui';
import { BackLink, newKey } from '../../components/maintenance';
import { DEPARTMENTS } from '../../utils/constants';

/** One form for room faults, equipment faults and general faults. Reporter and department come from the login on the server. */
export default function IssueNew() {
  const nav = useNavigate(); const can = useAuth((s) => s.can); const [sp] = useSearchParams();
  const meta = useGet('/maintenance/meta'); const rooms = useGet('/rooms'); const eq = useGet(can('maintenance.equipment.view') || can('maintenance.issue.create') ? '/maintenance/equipment' : null);
  const [f, setF] = useState({ title: sp.get('title') || '', description: '', category: '', priority: '', location: '', room: sp.get('room') || '', equipment: sp.get('equipment') || '', urgent: false, urgentReason: '', impact: '', impactReason: '', department: '' });
  const [key] = useState(newKey); const [run, busy] = useAction(); const [err, setErr] = useState({});
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e?.target ? e.target.value : e }));
  const chosenEq = useMemo(() => (eq.data || []).find((x) => x._id === f.equipment), [eq.data, f.equipment]);
  const m = meta.data;
  const submit = async (e) => {
    e.preventDefault(); setErr({});
    const body = { title: f.title, description: f.description || undefined, category: f.category || chosenEq?.category, priority: f.priority || m?.defaultPriority, location: f.location || undefined, room: f.room || undefined, equipment: f.equipment || undefined,
      urgent: f.urgent || undefined, urgentReason: f.urgent ? f.urgentReason || undefined : undefined, department: can('maintenance.issue.viewAll') && f.department ? f.department : undefined, housekeepingReport: sp.get('report') || undefined,
      roomImpact: f.impact && f.room ? { status: f.impact, reason: f.impactReason } : undefined };
    if (!body.category) return setErr({ category: 'Choose a category' });
    try {
      const r = await run(() => api.post('/maintenance/issues', body, { headers: { 'Idempotency-Key': key } }));
      toast.success(r.data.replayed ? 'This issue was already reported' : `Issue ${r.data.data.reference} reported`);
      if (r.data.roomImpactError) toast.error(`Room not changed: ${r.data.roomImpactError}`);
      nav(`/maintenance/issues/${r.data.data._id}`);
    } catch (ex) { const d = {}; (ex.details || []).forEach((x) => { d[x.field] = x.message; }); setErr({ ...d, _: ex.message }); }
  };
  return (<>
    <PageHeader title="Report a maintenance issue" subtitle="Tell maintenance what is wrong. You can add photos once it is saved." back={<BackLink to="/maintenance/issues">Issues</BackLink>} />
    <form onSubmit={submit} className="mx-auto max-w-2xl space-y-4">
      <Card>
        <div className="space-y-4">
          <Field label="What is wrong?" required error={err.title}><Input value={f.title} maxLength={120} placeholder="e.g. Bathroom light not working" onChange={set('title')} required /></Field>
          <Field label="Details" error={err.description}><Textarea value={f.description} maxLength={2000} placeholder="When did it start? Anything the technician should know?" onChange={set('description')} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" required error={err.category}><Select value={f.category || chosenEq?.category || ''} onChange={set('category')} required><option value="">Choose…</option>{(m?.categories || []).map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Priority" error={err.priority}><Select value={f.priority || m?.defaultPriority || ''} onChange={set('priority')}>{(m?.priorities || []).map((p) => <option key={p}>{p}</option>)}</Select></Field>
          </div>
        </div>
      </Card>
      <Card title="Where is it?">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Room (optional)" hint="For a room-related fault" error={err.room}><Select value={f.room} onChange={set('room')}><option value="">Not a room</option>{(rooms.data || []).map((r) => <option key={r._id} value={r._id}>Room {r.roomNumber}</option>)}</Select></Field>
            <Field label="Equipment (optional)" hint="Leave empty if it is not registered yet" error={err.equipment}><Select value={f.equipment} onChange={set('equipment')}><option value="">Not registered / not sure</option>{(eq.data || []).map((x) => <option key={x._id} value={x._id}>{x.assetCode} · {x.name}</option>)}</Select></Field>
          </div>
          <Field label="Location / area" hint="e.g. Lobby, banquet hall store, 3rd floor corridor"><Input value={f.location} maxLength={120} onChange={set('location')} /></Field>
          {can('maintenance.issue.viewAll') && <Field label="Department the fault belongs to"><Select value={f.department} onChange={set('department')}><option value="">My department</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></Field>}
        </div>
      </Card>
      {can('maintenance.issue.urgent') && <Card title="Urgent?"><Switch checked={f.urgent} onChange={(v) => setF((s) => ({ ...s, urgent: v }))} label="This is urgent - notify people immediately" />
        {f.urgent && <Field label={m?.urgentRequiresReason ? 'Why is it urgent?' : 'Why is it urgent? (optional)'} className="mt-3" error={err.urgentReason}><Input value={f.urgentReason} maxLength={300} onChange={set('urgentReason')} /></Field>}
        <p className="mt-2 text-xs text-slate-500">What counts as urgent is decided by the hotel{m?.urgentCriteriaEnabled ? ' (some issues are flagged automatically)' : ' — nothing is flagged automatically, so please use your judgement'}. Urgent is separate from priority.</p></Card>}
      {can('maintenance.roomStatus.manage') && f.room && <Card title="Room status"><Field label="Take the room out of service?"><Select value={f.impact} onChange={set('impact')}><option value="">No - leave the room as it is</option>{(m?.roomImpactStatuses || []).map((s) => <option key={s}>{s}</option>)}</Select></Field>
        {f.impact && <Field label="Reason" className="mt-3" error={err.roomImpact}><Input value={f.impactReason} minLength={3} maxLength={200} onChange={set('impactReason')} required /></Field>}
        <p className="mt-2 text-xs text-slate-500">The room is released only after a manager verifies the repair.</p></Card>}
      {err._ && !Object.keys(err).filter((k) => k !== '_').length && <p className="text-sm text-red-600" role="alert">{err._}</p>}
      <div className="flex justify-end gap-2 pb-6"><Button type="button" variant="secondary" onClick={() => nav(-1)}>Cancel</Button><Button type="submit" loading={busy}>Report issue</Button></div>
    </form>
  </>);
}
