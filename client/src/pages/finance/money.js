/** Pure money helpers for the finance UI. The server calculates every amount in integer paise; the browser only formats it. */
export const paiseToRupees = (minor) => (Number.isFinite(Number(minor)) ? Number(minor) / 100 : 0);
export const inrText = (minor) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paiseToRupees(minor));
/** Rupee text -> integer paise, or null when it is not a valid amount with at most 2 decimals (no floating-point drift). */
export const rupeesToPaise = (text) => { const t = String(text ?? '').trim().replace(/,/g, ''); if (!/^\d+(\.\d{1,2})?$/.test(t)) return null; const [i, f = ''] = t.split('.'); return Number(i) * 100 + Number(f.padEnd(2, '0')); };
/** Difference label used by cashier closing: negative = shortage, positive = excess. */
export const cashResult = (differenceMinor) => (differenceMinor < 0 ? 'Shortage' : differenceMinor > 0 ? 'Excess' : 'Balanced');
