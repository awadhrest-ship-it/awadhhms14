/**
 * Module 12.5 (a) - bank reconciliation. A configurable foundation: the PDF gives no bank accounts, statement format, import method or matching rules.
 *  - Accounts are records the hotel creates (only the LAST 4 digits are stored). No bank API, no credentials.
 *  - Statement import: CSV pasted / uploaded as text with a header row. Required columns: date, debit, credit. Optional: description, reference, balance.
 *    Dates: YYYY-MM-DD or DD/MM/YYYY or DD-MM-YYYY. Amounts: plain numbers (commas allowed), max 2 decimals, a row has exactly one of debit / credit.
 *    The WHOLE file is validated first; one bad row rejects the import (nothing partial). The same file cannot be imported twice (content hash) and the same row can never
 *    be stored twice (lineKey), so overlapping statements are safe.
 *  - Matching is a deliberate human action: a statement row is matched to one or more internal transactions (FinanceTxn, bank-class methods) whose amounts add up EXACTLY.
 *    Suggestions are shown, never applied automatically. A partial unique index on BankMatchItem makes reconciling one transaction twice impossible, even concurrently.
 *  - Rows that are not revenue / expense (internal transfers, bank charges) are explicitly EXCLUDED with a reason - they never enter revenue or expenses.
 *  - A completed reconciliation stores a snapshot (and locks its matches); exceptions stay visible.
 */
const crypto = require('crypto');
const { z } = require('zod');
const { BankAccount, BankStatementImport, BankStatementLine, BankMatch, BankMatchItem, BankReconciliation, FinanceTxn } = require('../../models');
const { audit } = require('../audit');
const { parse, escapeRegex } = require('../../utils/wrap');
const { bad, conflict, notFound } = require('../../utils/ApiError');
const { toMinor, rupees, isDup, financeSettings, period, ymd, sum, PC } = require('./core');
const proj = require('./projection');

const inr = (m) => `₹${rupees(m).toLocaleString('en-IN')}`; const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hist = (req, action, note) => ({ at: new Date(), by: req?.user?._id, byName: req?.user?.name, action, note });

/* ------------------------------------------------------------------ accounts */
const accIn = z.object({ name: z.string().trim().min(2).max(80), bankName: z.string().trim().max(80).optional().or(z.literal('')), accountLast4: z.string().trim().regex(/^\d{0,4}$/, 'Enter at most the last 4 digits').optional().or(z.literal('')),
  openingBalance: z.union([z.string(), z.number()]).optional().or(z.literal('')), openingDate: z.string().optional().or(z.literal('')), linkedMethods: z.array(z.string().trim().max(40)).max(10).optional(), active: z.boolean().optional(), notes: z.string().trim().max(300).optional().or(z.literal('')) });
