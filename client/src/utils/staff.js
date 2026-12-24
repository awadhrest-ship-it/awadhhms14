/** Pure Phase 11 helpers (no React): hotel-time formatting and conversion. Unit-tested in staff.test.js. */
import { addDaysISO } from './format.js';

/** "9h 05m" from minutes. */
export const mins = (m) => (m == null || m === '' ? '—' : `${Math.floor(m / 60)}h ${String(Math.abs(m) % 60).padStart(2, '0')}m`);
/** Hotel (IST) wall-clock "HH:MM" of an instant. */
export const hm = (v) => (v ? new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date(v)) : '—');
/** ISO instant (with +05:30) from a hotel date + "HH:MM"; nextDay moves it past midnight. Mirrors the server, which stores exact instants. */
export const istIso = (date, time, nextDay = false) => (time ? `${nextDay ? addDaysISO(date, 1) : date}T${time}:00+05:30` : undefined);
export const ymdOf = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
export const monthOf = (iso) => iso.slice(0, 7);
export const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const monthLabel = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const dayLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
export const dateOnly = (v) => (v ? new Date(v).toISOString().slice(0, 10) : '');
export const intervalsText = (iv) => (iv || []).map((i) => `${i.start}–${i.end}${i.nextDay ? ' (+1)' : ''}`).join(', ');
