import { useEffect, useState } from 'react';
import api, { apiError } from '../services/api';
import { Button } from './ui';

// Photos and documents on a Phase 14 record. Files open with the user's own login, never a public link.
export default function Evidence({ target, id, canAdd }) {
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const load = () => api.get(`/evidence/${target}/${id}`).then((r) => setFiles(r.data.data)).catch((e) => setError(apiError(e).message || String(apiError(e))));
  useEffect(() => { load(); }, [target, id]);
  const open = async (f) => { try { const r = await api.get(`/evidence/file/${f._id}`, { responseType: 'blob' }); window.open(URL.createObjectURL(r.data), '_blank', 'noopener'); } catch (e) { setError(apiError(e).message || 'Could not open the file'); } };
  const upload = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return; setError('');
    try { await api.post(`/evidence/${target}/${id}`, file, { params: { name: file.name }, headers: { 'Content-Type': file.type } }); await load(); } catch (err) { setError(apiError(err).message || String(apiError(err))); }
  };
  return (
    <div className="my-2 text-sm print:hidden">
      <b>Photos and documents:</b> {files.length === 0 && <span className="text-slate-500">none</span>}
      {files.map((f) => <Button key={f._id} size="sm" variant="secondary" className="mx-1" onClick={() => open(f)}>{f.originalName || f.mimeType}</Button>)}
      {canAdd && <label className="ml-2 cursor-pointer underline">Add<input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" onChange={upload} /></label>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </div>
  );
}
