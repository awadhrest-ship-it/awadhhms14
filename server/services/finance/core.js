/** Phase 12 shared helpers: money (integer paise), IST dates, finance settings. Nothing here encodes hotel policy - the PDF marks it TBC. */
const { z } = require('zod');
const PC = require('../purchase/core');
const M = require('../restaurant/money');
const { Property } = require('../../models');
const { todayStr, addDays } = require('../../utils/dates');
const { bad } = require('../../utils/ApiError');

const rupees = (m) => M.fromMinor(m || 0);
const toMinor = PC.toMinorStrict;
const isDup = PC.isDup;
const istDate = (d) => todayStr(d instanceof Date ? d : new Date(d));
const ymd = (v, label = 'Date') => { const s = String(v ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())) throw bad(`${label} is not a valid date (YYYY-MM-DD)`); return s; };
const startOf = (s) => new Date(`${s}T00:00:00+05:30`);
const endOf = (s) => new Date(`${s}T23:59:59.999+05:30`);
const monthStart = () => `${todayStr().slice(0, 7)}-01`;
/** Report period from a query: default = the current month in hotel time. Returns { from, to, start, end } (IST). */
function period(q = {}) {
  const from = q.from ? ymd(q.from, 'From date') : monthStart(); const to = q.to ? ymd(q.to, 'To date') : todayStr();
  if (from > to) throw bad('The From date is after the To date');
  if ((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 864e5 > 800) throw bad('Choose a period of at most about two years');
  return { from, to, start: startOf(from), end: endOf(to) };
}
const sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
const addTo = (o, k, v) => { o[k] = (o[k] || 0) + v; };

/* ------------------------------------------------------------------ settings */
const METHOD_CLASSES = ['cash', 'bank', 'other'];
const FINANCE_DEFAULTS = {
  // Which payment methods are CASH (drives cashier closing) and which settle through a bank (drives bank reconciliation). The hotel's method list is TBC (Q14):
  // until someone saves this under Finance -> Settings the defaults below are PROVISIONAL (Cash = cash; Card / UPI / Bank Transfer = bank) and the UI says so.
  methodClasses: { Cash: 'cash', Card: 'bank', UPI: 'bank', 'Bank Transfer': 'bank' }, methodClassesConfigured: false,
  expenses: { categories: [], autoMarkPaid: false, requireReceipt: false, methods: null },     // no categories / thresholds are invented; approval thresholds live in the Phase 1 rule for 'Expense'
  refunds: { methods: null },                                                                   // null = the property-wide payment-method list
  budgets: { includeExpenses: true },
  cash: { requireAssignedCounter: true },
  receivables: { creditDays: { corporate: null, 'travel-agent': null }, ageBuckets: [30, 60, 90] },   // credit terms TBC: null = no due date is ever produced; buckets only describe days since billing
  pnl: { purchaseBasis: 'payments', includeRepairCosts: false },                               // payments = cash basis (net vendor payments by payment date); invoices = recorded invoices by invoice date. Never both.
  tax: { rates: [] },                                                                           // GST rates are TBC: none exist until configured
  bank: { matchWindowDays: 5 },
  bar: { decisionNote: '' },                                                                    // bar billing destination is undecided (Phase 8); this is a note only
};
const deep = (a, b) => { if (b === undefined || b === null) return a; if (Array.isArray(a) || typeof a !== 'object' || a === null) return b; const o = { ...a }; for (const k of Object.keys(b)) o[k] = k in a ? deep(a[k], b[k]) : b[k]; return o; };
async function financeSettings() {
  const p = await Property.findOne().lean(); const stored = p?.settings?.finance || {};
  const s = deep(FINANCE_DEFAULTS, stored);
  if (Array.isArray(stored.tax?.rates)) s.tax.rates = stored.tax.rates;
  if (Array.isArray(stored.expenses?.categories)) s.expenses.categories = stored.expenses.categories;
  if (stored.methodClasses && typeof stored.methodClasses === 'object') s.methodClasses = stored.methodClasses;   // a stored map replaces the demo map entirely
  const methods = (p?.settings?.paymentMethods) || [];
  return { ...s, paymentMethods: methods, currency: p?.settings?.currency || 'INR' };
}
const classify = (method, s) => { const m = String(method || '').trim(); if (!m) return 'unclassified'; const map = s.methodClasses || {}; const k = Object.keys(map).find((x) => x.toLowerCase() === m.toLowerCase()); return k ? map[k] : 'unclassified'; };

const rate = z.object({
  code: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(60), type: z.enum(['GST', 'CGST', 'SGST', 'IGST', 'Cess', 'Other']).default('GST'),
  ratePercent: z.number().min(0).max(100), effectiveFrom: z.string().optional().or(z.literal('')), effectiveTo: z.string().optional().or(z.literal('')),
  department: z.string().trim().max(40).optional().or(z.literal('')), category: z.string().trim().max(60).optional().or(z.literal('')), taxable: z.boolean().default(true),
});
const settingsIn = z.object({
  methodClasses: z.record(z.string().trim().min(1).max(40), z.enum(METHOD_CLASSES)).optional(),
  expenses: z.object({ categories: z.array(z.string().trim().min(1).max(60)).max(60).optional(), autoMarkPaid: z.boolean().optional(), requireReceipt: z.boolean().optional(), methods: z.array(z.string().trim().min(1).max(40)).nullable().optional() }).optional(),
  refunds: z.object({ methods: z.array(z.string().trim().min(1).max(40)).nullable().optional() }).optional(),
  budgets: z.object({ includeExpenses: z.boolean().optional() }).optional(),
  cash: z.object({ requireAssignedCounter: z.boolean().optional() }).optional(),
  receivables: z.object({ creditDays: z.object({ corporate: z.number().int().min(0).max(1000).nullable().optional(), 'travel-agent': z.number().int().min(0).max(1000).nullable().optional() }).optional(), ageBuckets: z.array(z.number().int().min(1).max(3650)).min(1).max(6).optional() }).optional(),
  pnl: z.object({ purchaseBasis: z.enum(['payments', 'invoices']).optional(), includeRepairCosts: z.boolean().optional() }).optional(),
  tax: z.object({ rates: z.array(rate).max(40).optional() }).optional(),
  bank: z.object({ matchWindowDays: z.number().int().min(0).max(60).optional() }).optional(),
  bar: z.object({ decisionNote: z.string().max(500).optional() }).optional(),
}).strict();
const validateSettings = (body) => {
  const { parse } = require('../../utils/wrap'); const d = parse(settingsIn, body);
  if (d.receivables?.ageBuckets) { const b = d.receivables.ageBuckets; if (b.some((x, i) => i && x <= b[i - 1])) throw bad('Ageing buckets must be increasing'); }
  (d.tax?.rates || []).forEach((r) => { if (r.effectiveFrom) ymd(r.effectiveFrom, 'Effective from'); if (r.effectiveTo) ymd(r.effectiveTo, 'Effective to'); });
  return d;
};

module.exports = { rupees, toMinor, isDup, istDate, ymd, startOf, endOf, period, monthStart, sum, addTo, financeSettings, FINANCE_DEFAULTS, classify, validateSettings, deep, M, PC, addDays, todayStr };
