import { useState } from 'react';
import { Button, Input } from './ui';

// Small edit form for a record. fields: [key, label, type?]. onSave must resolve true when saved.
export default function EditInline({ fields, initial, onSave }) {
  const start = () => Object.fromEntries(fields.map(([k, , t]) => [k, t === 'date' ? String(initial[k] || '').slice(0, 10) : initial[k] ?? '']));
  const [v, setV] = useState(null);
  if (!v) return <Button size="sm" variant="secondary" onClick={() => setV(start())}>Edit</Button>;
  return (
    <form className="my-2 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await onSave(v)) setV(null); }}>
      {fields.map(([k, label, type = 'text']) => <label key={k} className="text-xs">{label}<Input className="w-auto" type={type} step="any" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}
      <Button size="sm" type="submit">Save</Button><Button size="sm" type="button" variant="secondary" onClick={() => setV(null)}>Cancel</Button>
    </form>
  );
}
