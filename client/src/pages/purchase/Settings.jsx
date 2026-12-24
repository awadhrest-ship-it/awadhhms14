import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, Field, Input, PageHeader, Select, Switch } from '../../components/ui';
import { toast } from '../../store/toast';
import { SubNav, Notice } from './shared';

const roleLabel = (k) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
export default function Settings() {
  const can = useAuth((s) => s.can); const g = useGet('/purchase/settings'); const edit = can('purchase.configure'); const [run, busy] = useAction(); const [f, setF] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { const s = g.data; if (!s) return; setF({ approverRoles: s.approvalRule.approverRoles, thresholds: s.approvalRule.thresholds.map((t) => ({ ...t })), blockSelfApproval: !!s.approval.blockSelfApproval, requireEstimatedPrices: !!s.request.requireEstimatedPrices, requireBeforeOrder: !!s.quotation.requireBeforeOrder, enforcement: s.budget.enforcement, defaultDeliverTo: s.order.defaultDeliverTo, requireVerification: !!s.invoice.requireVerification, tolerance: s.invoice.priceTolerancePercent ?? '', methods: (s.payment.methods || []).join(', ') }); }, [g.data]);
  if (!f) return <div><SubNav can={can} /><Async state={g} isEmpty={() => false}>{() => null}</Async></div>;
  const s = g.data; const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const roles = s.approverRoleOptions.map((r) => r.key);
  const toggleRole = (arr, r) => (arr.includes(r) ? arr.filter((x) => x !== r) : [...arr, r]); const setTier = (i, p) => set('thresholds', f.thresholds.map((t, j) => (j === i ? { ...t, ...p } : t)));
  const save = async () => { setErr(''); try { await run(() => api.put('/purchase/settings', { approval: { blockSelfApproval: f.blockSelfApproval, approverRoles: f.approverRoles, thresholds: f.thresholds.map((t) => ({ minAmount: Number(t.minAmount), approverRoles: t.approverRoles })) }, request: { requireEstimatedPrices: f.requireEstimatedPrices }, quotation: { requireBeforeOrder: f.requireBeforeOrder }, budget: { enforcement: f.enforcement }, order: { defaultDeliverTo: f.defaultDeliverTo }, invoice: { requireVerification: f.requireVerification, priceTolerancePercent: f.tolerance === '' ? null : Number(f.tolerance) }, payment: { methods: f.methods.trim() ? f.methods.split(',').map((x) => x.trim()).filter(Boolean) : null } })); toast.success('Purchase settings saved'); g.reload(); } catch (e) { setErr(e.message); } };
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase settings" subtitle="Rules the hotel has not confirmed yet are configurable here — nothing is assumed" actions={edit && <Button loading={busy} onClick={save}>Save settings</Button>} />
      <Notice title="Still to be confirmed with the hotel">{s.unconfirmed.map((u) => <span key={u} className="block">• {u}</span>)}</Notice>
      {!edit && <Notice tone="blue" title="View only">Only the General Manager or Owner can change these settings.</Notice>}{err && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm font-semibold text-red-700" role="alert">{err}</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Purchase approval" badge={s.approvalRule.configured ? <Badge tone="green">Configured</Badge> : <Badge tone="amber">Provisional — not configured</Badge>}>
          <p className="mb-3 text-xs text-slate-500">Every purchase request needs approval (PDF). This uses the common approval framework; decisions appear in <Link to="/approvals" className="font-semibold underline">Approvals</Link>. Until configured, any one of the three named approvers can decide, for any value.</p>
          <p className="mb-1 text-xs font-bold text-slate-600">Who can approve (any value below the first threshold)</p>
          <div className="mb-3 flex flex-wrap gap-2">{roles.map((r) => <label key={r} className="flex items-center gap-1.5 rounded-full bg-slate-50 px-3 py-1 text-sm ring-1 ring-slate-200"><input type="checkbox" disabled={!edit} checked={f.approverRoles.includes(r)} onChange={() => set('approverRoles', toggleRole(f.approverRoles, r))} />{roleLabel(r)}</label>)}</div>
          <div className="mb-1 flex items-center justify-between"><p className="text-xs font-bold text-slate-600">Value-based levels (optional)</p>{edit && <Button size="sm" variant="ghost" onClick={() => set('thresholds', [...f.thresholds, { minAmount: '', approverRoles: [roles[1] || roles[0]] }])}><Plus size={13} />Add level</Button>}</div>
          {!f.thresholds.length && <p className="text-xs text-slate-500">No thresholds — none are invented. Add a level to restrict larger requests to specific approvers.</p>}
          {f.thresholds.map((t, i) => <div key={i} className="mb-2 rounded-xl bg-slate-50 p-2.5"><div className="flex items-end gap-2"><Field label="From request value ₹" className="flex-1"><Input type="number" min="0" disabled={!edit} value={t.minAmount} onChange={(e) => setTier(i, { minAmount: e.target.value })} /></Field>{edit && <button type="button" aria-label="Remove level" className="pb-2 text-slate-400 hover:text-red-600" onClick={() => set('thresholds', f.thresholds.filter((_, j) => j !== i))}><Trash2 size={15} /></button>}</div>
            <div className="mt-1.5 flex flex-wrap gap-2">{roles.map((r) => <label key={r} className="flex items-center gap-1 text-xs"><input type="checkbox" disabled={!edit} checked={t.approverRoles.includes(r)} onChange={() => setTier(i, { approverRoles: toggleRole(t.approverRoles, r) })} />{roleLabel(r)}</label>)}</div></div>)}
          {f.thresholds.length > 0 && <p className="mt-1 text-xs text-amber-700">With levels in use, an estimated price is required on every request line (the level depends on the request value).</p>}
          <div className="mt-3 space-y-2"><Switch checked={f.blockSelfApproval} disabled={!edit} onChange={(v) => set('blockSelfApproval', v)} label="Requesters cannot approve their own request (Owner excepted)" /><Switch checked={f.requireEstimatedPrices} disabled={!edit} onChange={(v) => set('requireEstimatedPrices', v)} label="Require an estimated price on every request line" /></div></Card>
        <Card title="Budgets & quotations">
          <Field label="Budget enforcement" hint="Off = a budget never stops or flags anything. Warn = show a warning. Block = refuse requests / orders that would exceed the budget. Never applies where no budget is configured."><Select disabled={!edit} value={f.enforcement} onChange={(e) => set('enforcement', e.target.value)}><option value="off">Off</option><option value="warn">Warn</option><option value="block">Block</option></Select></Field>
          <div className="mt-3 space-y-2"><Switch checked={f.requireBeforeOrder} disabled={!edit} onChange={(v) => set('requireBeforeOrder', v)} label="A quotation must be selected before an order can be created" /><p className="text-xs text-slate-500">There is no required number of quotations and no lowest-price rule.</p></div>
          <div className="mt-3"><Field label="Goods are received into (default)" hint="Orders can name another stock department, e.g. Bar"><Select disabled={!edit} value={f.defaultDeliverTo} onChange={(e) => set('defaultDeliverTo', e.target.value)}>{s.stockDepartments.map((d) => <option key={d}>{d}</option>)}</Select></Field></div></Card>
        <Card title="Invoices & payments">
          <div className="space-y-2"><Switch checked={f.requireVerification} disabled={!edit} onChange={(v) => set('requireVerification', v)} label="An invoice must be verified before it can be paid" /></div>
          <div className="mt-3 grid grid-cols-2 gap-3"><Field label="Price tolerance %" hint="Blank = every price difference is flagged"><Input type="number" min="0" max="100" step="0.1" disabled={!edit} value={f.tolerance} onChange={(e) => set('tolerance', e.target.value)} /></Field></div>
          <div className="mt-3"><Field label="Payment methods" hint={`Comma separated. Blank = use the property list (${(s.effectivePaymentMethods || []).join(', ') || 'none'}), which is itself still to be confirmed.`}><Input disabled={!edit} value={f.methods} onChange={(e) => set('methods', e.target.value)} placeholder="e.g. Bank Transfer, Cash" /></Field></div></Card>
      </div>
    </div>
  );
}