async function saveAccount(req, id, input) {
  const d = parse(id ? accIn.partial() : accIn, input); const doc = { ...d }; delete doc.openingBalance;
  if (d.openingBalance !== undefined && d.openingBalance !== '') { const n = Number(d.openingBalance); if (!Number.isFinite(n) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw bad('Opening balance must be a number with at most 2 decimals'); doc.openingBalanceMinor = Math.round(n * 100); }
  if (d.openingDate) ymd(d.openingDate, 'Opening date');
  try {
    if (!id) { const a = await BankAccount.create({ ...doc, history: [hist(req, 'created')] }); await audit(req, { action: 'create', module: 'Finance', entity: 'BankAccount', entityId: a._id, entityLabel: a.name, newValue: a }); return a; }
    const a = await BankAccount.findById(id); if (!a) throw notFound('Bank account not found'); const old = a.toObject(); a.set(doc); a.history.push(hist(req, 'updated')); await a.save(); await audit(req, { action: 'update', module: 'Finance', entity: 'BankAccount', entityId: a._id, entityLabel: a.name, oldValue: old, newValue: a }); return a;
  } catch (e) { if (isDup(e)) throw conflict('A bank account with this name already exists'); throw e; }
}
const listAccounts = async () => PC.expand(await BankAccount.find().sort({ name: 1 }).lean());

/* ------------------------------------------------------------------ statement import */
function parseCsvText(text) {
  const rows = []; let row = [], cell = '', q = false; const s = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) { const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; } else cell += c; }
  row.push(cell); if (row.some((x) => x.trim() !== '')) rows.push(row); return rows;
}
const parseDate = (v) => { const t = String(v || '').trim(); let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t); if (!m) { const x = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(t); if (x) m = [null, x[3], x[2], x[1]]; } if (!m) return null; const iso = `${m[1]}-${m[2]}-${m[3]}`; const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso; };
const parseAmt = (v) => { const t = String(v ?? '').replace(/[,\s₹]/g, ''); if (t === '' ) return 0; if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return NaN; const n = Math.round(Number(t) * 100); return n; };
async function importStatement(req, accountId, input) {
  const a = await BankAccount.findById(accountId); if (!a || !a.active) throw bad('Choose an active bank account');
  const d = parse(z.object({ csv: z.string().min(10, 'The statement is empty').max(900000), fileName: z.string().trim().max(120).optional() }), input);
  const contentHash = sha(d.csv.replace(/\r\n/g, '\n').trim()); if (await BankStatementImport.exists({ account: a._id, contentHash })) throw conflict('This exact statement was already imported for this account');
  const table = parseCsvText(d.csv); const head = table.shift().map((h) => h.trim().toLowerCase()); const col = (n) => head.indexOf(n);
  for (const need of ['date', 'debit', 'credit']) if (col(need) < 0) throw bad(`Missing column "${need}". Required header: date, debit, credit (optional: description, reference, balance)`);
  if (!table.length) throw bad('The statement has no rows'); if (table.length > 5000) throw bad('At most 5000 rows per import');
  const errors = []; const parsed = [];
  table.forEach((r, i) => { const n = i + 2; const date = parseDate(r[col('date')]); const dr = parseAmt(r[col('debit')]); const cr = parseAmt(r[col('credit')]); const bal = col('balance') >= 0 && String(r[col('balance')] ?? '').trim() !== '' ? parseAmt(r[col('balance')]) : undefined;
    if (!date) errors.push(`Row ${n}: invalid date`); else if (Number.isNaN(dr) || Number.isNaN(cr) || dr < 0 || cr < 0) errors.push(`Row ${n}: invalid amount`); else if ((dr > 0) === (cr > 0)) errors.push(`Row ${n}: exactly one of debit / credit must be greater than zero`); else if (Number.isNaN(bal)) errors.push(`Row ${n}: invalid balance`);
    else parsed.push({ date, debitMinor: dr, creditMinor: cr, balanceMinor: bal, description: String(r[col('description')] ?? '').trim().slice(0, 200), reference: String(r[col('reference')] ?? '').trim().slice(0, 80) }); });
  if (errors.length) throw bad(`The statement was not imported: ${errors.length} problem(s). ${errors.slice(0, 8).join('; ')}`, errors.slice(0, 50).map((m) => ({ field: 'csv', message: m })));
  const seen = {}; const lines = parsed.map((p) => { const base = [a._id, p.date, p.creditMinor - p.debitMinor, p.description.toLowerCase(), p.reference.toLowerCase()].join('|'); seen[base] = (seen[base] || 0) + 1; return { ...p, lineKey: sha(`${base}|${seen[base]}`) }; });
  const imp = await BankStatementImport.create({ account: a._id, fileName: d.fileName, contentHash, rowsTotal: lines.length, rowsAdded: 0, rowsDuplicate: 0, rowsRejected: 0, periodFrom: new Date(`${lines.reduce((m, l) => (l.date < m ? l.date : m), lines[0].date)}T00:00:00Z`), periodTo: new Date(`${lines.reduce((m, l) => (l.date > m ? l.date : m), lines[0].date)}T00:00:00Z`), importedBy: req.user._id, importedByName: req.user.name });
  let added = 0;
  try { const r = await BankStatementLine.insertMany(lines.map((l) => ({ account: a._id, import: imp._id, lineKey: l.lineKey, date: new Date(`${l.date}T00:00:00Z`), description: l.description, reference: l.reference, debitMinor: l.debitMinor, creditMinor: l.creditMinor, balanceMinor: l.balanceMinor })), { ordered: false }); added = r.length; }
  catch (e) { if (e.insertedDocs) added = e.insertedDocs.length; else if (!isDup(e)) { await BankStatementImport.deleteOne({ _id: imp._id }); throw e; } }
  await BankStatementImport.updateOne({ _id: imp._id }, { $set: { rowsAdded: added, rowsDuplicate: lines.length - added } });
  await audit(req, { action: 'create', module: 'Finance', entity: 'BankStatementImport', entityId: imp._id, entityLabel: `${a.name}: ${added} rows added, ${lines.length - added} already present`, newValue: { fileName: d.fileName, rows: lines.length } });
  return { import: imp.toObject(), added, duplicates: lines.length - added };
}

