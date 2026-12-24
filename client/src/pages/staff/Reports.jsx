import { useState } from 'react';
import { Download, FileBarChart } from 'lucide-react';
import { useGet, useAction } from '../../hooks/useApi';
import api from '../../services/api';
import { Async, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Pills, Select, Table } from '../../components/ui';
import { toast } from '../../store/toast';
import { DeptSelect, hm, ymdOf } from '../../components/staff';
import { fmtDateTime, fmtHotelDate } from '../../utils/format';

const cell = (c, v) => (v == null || v === '' ? '—' : c.type === 'date' ? fmtHotelDate(v) : c.type === 'time' ? (String(v).length > 10 ? fmtDateTime(v) : v) : c.type === 'money' ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(v) : String(v));
export default function Reports() {
  const types = useGet('/staff/reports'); const [type, setType] = useState(''); const [f, setF] = useState({ from: `${ymdOf().slice(0, 7)}-01`, to: ymdOf(), department: '', status: '' }); const [run, busy] = useAction();
  const t = type || types.data?.[0]?.key; const rep = useGet(t ? `/staff/reports/${t}` : null, { from: f.from, to: f.to, department: f.department || undefined, status: f.status || undefined });
  const csv = async () => { try { const r = await run(() => api.get(`/staff/reports/${t}`, { params: { ...f, department: f.department || undefined, status: f.status || undefined, format: 'csv' }, responseType: 'blob' })); const u = URL.createObjectURL(r.data); const a = document.createElement('a'); a.href = u; a.download = `staff-${t}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); } catch (e) { toast.error(e.message); } };
  return (
    <div className="space-y-4"><PageHeader title="Staff reports" subtitle="Computed from stored records, scoped to your department unless you can see all" actions={<Button variant="secondary" loading={busy} disabled={!t || rep.loading} onClick={csv}><Download size={15} /> Export CSV</Button>} />
      <Async state={types} isEmpty={() => false}>{(list) => <Pills items={list.map((x) => ({ key: x.key, label: x.title }))} value={t} onChange={setType} />}</Async>
      <div className="flex flex-wrap items-end gap-2"><Field label="From"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field><Field label="To"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field><Field label="Department"><DeptSelect value={f.department} onChange={(v) => setF({ ...f, department: v })} /></Field><Field label="Status (where applicable)"><Input value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} placeholder="e.g. Approved" /></Field></div>
      <Card pad={false} title={rep.data?.title}><Async state={rep} isEmpty={(d) => !d.rows.length} empty={<EmptyState icon={FileBarChart} title="No data for this report" text="Try a wider date range or another department." />}>{(d) => (<>
        <div className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-2 text-xs text-slate-600">{Object.entries(d.summary).map(([k, v]) => <Badge key={k}>{k}: {String(v)}</Badge>)}</div>
        <Table dense rows={d.rows.map((r, i) => ({ ...r, _id: i }))} columns={d.columns.map((c) => ({ header: c.label, render: (r) => cell(c, r[c.key]) }))} /></>)}</Async></Card>
    </div>
  );
}
