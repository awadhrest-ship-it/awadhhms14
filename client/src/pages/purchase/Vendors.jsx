import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useAction, useGet } from '../../hooks/useApi';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Table, Textarea } from '../../components/ui';
import { Modal } from '../../components/feedback';
import { toast } from '../../store/toast';
import { SubNav, Filters, Search_, useSearch, Mono } from './shared';

export default function Vendors() {
  const can = useAuth((s) => s.can); const nav = useNavigate(); const [f, set, q] = useSearch({ search: '', active: 'true' }); const g = useGet('/purchase/vendors', q); const [form, setForm] = useState(null);
  return (
    <div><SubNav can={can} />
      <PageHeader title="Vendors" subtitle="Suppliers you quote, order from and pay. Vendors with history are deactivated, never deleted." actions={can('purchase.vendor.manage') && <Button onClick={() => setForm({})}><Plus size={15} />Add vendor</Button>} />
      <Filters><Search_ value={f.search} onChange={(v) => set('search', v)} placeholder="Name, code, contact, phone" /><label className="text-xs font-semibold text-slate-600">Status<Select value={f.active} onChange={(e) => set('active', e.target.value)}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></Select></label></Filters>
      <Card pad={false}><Async state={g} empty={<EmptyState icon={Building2} title="No vendors found" />}>{(rows) => <Table rows={rows} onRow={(v) => nav(`/purchase/vendors/${v._id}`)} columns={[
        { header: 'Vendor', render: (v) => <span><span className="font-semibold">{v.name}</span><span className="block text-xs text-slate-500"><Mono>{v.code}</Mono></span></span> },
        { header: 'Contact', render: (v) => <span>{v.contactPerson || '—'}<span className="block text-xs text-slate-500">{[v.phone, v.email].filter(Boolean).join(' · ')}</span></span> },
        { header: 'Terms', render: (v) => <span className="text-xs text-slate-600">{v.paymentTerms || '—'}{v.creditDays != null ? ` · ${v.creditDays} days` : ''}</span> },
        { header: 'Status', render: (v) => <Badge tone={v.active ? 'green' : 'slate'}>{v.active ? 'Active' : 'Inactive'}</Badge> }]} />}</Async></Card>
      {form && <VendorForm vendor={form} onClose={() => setForm(null)} onDone={() => { setForm(null); g.reload(); }} />}
    </div>
  );
}
export function VendorForm({ vendor, onClose, onDone }) {
  const edit = !!vendor._id; const [f, setF] = useState({ name: vendor.name || '', code: vendor.code || '', contactPerson: vendor.contactPerson || '', phone: vendor.phone || '', email: vendor.email || '', address: vendor.address || '', taxId: vendor.taxId || '', paymentTerms: vendor.paymentTerms || '', creditDays: vendor.creditDays ?? '', notes: vendor.notes || '' });
  const [run, busy] = useAction(); const [err, setErr] = useState(''); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const go = async () => { setErr(''); const b = { ...f, creditDays: f.creditDays === '' ? null : Number(f.creditDays) }; if (edit) delete b.code; try { const r = await run(() => (edit ? api.put(`/purchase/vendors/${vendor._id}`, b) : api.post('/purchase/vendors', b))); toast.success('Vendor saved'); onDone(r.data.data); } catch (e) { setErr(e.message); } };
  return <Modal open onClose={onClose} title={edit ? `Edit ${vendor.name}` : 'Add vendor'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={f.name.trim().length < 2} onClick={go}>Save</Button></>}>
    <div className="space-y-3">{err && <p className="rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700" role="alert">{err}</p>}
      <div className="grid grid-cols-2 gap-3"><Field label="Vendor name" required className="col-span-2"><Input value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        {!edit && <Field label="Code" hint="Leave blank to auto-number"><Input value={f.code} onChange={(e) => set('code', e.target.value)} /></Field>}<Field label="Contact person"><Input value={f.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field><Field label="E-mail"><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field></div>
      <Field label="Address"><Input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      <p className="text-xs font-semibold text-slate-500">Optional information — nothing here is required or assumed by the system</p>
      <div className="grid grid-cols-3 gap-3"><Field label="Tax ID"><Input value={f.taxId} onChange={(e) => set('taxId', e.target.value)} /></Field><Field label="Payment terms"><Input value={f.paymentTerms} onChange={(e) => set('paymentTerms', e.target.value)} /></Field><Field label="Credit days"><Input type="number" min="0" value={f.creditDays} onChange={(e) => set('creditDays', e.target.value)} /></Field></div>
      <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div></Modal>;
}
