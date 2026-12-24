/** Phase 11 files: employee documents, profile photos, warning / resignation / training attachments and task proof photos. Bytes live in storage (never MongoDB);
 *  every read goes through the authenticated GET /api/files/:id which calls canViewFile() below - knowing a URL grants nothing. */
const { Attachment, Employee, EmployeeTask, EmployeeWarning, ResignationRecord, TrainingRecord } = require('../../models');
const storage = require('../storage');
const { audit } = require('../audit');
const { bad, forbidden, notFound } = require('../../utils/ApiError');
const C = require('./core');

const TYPES = ['Employee', 'EmployeeWarning', 'ResignationRecord', 'TrainingRecord', 'EmployeeTask'];
const MAX_PER = { Employee: 40, EmployeeWarning: 10, ResignationRecord: 10, TrainingRecord: 40, EmployeeTask: 20 };
const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);

async function save(req, { entityType, entityId, employee, kind, caption, images = false }) {
  const mime = images ? storage.validateImage(req.body, String(req.headers['content-type'] || '').split(';')[0]) : storage.validateDocument(req.body, String(req.headers['content-type'] || '').split(';')[0]);
  if ((await Attachment.countDocuments({ entityType, entityId, archivedAt: null, ...(entityType === 'Employee' ? { kind: { $ne: 'photo' } } : {}) })) >= MAX_PER[entityType]) throw bad(`At most ${MAX_PER[entityType]} files per record`);
  const key = await storage.store(req.body, mime);
  return Attachment.create({ entityType, entityId, employee, kind, caption, mimeType: mime, size: req.body.length, storageKey: key, uploadedBy: req.user._id, originalName: clean(req.query.name, 120) });
}
const view = (a) => ({ _id: a._id, name: a.caption || a.originalName || 'Document', type: a.kind, originalName: a.originalName, mimeType: a.mimeType, size: a.size, uploadedAt: a.createdAt, uploadedBy: a.uploadedBy, archivedAt: a.archivedAt, archiveReason: a.archiveReason });

/* ---- 11.1 employee documents ---- */
async function uploadDocument(req, empId) {
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.document.manage' });
  const type = clean(req.query.type, 40); const name = clean(req.query.name || req.query.caption, 120);
  if (!type) throw bad('Document type is required (?type=)'); if (!name) throw bad('Document name is required (?name=)');
  const att = await save(req, { entityType: 'Employee', entityId: emp._id, employee: emp._id, kind: type, caption: name });
  emp.history.push(C.entry(req, 'document-uploaded', { note: `${type}: ${name}` })); await emp.save();
  await audit(req, { action: 'create', module: 'Staff', entity: 'EmployeeDocument', entityId: att._id, entityLabel: `${emp.employeeCode} ${type}: ${name}`, newValue: { type, name, size: att.size, mime: att.mimeType } });
  return view(att);
}
async function listDocuments(req, empId, { archived } = {}) {
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.document.view' });
  const f = { entityType: 'Employee', entityId: emp._id, kind: { $ne: 'photo' } }; f.archivedAt = archived && C.has(req, 'staff.document.manage') ? { $ne: null } : null;
  return (await Attachment.find(f).sort({ createdAt: -1 }).lean()).map(view);
}
async function archiveDocument(req, empId, docId, reason) {
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.document.manage' });
  if (!reason || String(reason).trim().length < 3) throw bad('A reason is required to archive a document');
  const a = await Attachment.findOneAndUpdate({ _id: C.needId(docId, 'Document'), entityType: 'Employee', entityId: emp._id, kind: { $ne: 'photo' }, archivedAt: null }, { $set: { archivedAt: new Date(), archivedBy: req.user._id, archiveReason: String(reason).trim() } }, { new: true });
  if (!a) throw notFound('Document not found or already archived');
  emp.history.push(C.entry(req, 'document-archived', { note: `${a.kind}: ${a.caption}` })); await emp.save();
  await audit(req, { action: 'delete', module: 'Staff', entity: 'EmployeeDocument', entityId: a._id, entityLabel: `${emp.employeeCode} ${a.kind}: ${a.caption}`, oldValue: { name: a.caption, type: a.kind }, newValue: { archived: true }, note: reason });
  return view(a);
}
async function setPhoto(req, empId) {
  const emp = await C.loadEmployee(req, empId, { perm: 'staff.employee.edit' });
  const att = await save(req, { entityType: 'Employee', entityId: emp._id, employee: emp._id, kind: 'photo', caption: 'Profile photo', images: true });
  const old = emp.photo; emp.photo = att._id; emp.history.push(C.entry(req, 'photo-changed')); await emp.save();
  if (old) { const o = await Attachment.findById(old); if (o) { await storage.remove(o.storageKey); await Attachment.deleteOne({ _id: o._id }); } }
  await audit(req, { action: 'update', module: 'Staff', entity: 'Employee', entityId: emp._id, entityLabel: `${emp.employeeCode} profile photo` });
  return { photo: att._id };
}
/* ---- attachments on warnings / resignations / training / tasks ---- */
async function attach(req, entityType, entityId, employee, { images = false } = {}) {
  const att = await save(req, { entityType, entityId, employee, kind: clean(req.query.type, 40) || (images ? 'photo' : 'document'), caption: clean(req.query.name || req.query.caption, 120), images });
  await audit(req, { action: 'create', module: 'Staff', entity: 'Attachment', entityId: att._id, entityLabel: `${entityType} file ${att.originalName || att.mimeType}`, newValue: { entityType, size: att.size, mime: att.mimeType } });
  return att;
}
const listFor = async (entityType, entityId) => (await Attachment.find({ entityType, entityId, archivedAt: null }).sort({ createdAt: 1 }).lean()).map(view);

/** The access decision for GET /api/files/:id on a Phase 11 attachment. */
async function canViewFile(req, a) {
  const emp = a.employee ? await Employee.findById(a.employee).select('department user') : null;
  const manager = (perm) => !!emp && C.has(req, perm) && C.inScope(req, emp);
  const own = async () => !!emp && C.has(req, 'staff.self.view') && (await C.isOwn(req, emp));
  switch (a.entityType) {
    case 'Employee':
      if (a.kind === 'photo') return manager('staff.employee.view') || (await own());
      if (a.archivedAt) return manager('staff.document.manage');
      return manager('staff.document.view');
    case 'EmployeeWarning': return manager('staff.warning.view') || (await own());
    case 'ResignationRecord': return manager('staff.resignation.view') || (await own());
    case 'TrainingRecord': return manager('staff.training.view') || (await own());
    case 'EmployeeTask': {
      const t = await EmployeeTask.findById(a.entityId).select('assigneeUser assignedBy department'); if (!t) return false;
      const me = String(req.user._id);
      if (String(t.assigneeUser) === me || String(t.assignedBy) === me) return true;
      return (C.has(req, 'staff.task.view') || C.has(req, 'staff.task.assign')) && (C.seesAllDepts(req) || t.department === req.user.department);
    }
    default: return false;
  }
}
module.exports = { TYPES, uploadDocument, listDocuments, archiveDocument, setPhoto, attach, listFor, canViewFile, view };
