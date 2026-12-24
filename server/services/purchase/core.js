/** Phase 9 shared helpers. Money = integer paise (reuses the Phase 6 money utility); quantities = the Phase 4 unit engine. */
const M = require('../restaurant/money');
const U = require('../inventory/units');
const { InventoryItem } = require('../../models');
const { bad, forbidden, conflict } = require('../../utils/ApiError');

const MAX_PRICE_MINOR = 1e11;       // ₹1,000 million per unit - a typo guard, not a policy
const MAX_QTY = 1e6;

/* ------------------------------------------------------------------ money */
/** Rupees (number or numeric string) -> integer paise. At most 2 decimals, never negative, never absurd. */
function toMinorStrict(v, label = 'Amount', { allowZero = true, optional = false } = {}) {
  if (v == null || v === '') { if (optional) return undefined; throw bad(`${label} is required`); }
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${label} must be a number`);
  if (n < 0) throw bad(`${label} cannot be negative`);
  if (!M.isMoney(n)) throw bad(`${label} can have at most 2 decimal places`);
  const m = M.toMinor(n);
  if (m > MAX_PRICE_MINOR) throw bad(`${label} is too large`);
  if (!allowZero && m <= 0) throw bad(`${label} must be greater than zero`);
  return m;
}
/** round-half-up( quantity x unitPriceMinor ) computed exactly (BigInt) - quantity has at most 6 decimals. */
function lineSubtotal(quantity, unitPriceMinor) {
  const q = U.toQ(quantity);
  return Number((BigInt(q) * BigInt(Math.round(unitPriceMinor)) + 500000n) / 1000000n);
}
/** Normalise one priced line: { quantity, unitPriceMinor, taxPercent? } -> { subtotalMinor, taxMinor, totalMinor }. Tax only when it was supplied. */
function priceLine({ quantity, unitPriceMinor, taxPercent }) {
  const subtotalMinor = lineSubtotal(quantity, unitPriceMinor);
  const taxMinor = taxPercent != null && taxPercent !== '' ? M.percentOf(subtotalMinor, Number(taxPercent)) : 0;
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}
const sum = (arr, k) => arr.reduce((s, x) => s + (x[k] || 0), 0);
function documentTotals(lines, charges = []) {
  const subtotalMinor = sum(lines, 'subtotalMinor'), taxMinor = sum(lines, 'taxMinor'), chargesTotalMinor = sum(charges, 'amountMinor');
  return { subtotalMinor, taxMinor, chargesTotalMinor, totalMinor: subtotalMinor + taxMinor + chargesTotalMinor };
}
function cleanCharges(list) {
  return (list || []).filter((c) => c && (c.label || c.amount)).map((c, i) => {
    const label = String(c.label || '').trim(); if (!label) throw bad(`Charge ${i + 1}: enter a label`);
    return { label: label.slice(0, 60), amountMinor: toMinorStrict(c.amount, `Charge "${label}"`) };
  });
}
function cleanTax(v, label) {
  if (v == null || v === '') return undefined;
  const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 100) throw bad(`${label}: tax % must be between 0 and 100`);
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-9) throw bad(`${label}: tax % can have at most 2 decimals`);
  return n;
}
function cleanQty(v, label = 'Quantity') {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw bad(`${label} must be greater than zero`);
  if (n > MAX_QTY) throw bad(`${label} is too large`);
  if (Math.abs(n * 1e6 - Math.round(n * 1e6)) > 1e-6) throw bad(`${label} can have at most 6 decimals`);
  return n;
}
/** Add rupee twins (`totalMinor` -> `total`) to a document / list for the API. Minor values stay; existing keys are never overwritten. */
function expand(v) {
  if (Array.isArray(v)) return v.map(expand);
  if (v && typeof v.toObject === 'function') v = v.toObject();
  if (!v || typeof v !== 'object' || v instanceof Date || v._bsontype || Buffer.isBuffer(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = expand(x);
  for (const [k, x] of Object.entries(v)) if (k.endsWith('Minor') && typeof x === 'number' && !(k.slice(0, -5) in out)) out[k.slice(0, -5)] = M.fromMinor(x);
  return out;
}
const rupees = (m) => M.fromMinor(m || 0);

/* ------------------------------------------------------------------ quantities */
/** Entered quantity + unit -> exact base micro-units through the Phase 4 conversion engine. Non-catalogue lines (no item) count 1:1. */
function qtyInfo(item, quantity, unit, units) {
  const q = cleanQty(quantity);
  if (!item) return { baseFactor: 1, qtyQ: U.toQ(q), quantity: q };
  const r = U.toBase(item, q, unit, units);                    // throws a clear 400 when no safe conversion exists
  return { baseFactor: r.factor, qtyQ: r.qtyQ, quantity: q };
}
const qFromEntered = (quantity, baseFactor) => U.toQ(Number(quantity) * Number(baseFactor || 1));
const fromQ = U.fromQ;
/** base micro-units -> quantity in the line's entered unit (display) */
const enteredQty = (q, baseFactor) => U.round6(q / U.SCALE / (baseFactor || 1));

async function loadItems(ids) {
  const clean = [...new Set(ids.filter(Boolean).map(String))];
  if (clean.some((i) => !/^[a-f0-9]{24}$/i.test(i))) throw bad('Invalid item');
  return new Map((await InventoryItem.find({ _id: { $in: clean } }).lean()).map((i) => [String(i._id), i]));
}

/* ------------------------------------------------------------------ access */
const canAll = (req) => req.permissions.has('purchase.viewAll');
/** department filter for requests: null = every department. Users without purchase.viewAll only ever see their own department's requests. */
const deptScope = (req) => (canAll(req) ? null : req.user.department);
function needAll(req) { if (!canAll(req)) throw forbidden('Your role cannot see this part of purchasing'); }
function assertRequestAccess(req, pr) {
  if (!canAll(req) && pr.department !== req.user.department) throw forbidden('This purchase request belongs to another department');
}
const scopedKey = (req, key) => `${req.user._id}:${String(key).slice(0, 80)}`;
const hotelDate = (v, label = 'Date') => { const s = v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10); const d = new Date(`${s}T00:00:00.000Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime())) throw bad(`${label} is not a valid date`); return d; };
const optDate = (v, label) => (v ? hotelDate(v, label) : undefined);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const snapVendor = (v) => ({ code: v.code, name: v.name, contactPerson: v.contactPerson, phone: v.phone, email: v.email });
const stamp = (req, action, note) => ({ at: new Date(), by: req.user?._id, byName: req.user?.name, action, note });
const isDup = (e) => e && (e.code === 11000 || /E11000|duplicate key/i.test(e.message || ''));
const idStr = (x) => String(x?._id || x);

module.exports = { M, U, MAX_PRICE_MINOR, toMinorStrict, lineSubtotal, priceLine, documentTotals, cleanCharges, cleanTax, cleanQty, expand, rupees, qtyInfo, qFromEntered, fromQ, enteredQty, loadItems,
  canAll, deptScope, needAll, assertRequestAccess, scopedKey, hotelDate, optDate, norm, snapVendor, stamp, isDup, idStr, conflict };
