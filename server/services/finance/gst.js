/**
 * Module 12.5 (b) - GST reports. INTERNAL reports, not statutory returns: nothing here is filed, and no statutory compliance is claimed.
 *  - Tax amounts come ONLY from tax data that was stored when the document was created: finalised restaurant bills keep the tax lines and rate snapshot they were finalised with.
 *    Those are never recalculated with today's configuration.
 *  - Rates in Finance settings are a CATALOGUE (code, name, type, rate, effective dates, department / category, taxable flag). They are used to label snapshot lines and to flag
 *    lines whose rate / code is not in the catalogue. They are never applied retroactively and never used to fabricate tax for documents that carry none.
 *  - Room charges: Phase 3 stores no tax rate or taxable classification (TBC, Q14). Those charges are reported as "no tax data" (value only). Tax lines posted by room-service are
 *    the restaurant bill's tax (already reported from the bill) and are excluded here to avoid counting them twice.
 *  - Bar sales are not billed anywhere yet and carry no tax: excluded and listed as a note.
 */
const { RestaurantBill, Folio } = require('../../models');
const { period, financeSettings, istDate, sum, addTo, PC, M } = require('./core');

const inRate = (rates, t, date) => rates.find((r) => r.code === t.code && (!r.effectiveFrom || date >= r.effectiveFrom) && (!r.effectiveTo || date <= r.effectiveTo) && Math.abs(Number(r.ratePercent) - Number(t.ratePercent)) < 1e-9);
async function report(req, q = {}) {
  const p = period(q); const st = await financeSettings(); const rates = st.tax.rates || []; const dept = q.department || null;
  const warnings = []; if (!rates.length) warnings.push('No GST rates are configured under Finance → Settings. Figures below come only from tax data stored on the documents; nothing is estimated.');
  const byRate = {}; const byDate = {}; const byDept = {}; const incomplete = []; const rows = []; let taxable = 0, nonTaxable = 0, tax = 0, noData = 0, unknownRate = 0;
  const bump = (map, key, f) => { const o = (map[key] ||= { key, taxableMinor: 0, nonTaxableMinor: 0, taxMinor: 0, noTaxDataMinor: 0, documents: 0 }); f(o); o.documents += 1; };
  if (!dept || dept === 'Restaurant') {
    const bills = await RestaurantBill.find({ status: 'Final', finalisedAt: { $gte: p.start, $lte: p.end } }).select('billNumber totals taxSnapshot finalisedAt totalMinor settlement').lean();
    for (const b of bills) {
      const date = istDate(b.finalisedAt); const netM = M.toMinor(b.totals?.net || 0); const taxableM = M.toMinor(b.totals?.taxable || 0); const lines = b.totals?.taxes || []; const configured = !!b.taxSnapshot?.configured && lines.length > 0;
      if (!configured) { noData += netM; incomplete.push({ source: 'Restaurant bill', ref: b.billNumber, date, valueMinor: netM, reason: 'No tax was configured when this bill was finalised (no tax data stored)' }); bump(byDept, 'Restaurant', (o) => { o.noTaxDataMinor += netM; }); bump(byDate, date, (o) => { o.noTaxDataMinor += netM; }); rows.push({ date, source: 'Restaurant bill', ref: b.billNumber, department: 'Restaurant', classification: 'No tax data', valueMinor: netM, taxableMinor: 0, taxMinor: 0 }); continue; }
      const billTax = sum(lines.map((t) => ({ a: M.toMinor(t.amount) })), 'a'); taxable += taxableM; nonTaxable += Math.max(0, netM - taxableM); tax += billTax;
      bump(byDept, 'Restaurant', (o) => { o.taxableMinor += taxableM; o.nonTaxableMinor += Math.max(0, netM - taxableM); o.taxMinor += billTax; }); bump(byDate, date, (o) => { o.taxableMinor += taxableM; o.nonTaxableMinor += Math.max(0, netM - taxableM); o.taxMinor += billTax; });
      for (const t of lines) { const hit = inRate(rates, t, date); const k = `${t.code}|${t.ratePercent}`; const o = (byRate[k] ||= { code: t.code, name: t.name, ratePercent: t.ratePercent, inConfiguration: !!hit, type: hit?.type || null, category: hit?.category || null, taxableMinor: 0, taxMinor: 0, documents: 0 }); o.taxableMinor += taxableM; o.taxMinor += M.toMinor(t.amount); o.documents += 1; if (!hit) { unknownRate += 1; } }
      rows.push({ date, source: 'Restaurant bill', ref: b.billNumber, department: 'Restaurant', classification: 'Taxable', valueMinor: netM, taxableMinor: taxableM, taxMinor: billTax });
    }
    if (rates.length && unknownRate) warnings.push(`${unknownRate} tax line(s) use a code / rate that is not in the configured catalogue for that date. They are reported as stored, not changed.`);
  }
  if (!dept || dept === 'Front Office') {
    const folios = await Folio.find({ 'charges.date': { $gte: p.start, $lte: p.end } }).select('folioNumber charges').lean();
    for (const f of folios) for (const c of f.charges) { if (c.date < p.start || c.date > p.end) continue; const date = istDate(c.date); const m = M.toMinor(c.amount);
      if (c.source === 'restaurant-pos') continue;                                          // room-service charge / tax: reported through the restaurant bill
      if (c.type === 'Tax') { tax += m; bump(byDept, 'Front Office', (o) => { o.taxMinor += m; }); bump(byDate, date, (o) => { o.taxMinor += m; }); incomplete.push({ source: 'Folio tax charge', ref: f.folioNumber, date, valueMinor: m, reason: 'Tax amount recorded without a rate or taxable value' }); rows.push({ date, source: 'Folio tax charge', ref: f.folioNumber, department: 'Front Office', classification: 'Tax (rate not recorded)', valueMinor: 0, taxableMinor: 0, taxMinor: m }); }
      else if (['Room', 'Extra Bed', 'Other'].includes(c.type)) { noData += m; bump(byDept, 'Front Office', (o) => { o.noTaxDataMinor += m; }); bump(byDate, date, (o) => { o.noTaxDataMinor += m; }); rows.push({ date, source: `Folio ${c.type} charge`, ref: f.folioNumber, department: 'Front Office', classification: 'No tax data', valueMinor: m, taxableMinor: 0, taxMinor: 0 }); } }
    if (rows.some((r) => r.department === 'Front Office')) warnings.push('Room charges carry no tax rate or taxable classification in the system (the hotel has not confirmed room tax, PDF Q14). They are listed as "no tax data".');
  }
  return PC.expand({ period: { from: p.from, to: p.to }, department: dept, basis: 'Invoice basis: restaurant bills by finalisation date; folio charges by charge date',
    summary: { taxableValueMinor: taxable, nonTaxableValueMinor: nonTaxable, taxCollectedMinor: tax, noTaxDataValueMinor: noData, incompleteDocuments: incomplete.length },
    byRate: Object.values(byRate), byDepartment: Object.values(byDept).map((o) => ({ ...o, department: o.key })), byDate: Object.values(byDate).sort((a, b) => a.key.localeCompare(b.key)).map((o) => ({ ...o, date: o.key })),
    incomplete: incomplete.slice(0, 300), rows: rows.sort((a, b) => a.date.localeCompare(b.date)), configuredRates: rates, warnings,
    disclaimer: 'Internal management report. It is not a GST return, carries no statutory filing data and does not claim compliance.', barNote: 'Bar sales are not billed or taxed yet (billing destination undecided) and are not included.' });
}
module.exports = { report, addTo };