/* ------------------------------------------------------------------ views */
async function listLines(req, q = {}) {
  const f = {}; if (q.account) f.account = q.account; if (q.status) f.status = q.status;
  if (q.from || q.to) { const p = period(q); f.date = { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) }; }
  if (q.search) { const re = new RegExp(escapeRegex(String(q.search).slice(0, 60)), 'i'); f.$or = [{ description: re }, { reference: re }]; }
  const page = Math.max(1, parseInt(q.page, 10) || 1); const limit = Math.min(200, parseInt(q.limit, 10) || 100);
  const [rows, total] = await Promise.all([BankStatementLine.find(f).sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).populate({ path: 'match', select: 'items totalMinor status matchedByName' }).lean(), BankStatementLine.countDocuments(f)]);
  return PC.expand({ rows, total, page, limit });
}
async function bankTxnFilter(account, st) {
  const classes = Object.entries(st.methodClasses).filter(([, v]) => v === 'bank').map(([k]) => k); const methods = account?.linkedMethods?.length ? account.linkedMethods : classes;
  return { methodClass: 'bank', method: { $in: methods.length ? methods : ['__none__'] } };
}
async function unmatchedSystem(req, q = {}) {
  await proj.ensureFresh(); const st = await financeSettings(); const acc = q.account ? await BankAccount.findById(q.account) : null; const p = period(q);
  const f = { ...(await bankTxnFilter(acc, st)), businessDate: { $gte: p.from, $lte: p.to } }; const rows = await FinanceTxn.find(f).sort({ occurredAt: -1 }).limit(1000).lean();
  const used = new Set((await BankMatchItem.find({ active: true, sourceRef: { $in: rows.map((r) => r.sourceRef) } }).select('sourceRef').lean()).map((x) => x.sourceRef)); const open = rows.filter((r) => !used.has(r.sourceRef));
  return PC.expand({ rows: open, totalInMinor: sum(open.filter((r) => r.direction === 'in'), 'amountMinor'), totalOutMinor: sum(open.filter((r) => r.direction === 'out'), 'amountMinor'), period: { from: p.from, to: p.to },
    note: 'Only bank-class payments (Finance settings) appear here; cash is reconciled through cashier closing. Transfers between hotel accounts are not revenue or expense and are excluded from statement matching explicitly.' });
}
async function suggestions(req, lineId) {
  await proj.ensureFresh(); const line = await BankStatementLine.findById(lineId).lean(); if (!line) throw notFound('Statement row not found'); const st = await financeSettings(); const acc = await BankAccount.findById(line.account);
  const amt = line.creditMinor || line.debitMinor; const dir = line.creditMinor ? 'in' : 'out'; const w = st.bank.matchWindowDays * 864e5; const day = line.date.getTime();
  const rows = await FinanceTxn.find({ ...(await bankTxnFilter(acc, st)), direction: dir, amountMinor: amt, occurredAt: { $gte: new Date(day - w - 864e5), $lte: new Date(day + w + 2 * 864e5) } }).sort({ occurredAt: 1 }).limit(30).lean();
  const used = new Set((await BankMatchItem.find({ active: true, sourceRef: { $in: rows.map((r) => r.sourceRef) } }).select('sourceRef').lean()).map((x) => x.sourceRef));
  return PC.expand({ line, suggestions: rows.filter((r) => !used.has(r.sourceRef)), note: 'Suggestions share the amount and direction and fall inside the configured day window. A matching amount alone does not reconcile anything - a person must confirm.' });
}

