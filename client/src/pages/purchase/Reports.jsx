import { useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../store/auth';
import { useGet } from '../../hooks/useApi';
import { Async, Button, Card, EmptyState, PageHeader, Select } from '../../components/ui';
import { toast } from '../../store/toast';
import { DEPARTMENTS } from '../../utils/constants';
import { SubNav, Filters, Notice, rs, clean, monthStart, today } from './shared';

export default function Reports() {
  const can = useAuth((s) => s.can); const cat = useGet('/purchase/reports'); const vendors = useGet('/purchase/vendors'); const [key, setKey] = useState('requests'); const [f, setF] = useState({ from: monthStart(), to: today(), vendor: '', department: '', status: '' });
  const q = clean(f); const g = useGet(`/purchase/reports/${key}`, q); const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const csv = async () => { try { const r = await api.get(`/purchase/reports/${key}`, { params: { ...q, format: 'csv' }, responseType: 'blob' }); const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `purchase-${key}.csv`; a.click(); URL.revokeObjectURL(a.href); } catch { toast.error('Could not export'); } };
  const cell = (c, v) => (v === '' || v == null ? '' : c.type === 'money' ? rs(v) : c.type === 'number' ? Math.round(Number(v) * 1000) / 1000 : v);
  return (
    <div><SubNav can={can} />
      <PageHeader title="Purchase reports" subtitle="From recorded requests, quotations, orders, receipts, returns, invoices and payments" actions={<Button variant="secondary" onClick={csv}><Download size={14} />Export CSV</Button>} />
      <Notice tone="blue" title="Stages are never added together">Requested, approved, ordered, received, invoiced and paid are reported separately so the same purchase is not counted twice. The PDF lists no purchase reports yet — these are provisional until the hotel confirms what it needs (Q43).</Notice>
      <Filters from={f.from} to={f.to} setFrom={(v) => set('from', v)} setTo={(v) => set('to', v)}>
        <label className="text-xs font-semibold text-slate-600">Report<Select value={key} onChange={(e) => setKey(e.target.value)}>{(cat.data || []).map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Vendor<Select value={f.vendor} onChange={(e) => set('vendor', e.target.value)}><option value="">All</option>{(vendors.data || []).map((v) => <option key={v._id} value={v._id}>{v.name}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Department<Select value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All</option>{DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}</Select></label>
        <label className="text-xs font-semibold text-slate-600">Status<input className="input" value={f.status} onChange={(e) => set('status', e.target.value)} placeholder="exact status" /></label>
        <Button variant="ghost" size="sm" onClick={() => setF((x) => ({ ...x, from: '', to: '' }))}>All dates</Button></Filters>
      <Card title={g.data?.title} pad={false} badge={g.data && <span className="text-xs text-slate-500">{g.data.count} rows</span>}>
        <Async state={g} isEmpty={(d) => !d.rows.length} empty={<EmptyState icon={BarChart3} title="No records for these filters" />}>{(d) => (
          <div className="scroll-thin overflow-x-auto"><table className="min-w-full divide-y divide-slate-100 text-sm"><thead><tr>{d.columns.map((c) => <th key={c.key} className={`th ${c.type === 'money' || c.type === 'number' ? 'text-right' : ''}`}>{c.label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">{d.rows.map((r, i) => <tr key={i}>{d.columns.map((c) => <td key={c.key} className={`td ${c.type === 'money' || c.type === 'number' ? 'text-right tabular-nums' : ''}`}>{cell(c, r[c.key])}</td>)}</tr>)}</tbody>
            {Object.keys(d.totals).length > 0 && <tfoot><tr className="bg-slate-50 font-bold">{d.columns.map((c, i) => <td key={c.key} className={`td ${c.type === 'money' || c.type === 'number' ? 'text-right tabular-nums' : ''}`}>{i === 0 ? 'Totals' : d.totals[c.key] != null ? cell(c, d.totals[c.key]) : ''}</td>)}</tr></tfoot>}</table></div>)}</Async></Card>
    </div>
  );
}
