/** Module 10.2: spare parts (exactly one Phase 4 'Consumption' movement of Maintenance stock per use) and repair cost (integer paise, history kept). */
const { MaintenancePartUse, MaintenanceIssue, InventoryItem, InventoryCategory } = require('../../models');
const stock = require('../inventory/stock');
const { stockRows } = require('../inventory/reports');
const { propertySettings } = require('../settings');
const { audit } = require('../audit');
const C = require('./core');
const { bad, conflict, forbidden } = require('../../utils/ApiError');

const DEPT = 'Maintenance', CATEGORY_KEY = 'maintenance_parts';

async function category() {
  const cat = await InventoryCategory.findOne({ key: CATEGORY_KEY, active: true });
  if (!cat) throw bad('No "Maintenance parts" inventory category is set up. Ask stores to create one (key "maintenance_parts").');
  return cat;
}
/** Maintenance-parts items with what is on the Maintenance shelf right now (so a shortage is visible BEFORE it is used). */
async function pickList(req) {
  const cat = await category();
  const items = await InventoryItem.find({ category: cat._id, active: true }).sort({ name: 1 }).lean();
  const rows = await stockRows(req, { department: DEPT, category: cat._id }).catch(() => []);
  const on = new Map((rows.rows || rows).map((r) => [String(r.item._id), r.qty]));
  return items.map((i) => ({ _id: i._id, sku: i.sku, name: i.name, baseUnit: i.baseUnit, usageUnit: i.usageUnit || i.baseUnit, onHand: on.get(String(i._id)) || 0 }));
}
async function workableIssue(req, id) {
  const issue = await C.loadVisible(req, id); C.assertAssignee(req, issue);
  if (issue.status !== 'In Progress') throw conflict('Spare parts can be recorded while the repair is in progress');
  return issue;
}
/** Never writes a quantity itself: it asks the stock engine for one Consumption of Maintenance stock. A retry with the same clientKey is a no-op. */
async function usePart(req, id, body) {
  if (!body.clientKey || String(body.clientKey).length < 8) throw bad('clientKey is required so a retry can never use stock twice');
  const qty = Number(body.quantity); if (!(qty > 0)) throw bad('Quantity must be greater than zero');
  const clientKey = `${req.user._id}:${body.clientKey}`;
  let use = await MaintenancePartUse.findOne({ clientKey });
  if (use && use.status === 'Posted') return { use, replayed: true };
  const issue = await workableIssue(req, id);
  if (use && String(use.issue) !== String(issue._id)) throw conflict('That key was already used for another issue');
  const cat = await category();
  const item = await InventoryItem.findById(body.item);
  if (!item || !item.active) throw bad('Item not found');
  if (String(item.category) !== String(cat._id)) throw bad(`${item.name} is not a maintenance part`);       // other departments' items are never reachable from here
  const unit = (body.unit || item.usageUnit || item.baseUnit).toLowerCase();
  if (!use) {
    try { use = await MaintenancePartUse.create({ clientKey, issue: issue._id, issueReference: issue.reference, item: item._id, sku: item.sku, itemName: item.name, quantity: qty, unit, department: DEPT, notes: body.notes?.slice(0, 200), usedBy: req.user._id, usedByName: req.user.name }); }
    catch (e) { if (e.code === 11000) use = await MaintenancePartUse.findOne({ clientKey }); else throw e; }
  }
  try {
    const { movement } = await stock.postMovement(req, { type: 'Consumption', rawKey: true, idempotencyKey: `maint:${clientKey}`, trusted: true, source: 'maintenance',
      reason: 'Maintenance spare parts', notes: body.notes, reference: { model: 'MaintenanceIssue', id: issue._id, label: issue.reference },
      lines: [{ item: item._id, quantity: qty, unit, fromDepartment: DEPT }] });          // fromDepartment is fixed: Maintenance stock only
    use.movement = movement._id; use.movementNumber = movement.movementNumber; use.status = movement.status === 'Posted' ? 'Posted' : 'Pending';
    if (movement.lines?.[0]) { use.baseQty = movement.lines[0].baseQty; use.baseUnit = movement.lines[0].baseUnit; }
    await use.save();
  } catch (e) {                                                                            // e.g. insufficient stock: nothing was consumed, the row says so and a retry (after restocking) can succeed
    use.status = 'Failed'; use.notes = [use.notes, e.message].filter(Boolean).join(' | ').slice(0, 300); await use.save().catch(() => {});
    throw e;
  }
  await MaintenanceIssue.updateOne({ _id: issue._id }, { $push: { history: C.entry(req, 'part-used', { note: `${qty} ${unit} ${item.name} (${use.movementNumber || 'movement'})` }) } });
  await audit(req, { action: 'create', module: 'Maintenance', entity: 'MaintenancePartUse', entityId: use._id, entityLabel: `${issue.reference}: ${qty} ${unit} ${item.name}`, newValue: { movement: use.movementNumber, status: use.status } });
  return { use, replayed: false };
}
const listParts = async (req, id) => { const issue = await C.loadVisible(req, id); return MaintenancePartUse.find({ issue: issue._id }).sort({ at: 1 }).lean(); };

/** One current cost; every earlier value is kept in costHistory and the audit log. The technician records it while working; the verifying manager may correct it before verifying. */
async function setCost(req, id, body) {
  const issue = await C.loadVisible(req, id);
  const mine = C.isAssignee(req, issue) && C.has(req, 'maintenance.repair.update') && issue.status === 'In Progress';
  const verifier = C.has(req, 'maintenance.repair.verify') && issue.status === 'Awaiting Verification';
  if (!mine && !verifier) throw forbidden('Repair cost can be recorded by the assigned technician while working, or corrected by a verifying manager before verification');
  const amountMinor = C.toMinor(body.amount, 'Repair cost');
  const currency = (await propertySettings()).currency || 'INR';
  const now = new Date(); const desc = body.description?.trim().slice(0, 300) || undefined;
  const prev = issue.cost?.amountMinor != null ? issue.cost.toObject() : null;
  const upd = await MaintenanceIssue.findOneAndUpdate({ _id: issue._id, status: issue.status }, { $set: { cost: { amountMinor, currency, description: desc, recordedBy: req.user._id, recordedByName: req.user.name, recordedAt: now } },
    $push: { ...(prev ? { costHistory: { ...prev, by: prev.recordedBy, byName: prev.recordedByName, at: prev.recordedAt } } : {}), history: C.entry(req, 'cost', { note: `${currency} ${(amountMinor / 100).toFixed(2)}${desc ? ` — ${desc}` : ''}` }) } }, { new: true });
  if (!upd) throw C.lostRace();
  await audit(req, { action: prev ? 'update' : 'create', module: 'Maintenance', entity: 'MaintenanceIssue', entityId: issue._id, entityLabel: `${issue.reference} repair cost`, oldValue: prev ? { amountMinor: prev.amountMinor, description: prev.description } : undefined, newValue: { amountMinor, currency, description: desc } });
  return upd;
}
module.exports = { pickList, usePart, listParts, setCost, DEPT };
