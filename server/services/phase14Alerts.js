const { notify } = require('./notify');
const { LaundryOrder } = require('../models/laundry');
const Visitor = require('../models/Visitor');
const { PatrolRoute } = require('../models/security');
const { BanquetEnquiry } = require('../models/banquet');
const HotelEvent = require('../models/HotelEvent');
const { Trip } = require('../models/transport');
const SalesAccount = require('../models/SalesAccount');
const { HousekeepingReport, Property } = require('../models');

// Safe to run repeatedly: each condition has its own dedupeKey, so it notifies once.
async function sweep(now = new Date()) {
  const later = (hours) => new Date(+now + hours * 36e5);
  const day = now.toISOString().slice(0, 10);
  const send = (dedupeKey, type, title, permission, link, severity = 'warning') => notify({ dedupeKey, type, title, permission, link, severity });
  for (const o of await LaundryOrder.find({ status: { $nin: ['Delivered', 'Cancelled', 'Issue Reported'] }, dueAt: { $lt: now } })) await send(`laundry-due:${o._id}`, 'laundry.overdue', `Laundry ${o.reference} is overdue`, 'laundry.manage', '/laundry');
  for (const v of await Visitor.find({ inside: true, expectedExit: { $lt: now } })) await send(`visitor-due:${v._id}`, 'visitor.overdue', `Visitor ${v.passNumber} has overstayed`, 'visitor.manage', '/visitors');
  for (const r of await PatrolRoute.find()) for (const c of r.checkpoints) {
    const last = c.lastAt || r.createdAt;
    if (now - last > r.everyMinutes * 6e4) await send(`patrol:${c._id}:${+last}`, 'security.patrol', `Missed patrol: ${r.name} / ${c.name}`, 'security.manage', '/security');
  }
  for (const e of await BanquetEnquiry.find({ booking: null, status: { $nin: ['Lost', 'Cancelled'] }, followUpOn: { $lt: now } })) await send(`enquiry:${e._id}:${+e.followUpOn}`, 'banquet.followup', `Follow-up due: ${e.reference}`, 'banquet.manage', '/banquet/enquiries');
  for (const e of await HotelEvent.find({ status: { $in: ['Planning', 'Confirmed'] }, start: { $gte: now, $lte: later(48) } })) await send(`event:${e._id}`, 'event.soon', `${e.reference} starts within 48 hours`, 'event.manage', '/events');
  for (const t of await Trip.find({ status: { $in: ['Requested', 'Assigned'] }, pickupAt: { $lte: later(2) } })) await send(`trip:${t._id}`, 'transport.pickup', `Pickup due soon: ${t.reference} (${t.status})`, 'transport.manage', '/transport');
  for (const a of await SalesAccount.find({ 'agreements.validTo': { $gte: now, $lte: later(720) } })) for (const g of a.agreements) if (g.validTo >= now && g.validTo <= later(720)) await send(`agreement:${g._id}`, 'sales.expiry', `Agreement with ${a.name} expires within 30 days`, 'sales.manage', a.type === 'corporate' ? '/sales/corporate' : '/sales/agents');
  const retention = (await Property.findOne())?.settings?.lostFound?.retentionDays || 90;
  for (const r of await HousekeepingReport.find({ kind: 'Lost & Found', status: { $in: ['Found', 'In Storage'] }, eventDate: { $lt: later(-24 * retention) } })) await send(`unclaimed:${r._id}:${day.slice(0, 7)}`, 'lostfound.unclaimed', `${r.reportNumber} is unclaimed`, 'lostfound.approve', '/lost-found');
}
module.exports = { sweep };
