import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useGet, useAction } from '../../hooks/useApi';
import api, { apiError } from '../../services/api';
import { Async, Button, Card, Field, Input, PageHeader, Select, Switch, Textarea } from '../../components/ui';
import { DeptSelect } from '../../components/staff';
import { toast } from '../../store/toast';
import { useCan } from '../../store/auth';
import { toISO } from '../../utils/format';

const blank = { fullName: '', phone: '', email: '', department: '', designation: '', role: '', dateOfJoining: '', employmentType: '', dateOfBirth: '', gender: '', notes: '', address: { line1: '', line2: '', city: '', state: '', pincode: '' }, emergencyContact: { name: '', relation: '', phone: '' }, biometric: '' };
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null));

export default function EmployeeForm() {
  const { id } = useParams(); const edit = !!id; const nav = useNavigate(); const can = useCan(); const [run, busy] = useAction();
  const existing = useGet(edit ? `/staff/employees/${id}` : null); const roles = useGet(can('users.view', 'users.create') ? '/roles' : null); const unlinked = useGet(!edit && can('users.edit') ? '/staff/employees/unlinked-users' : null);
  const [f, setF] = useState(blank); const [login, setLogin] = useState({ mode: 'none', email: '', password: '', role: '', userId: '' }); const [err, setErr] = useState({}); const [top, setTop] = useState('');
  useEffect(() => { const e = existing.data; if (e) setF({ ...blank, ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v ?? blank[k] ?? ''])), role: e.role?._id || '', dateOfJoining: toISO(e.dateOfJoining), dateOfBirth: toISO(e.dateOfBirth), address: { ...blank.address, ...(e.address || {}) }, emergencyContact: { ...blank.emergencyContact, ...(e.emergencyContact || {}) }, biometric: (e.biometricIds || []).join(', ') }); }, [existing.data]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const nest = (g, k, v) => setF((x) => ({ ...x, [g]: { ...x[g], [k]: v } }));
  const linkedUser = edit && existing.data?.user;
  const submit = async (e) => {
    e.preventDefault(); setErr({}); setTop('');
    const miss = {}; if (f.fullName.trim().length < 2) miss.fullName = 'Enter the full name'; if (!f.department) miss.department = 'Choose a department'; if (f.email && !/^\S+@\S+\.\S+$/.test(f.email)) miss.email = 'Enter a valid email';
    if (login.mode === 'new') { if (!/^\S+@\S+\.\S+$/.test(login.email)) miss['login.email'] = 'Login email required'; if (login.password.length < 8) miss['login.password'] = 'At least 8 characters'; if (!login.role) miss['login.role'] = 'Choose a role'; }
    if (login.mode === 'link' && !login.userId) miss['login.userId'] = 'Choose a login'; if (Object.keys(miss).length) return setErr(miss);
    const body = { fullName: f.fullName.trim(), phone: f.phone, email: f.email, department: f.department, designation: f.designation, employmentType: f.employmentType, gender: f.gender, notes: f.notes, dateOfJoining: f.dateOfJoining, dateOfBirth: f.dateOfBirth,
      address: clean(f.address), emergencyContact: clean(f.emergencyContact), biometricIds: f.biometric.split(',').map((s) => s.trim()).filter(Boolean), ...(f.role ? { role: f.role } : {}) };
    for (const k of ['phone', 'email', 'designation', 'employmentType', 'gender', 'notes', 'dateOfJoining', 'dateOfBirth']) if (body[k] === '') body[k] = edit ? null : undefined;
    if (!edit) { if (login.mode === 'new') body.login = { email: login.email, password: login.password, role: login.role }; if (login.mode === 'link') body.userId = login.userId; }
    try { const r = await run(() => (edit ? api.put(`/staff/employees/${id}`, body) : api.post('/staff/employees', body))); toast.success(edit ? 'Employee updated' : 'Employee created'); nav(`/staff/employees/${(r.data.data || r.data)._id || id}`); }
    catch (x) { const d = x.details; if (d?.length) setErr(Object.fromEntries(d.map((i) => [i.field, i.message]))); setTop(x.message); }
  };
  const form = (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {top && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{top}</p>}
      <Card title="Profile">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" required error={err.fullName}><Input value={f.fullName} onChange={(e) => set('fullName', e.target.value)} error={err.fullName} autoFocus /></Field>
          <Field label="Designation"><Input value={f.designation} onChange={(e) => set('designation', e.target.value)} placeholder="e.g. Room attendant" /></Field>
          <Field label="Department" required error={err.department} hint={linkedUser ? 'Changing this also changes the linked login (needs “Edit users”).' : undefined}><DeptSelect all="Choose department…" value={f.department} onChange={(v) => set('department', v)} error={err.department} /></Field>
          <Field label="Role" hint={linkedUser ? 'The role of the linked login (needs “Edit users”).' : 'Optional while the person has no login.'}><Select value={f.role} onChange={(e) => set('role', e.target.value)} disabled={!roles.data}><option value="">{roles.data ? 'No role' : 'Not available for your role'}</option>{(roles.data || []).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</Select></Field>
          <Field label="Phone"><Input inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
          <Field label="Email" error={err.email}><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} error={err.email} /></Field>
          <Field label="Date of joining"><Input type="date" value={f.dateOfJoining} onChange={(e) => set('dateOfJoining', e.target.value)} /></Field>
          <Field label="Employment type" hint="Free text; the hotel has not defined categories."><Input value={f.employmentType} onChange={(e) => set('employmentType', e.target.value)} placeholder="e.g. Full-time" /></Field>
          <Field label="Date of birth"><Input type="date" value={f.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} /></Field>
          <Field label="Gender"><Input value={f.gender} onChange={(e) => set('gender', e.target.value)} /></Field>
        </div>
      </Card>
      <Card title="Address"><div className="grid gap-3 sm:grid-cols-2">
        <Field label="Address line 1"><Input value={f.address.line1} onChange={(e) => nest('address', 'line1', e.target.value)} /></Field><Field label="Address line 2"><Input value={f.address.line2} onChange={(e) => nest('address', 'line2', e.target.value)} /></Field>
        <Field label="City"><Input value={f.address.city} onChange={(e) => nest('address', 'city', e.target.value)} /></Field><Field label="State"><Input value={f.address.state} onChange={(e) => nest('address', 'state', e.target.value)} /></Field><Field label="Pincode"><Input inputMode="numeric" value={f.address.pincode} onChange={(e) => nest('address', 'pincode', e.target.value)} /></Field></div></Card>
      <Card title="Emergency contact"><div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name"><Input value={f.emergencyContact.name} onChange={(e) => nest('emergencyContact', 'name', e.target.value)} /></Field><Field label="Relation"><Input value={f.emergencyContact.relation} onChange={(e) => nest('emergencyContact', 'relation', e.target.value)} /></Field><Field label="Phone"><Input inputMode="tel" value={f.emergencyContact.phone} onChange={(e) => nest('emergencyContact', 'phone', e.target.value)} /></Field></div></Card>
      <Card title="Attendance device & notes">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Attendance-device ID(s)" hint="Comma separated. Maps this person to punches from a biometric device or file import." error={err.biometricIds}><Input value={f.biometric} onChange={(e) => set('biometric', e.target.value)} placeholder="e.g. 1001" /></Field>
          <Field label="Notes"><Textarea value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field></div>
      </Card>
      {!edit && (
        <Card title="Application login">
          <p className="mb-3 text-sm text-slate-500">An employee can exist without a login. Only people with a login can receive tasks in the app.</p>
          <div className="mb-3 flex flex-wrap gap-2">{[['none', 'No login yet'], ['new', 'Create a login', can('users.create')], ['link', 'Link an existing login', can('users.edit')]].filter((x) => x[2] !== false).map(([k, l]) => <button type="button" key={k} onClick={() => setLogin({ ...login, mode: k })} className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${login.mode === k ? 'bg-brand-100 text-brand-700 ring-1 ring-brand-300' : 'bg-slate-100 text-slate-600'}`}>{l}</button>)}</div>
          {login.mode === 'new' && <div className="grid gap-3 sm:grid-cols-3"><Field label="Login email" required error={err['login.email']}><Input type="email" value={login.email} onChange={(e) => setLogin({ ...login, email: e.target.value })} error={err['login.email']} /></Field><Field label="Temporary password" required error={err['login.password']}><Input type="password" autoComplete="new-password" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} error={err['login.password']} /></Field><Field label="Role" required error={err['login.role']}><Select value={login.role} onChange={(e) => setLogin({ ...login, role: e.target.value })} error={err['login.role']}><option value="">Choose role…</option>{(roles.data || []).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</Select></Field></div>}
          {login.mode === 'link' && <Field label="Existing login" required error={err['login.userId']} hint="The employee takes that login's department and role; linking never widens anyone's access."><Select value={login.userId} onChange={(e) => setLogin({ ...login, userId: e.target.value })} error={err['login.userId']}><option value="">Choose login…</option>{(unlinked.data || []).map((u) => <option key={u._id} value={u._id}>{u.name} · {u.email} · {u.department}</option>)}</Select></Field>}
        </Card>
      )}
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => nav(-1)}>Cancel</Button><Button type="submit" loading={busy}>{edit ? 'Save changes' : 'Create employee'}</Button></div>
    </form>
  );
  return (<div className="mx-auto max-w-3xl space-y-4"><PageHeader title={edit ? 'Edit employee' : 'New employee'} back />{edit ? <Async state={existing} isEmpty={() => false}>{() => form}</Async> : form}</div>);
}
