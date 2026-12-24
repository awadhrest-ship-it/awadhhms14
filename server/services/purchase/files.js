/** Purchase documents (quotation PDFs, delivery-note photos, invoice scans, payment proofs). Append-only evidence: there is no delete. */
const { Attachment, PurchaseRequest, Vendor, VendorQuotation, PurchaseOrder, GoodsReceipt, PurchaseReturn, VendorInvoice, VendorPayment } = require('../../models');
const storage = require('../storage');
const { audit } = require('../audit');
const { bad, forbidden, notFound } = require('../../utils/ApiError');
const C = require('./core');

const MAX_PER_ENTITY = 20;
// entityType -> [model, permission that may attach, label field]
const ENTITIES = {
  PurchaseRequest: [PurchaseRequest, 'purchase.request.create', 'requestNumber'], Vendor: [Vendor, 'purchase.vendor.manage', 'code'], VendorQuotation: [VendorQuotation, 'purchase.quote.manage', 'quotationNumber'],
  PurchaseOrder: [PurchaseOrder, 'purchase.order.manage', 'poNumber'], GoodsReceipt: [GoodsReceipt, 'purchase.receive', 'grnNumber'], PurchaseReturn: [PurchaseReturn, 'purchase.return', 'returnNumber'],
  VendorInvoice: [VendorInvoice, 'purchase.invoice.manage', 'invoiceNumber'], VendorPayment: [VendorPayment, 'purchase.payment.record', 'paymentNumber'],
};
const types = Object.keys(ENTITIES);

async function canViewEntity(req, type, id) {
  if (type === 'PurchaseRequest') { const pr = await PurchaseRequest.findById(id).select('department'); return !!pr && (C.canAll(req) || pr.department === req.user.department); }
  return C.canAll(req);
}
async function upload(req, type, id) {
  const ent = ENTITIES[type]; if (!ent) throw bad('Unknown document target');
  if (!req.permissions.has(ent[1])) throw forbidden('You cannot attach documents here');
  const doc = await ent[0].findById(id).select(`${ent[2]}${type === 'PurchaseRequest' ? ' department' : ''}`); if (!doc) throw notFound('Record not found');
  if (type === 'PurchaseRequest' && !C.canAll(req) && doc.department !== req.user.department) throw forbidden('This purchase request belongs to another department');
  const mime = storage.validateDocument(req.body, String(req.headers['content-type'] || '').split(';')[0]);
  if ((await Attachment.countDocuments({ entityType: type, entityId: doc._id })) >= MAX_PER_ENTITY) throw bad(`At most ${MAX_PER_ENTITY} documents per record`);
  const key = await storage.store(req.body, mime);
  const att = await Attachment.create({ entityType: type, entityId: doc._id, kind: 'document', caption: String(req.query.caption || '').slice(0, 120), mimeType: mime, size: req.body.length, storageKey: key, uploadedBy: req.user._id, originalName: String(req.query.name || '').slice(0, 80) });
  await audit(req, { action: 'create', module: 'Purchase', entity: 'Attachment', entityId: att._id, entityLabel: `${doc[ent[2]]} document ${att.originalName || mime}`, newValue: { type, size: att.size, mime } });
  return att;
}
async function list(req, type, id) {
  if (!ENTITIES[type]) throw bad('Unknown document target'); if (!(await canViewEntity(req, type, id))) throw forbidden('You cannot view these documents');
  return Attachment.find({ entityType: type, entityId: id }).sort({ createdAt: 1 }).lean();
}

module.exports = { upload, list, canViewEntity, types };