/* ------------------------------------------------------------------ matching */
async function match(req, lineId, input, key) {
  const d = parse(z.object({ sourceRefs: z.array(z.string().min(4).max(60)).min(1).max(30), note: z.string().trim().max(300).optional() }), input); const k = key ? `${req.user._id}:${key}` : undefined;
  if (k) { const ex = await BankMatch.findOne({ idempotencyKey: k }); if (ex) return { match: ex, replayed: true }; }
  await proj.sync({ force: true }); const refs = [...new Set(d.sourceRefs)]; if (refs.length !== d.sourceRefs.length) throw bad('A transaction can only be listed once');
  const line = await BankStatementLine.findById(lineId); if (!line) throw notFound('Statement row not found'); if (line.status !== 'Unmatched') throw conflict(`This statement row is already ${line.status.toLowerCase()}`);
  const st = await financeSettings(); const acc = await BankAccount.findById(line.account); const txns = await FinanceTxn.find({ sourceRef: { $in: refs }, ...(await bankTxnFilter(acc, st)) }).lean();
  if (txns.length !== refs.length) throw bad('Every selected transaction must be a bank-class payment recorded in the system');
  const dir = line.creditMinor ? 'in' : 'out'; if (txns.some((t) => t.direction !== dir)) throw bad(`A statement ${dir === 'in' ? 'credit' : 'debit'} can only be matched to money ${dir === 'in' ? 'received' : 'paid out'}`);
  const lineAmt = line.creditMinor || line.debitMinor; const total = sum(txns, 'amountMinor'); if (total !== lineAmt) throw bad(`The selected transactions add up to ${inr(total)} but the statement row is ${inr(lineAmt)}. Amounts must match exactly.`);
  const claim = await BankStatementLine.findOneAndUpdate({ _id: lineId, status: 'Unmatched' }, { $set: { status: 'Matched' } }, { new: true }); if (!claim) throw conflict('This statement row was just matched by someone else');
  const m = await BankMatch.create({ line: line._id, account: line.account, items: txns.map((t) => ({ sourceRef: t.sourceRef, amountMinor: t.amountMinor, label: t.label })), totalMinor: total, matchedBy: req.user._id, matchedByName: req.user.name, note: d.note, idempotencyKey: k });
  try { for (const t of txns) await BankMatchItem.create({ sourceRef: t.sourceRef, match: m._id, line: line._id, account: line.account, amountMinor: t.amountMinor }); }
  catch (e) { await BankMatchItem.deleteMany({ match: m._id }); await BankMatch.deleteOne({ _id: m._id }); await BankStatementLine.updateOne({ _id: lineId }, { $set: { status: 'Unmatched' } }); if (isDup(e)) throw conflict('One of these transactions has already been reconciled against another statement row'); throw e; }
  await BankStatementLine.updateOne({ _id: lineId }, { $set: { match: m._id } });
  await audit(req, { action: 'create', module: 'Finance', entity: 'BankMatch', entityId: m._id, entityLabel: `Statement row ${inr(lineAmt)} matched to ${refs.join(', ')}`, newValue: m, note: d.note }); return { match: m, replayed: false };
}
async function unmatch(req, matchId, reason) {
  if (!reason || String(reason).trim().length < 5) throw bad('Give a reason'); const m = await BankMatch.findById(matchId); if (!m) throw notFound('Match not found'); const line = await BankStatementLine.findById(m.line);
  if (line?.reconciliation) throw conflict('This match belongs to a completed reconciliation and is locked');
  const won = await BankMatch.findOneAndUpdate({ _id: matchId, status: 'Active' }, { $set: { status: 'Undone', undoneBy: req.user._id, undoneAt: new Date(), undoReason: String(reason).trim() } }, { new: true }); if (!won) throw conflict('This match was already undone');
  await BankMatchItem.updateMany({ match: matchId, active: true }, { $set: { active: false } }); await BankStatementLine.updateOne({ _id: m.line, match: m._id }, { $set: { status: 'Unmatched' }, $unset: { match: 1 } });
  await audit(req, { action: 'update', module: 'Finance', entity: 'BankMatch', entityId: m._id, entityLabel: 'Match undone', note: reason }); return won;
}
async function exclude(req, lineId, input) {
  const d = parse(z.object({ kind: z.enum(['internal-transfer', 'bank-charge', 'other']), note: z.string().trim().min(3, 'Give a note').max(300) }), input);
  const l = await BankStatementLine.findOneAndUpdate({ _id: lineId, status: 'Unmatched' }, { $set: { status: 'Excluded', excludeKind: d.kind, excludeNote: d.note, excludedBy: req.user._id, excludedAt: new Date() } }, { new: true }); if (!l) throw conflict('Only an unmatched row can be excluded');
  await audit(req, { action: 'update', module: 'Finance', entity: 'BankStatementLine', entityId: l._id, entityLabel: `Excluded (${d.kind})`, note: d.note }); return l;
}
async function restore(req, lineId) {
  const l = await BankStatementLine.findOneAndUpdate({ _id: lineId, status: 'Excluded', reconciliation: { $exists: false } }, { $set: { status: 'Unmatched' }, $unset: { excludeKind: 1, excludeNote: 1 } }, { new: true }); if (!l) throw conflict('Only an excluded row outside a completed reconciliation can be restored');
  await audit(req, { action: 'update', module: 'Finance', entity: 'BankStatementLine', entityId: l._id, entityLabel: 'Exclusion removed' }); return l;
}

