const router = require('express').Router();
const { can } = require('../middleware/auth');
const { Attachment, HousekeepingReport } = require('../models');
const storage = require('../services/storage');
const { ApiError } = require('../utils/ApiError');
const { audit } = require('../services/audit');

// Photos and documents for Phase 14 records. Each record type checks its own module's permission.
const TARGETS = {
  incident: { type: 'SecurityIncident', model: () => require('../models/security').Incident, add: 'security.record', view: 'security.view' },
  laundry: { type: 'LaundryOrder', model: () => require('../models/laundry').LaundryOrder, add: 'laundry.manage', view: 'laundry.view' },
  banquet: { type: 'BanquetBooking', model: () => require('../models/banquet').BanquetBooking, add: 'banquet.manage', view: 'banquet.view' },
  event: { type: 'HotelEvent', model: () => require('../models/HotelEvent'), add: 'event.manage', view: 'event.view' },
  visitor: { type: 'Visitor', model: () => require('../models/Visitor'), add: 'visitor.manage', view: 'visitor.view' },
  trip: { type: 'Trip', model: () => require('../models/transport').Trip, add: 'transport.manage', view: 'transport.view' },
  lostfound: { type: 'HousekeepingReport', model: () => HousekeepingReport, add: 'lostfound.report', view: 'lostfound.manage', kind: 'found', filter: { kind: 'Lost & Found' } },
};
const target = (name) => { const t = TARGETS[name]; if (!t) throw new ApiError(404, 'Unknown record type'); return t; };
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

router.get('/file/:attId', wrap(async (req, res) => {
  const a = await Attachment.findById(req.params.attId);
  const t = a && Object.values(TARGETS).find((x) => x.type === a.entityType);
  if (!t || !(can(req, t.view) || can(req, t.add))) throw new ApiError(404, 'File not found');
  let buf; try { buf = await storage.read(a.storageKey); } catch { throw new ApiError(404, 'File not found'); }
  res.set({ 'Content-Type': a.mimeType, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' }).send(buf);
}));
router.get('/:target/:id', wrap(async (req, res) => {
  const t = target(req.params.target);
  if (!can(req, t.view) && !can(req, t.add)) throw new ApiError(403, 'You cannot view these files');
  const list = await Attachment.find({ entityType: t.type, entityId: req.params.id }).sort({ createdAt: 1 }).select('caption originalName mimeType size createdAt');
  res.json({ success: true, data: list });
}));
router.post('/:target/:id', wrap(async (req, res) => {
  const t = target(req.params.target);
  if (!can(req, t.add)) throw new ApiError(403, 'You cannot add files here');
  const record = await t.model().findOne({ _id: req.params.id, ...(t.filter || {}) });
  if (!record) throw new ApiError(404, 'Record not found');
  if (await Attachment.countDocuments({ entityType: t.type, entityId: record._id }) >= 8) throw new ApiError(400, 'A record can hold up to 8 files');
  const mime = storage.validateDocument(req.body, req.headers['content-type']);
  const att = await Attachment.create({ entityType: t.type, entityId: record._id, kind: t.kind || 'photo', caption: String(req.query.caption || '').slice(0, 200), originalName: String(req.query.name || '').slice(0, 120), mimeType: mime, size: req.body.length, storageKey: await storage.store(req.body, mime), uploadedBy: req.user._id });
  await audit(req, { action: 'upload', module: 'Phase 14', entity: t.type, entityId: record._id, entityLabel: att.originalName || att.mimeType, newValue: { size: att.size } });
  res.status(201).json({ success: true, data: att });
}));
module.exports = router;
