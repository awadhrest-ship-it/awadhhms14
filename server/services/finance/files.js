/** Expense receipts (PDF / JPEG / PNG / WebP / GIF). Append-only evidence; served only through the authenticated /api/files/:id. */
const { Attachment, Expense } = require('../../models');
const storage = require('../storage'); const { audit } = require('../audit');
const { bad, forbidden, notFound } = require('../../utils/ApiError');
const MAX = 10;
const types = ['Expense'];
async function canView(req, a) { if (req.permissions.has('finance.expense.view')) return true; const e = await Expense.findById(a.entityId).select('requestedBy'); return !!e && String(e.requestedBy) === String(req.user._id); }
async function upload(req, id) {
  const e = await Expense.findById(id).select('expenseNumber requestedBy status'); if (!e) throw notFound('Expense not found');
  const mine = String(e.requestedBy) === String(req.user._id);
  if (!(req.permissions.has('finance.expense.create') && (mine || req.permissions.has('finance.expense.view')))) throw forbidden('You cannot attach documents to this expense');
  if (['Rejected', 'Cancelled'].includes(e.status)) throw bad('Documents cannot be added to a rejected or cancelled expense');
  const mime = storage.validateDocument(req.body, String(req.headers['content-type'] || '').split(';')[0]);
  if ((await Attachment.countDocuments({ entityType: 'Expense', entityId: e._id })) >= MAX) throw bad(`At most ${MAX} documents per expense`);
  const key = await storage.store(req.body, mime);
  const att = await Attachment.create({ entityType: 'Expense', entityId: e._id, kind: 'receipt', caption: String(req.query.caption || '').slice(0, 120), mimeType: mime, size: req.body.length, storageKey: key, originalName: String(req.query.name || '').slice(0, 120) || undefined, uploadedBy: req.user._id });
  await audit(req, { action: 'create', module: 'Finance', entity: 'Attachment', entityId: att._id, entityLabel: `${e.expenseNumber} receipt ${att.originalName || mime}`, newValue: { size: att.size, mime } });
  return att;
}
async function list(req, id) { const e = await Expense.findById(id).select('requestedBy'); if (!e) throw notFound('Expense not found'); if (!(await canView(req, { entityId: id }))) throw forbidden('You cannot view these documents'); return Attachment.find({ entityType: 'Expense', entityId: id, archivedAt: { $exists: false } }).sort({ createdAt: 1 }).lean(); }
module.exports = { upload, list, canView, types };