/* ------------------------------------------------------------------ reconciliation sign-off */
async function reconcile(req, accountId, input, key) {
  const a = await BankAccount.findById(accountId); if (!a) throw notFound('Bank account not found'); const k = key ? `${req.user._id}:${key}` : undefined;
  if (k) { const ex = await BankReconciliation.findOne({ idempotencyKey: k }); if (ex) return { reconciliation: ex, replayed: true }; }
  const d = parse(z.object({ from: z.string(), to: z.string(), statementOpening: z.union([z.string(), z.number()]).optional().or(z.literal('')), statementClosing: z.union([z.string(), z.number()]), note: z.string().trim().max(300).optional() }), input);
  const p = period({ from: d.from, to: d.to }); const num = (v, l) => { const n = Number(v); if (!Number.isFinite(n) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw bad(`${l} must be a number with at most 2 decimals`); return Math.round(n * 100); };
  const closing = num(d.statementClosing, 'Statement closing balance'); const opening = d.statementOpening !== '' && d.statementOpening != null ? num(d.statementOpening, 'Statement opening balance') : a.openingBalanceMinor;
  if (opening == null) throw bad('Enter the statement opening balance (this account has no configured opening balance)');
  const range = { $gte: new Date(`${p.from}T00:00:00Z`), $lte: new Date(`${p.to}T00:00:00Z`) }; const lines = await BankStatementLine.find({ account: a._id, date: range }).lean();
  const net = lines.reduce((s, l) => s + l.creditMinor - l.debitMinor, 0); const computed = opening + net; const diff = closing - computed;
  await proj.sync({ force: true }); const sys = await unmatchedSystem(req, { account: String(a._id), from: p.from, to: p.to });
  const by = (st) => lines.filter((l) => l.status === st); const unmatched = by('Unmatched');
  const snapshot = { openingMinor: opening, netMovementMinor: net, lines: lines.length, matched: by('Matched').length, excluded: by('Excluded').length, unmatchedLines: unmatched.length, unmatchedLinesMinor: unmatched.reduce((s, l) => s + l.creditMinor - l.debitMinor, 0), unmatchedSystem: sys.rows.length, unmatchedSystemInMinor: sys.totalInMinor, unmatchedSystemOutMinor: sys.totalOutMinor };
  let rec; try { rec = await BankReconciliation.create({ account: a._id, periodFrom: range.$gte, periodTo: range.$lte, statementClosingMinor: closing, computedClosingMinor: computed, differenceMinor: diff, withExceptions: diff !== 0 || unmatched.length > 0 || sys.rows.length > 0, snapshot, completedBy: req.user._id, completedByName: req.user.name, note: d.note, idempotencyKey: k }); }
  catch (e) { if (isDup(e) && k) { const ex = await BankReconciliation.findOne({ idempotencyKey: k }); if (ex) return { reconciliation: ex, replayed: true }; } throw e; }
  await BankStatementLine.updateMany({ _id: { $in: lines.filter((l) => l.status !== 'Unmatched' && !l.reconciliation).map((l) => l._id) } }, { $set: { reconciliation: rec._id } });
  await audit(req, { action: 'create', module: 'Finance', entity: 'BankReconciliation', entityId: rec._id, entityLabel: `${a.name} ${p.from}..${p.to} difference ${inr(diff)}`, newValue: rec }); return { reconciliation: rec, replayed: false };
}
async function report(req, q = {}) {
  const accounts = await BankAccount.find(q.account ? { _id: q.account } : {}).lean(); const out = [];
  for (const a of accounts) { const lines = await BankStatementLine.aggregate([{ $match: { account: a._id } }, { $group: { _id: '$status', n: { $sum: 1 }, cr: { $sum: '$creditMinor' }, dr: { $sum: '$debitMinor' } } }]); const recs = await BankReconciliation.find({ account: a._id }).sort({ createdAt: -1 }).limit(20).lean();
    out.push({ account: a, lines: lines.map((l) => ({ status: l._id, count: l.n, creditsMinor: l.cr, debitsMinor: l.dr })), reconciliations: recs }); }
  return PC.expand({ accounts: out });
}
module.exports = { saveAccount, listAccounts, importStatement, listLines, unmatchedSystem, suggestions, match, unmatch, exclude, restore, reconcile, report, parseCsvText };
