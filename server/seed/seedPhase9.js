/**
 * Phase 9 initialisation (safe to run any number of times: create-if-missing, never deletes or overwrites).
 * Runs the migrations (purchase permissions -> default roles, Purchase approval rule) and adds two clearly-labelled DEMO vendors so the
 * screens are not empty. It deliberately creates NO department budget, NO approval threshold, NO payment terms and NO quotation rules:
 * all of those are "to be confirmed" in the PDF (Q32, Q41) and must be set by the hotel under Purchase -> Budgets / Settings.
 * Usage:  npm run seed:phase9   (server/)     or called at the end of `npm run seed`.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const M = require('../models');
const { runMigrations } = require('../migrations');

const VENDORS = [['DEMO-V001', 'Sharma General Traders (demo)', 'Demo contact', '9000000001'], ['DEMO-V002', 'Bhopal Beverages Pvt Ltd (demo)', 'Demo contact', '9000000002']];
async function seedPhase9({ log = console.log } = {}) {
  const migration = await runMigrations({});
  const owner = await M.User.findOne({ email: 'owner@awadhpalace.test' }); let created = 0;
  for (const [code, name, contactPerson, phone] of VENDORS) {
    const nameKey = name.toLowerCase().replace(/[^a-z0-9]+/g, ''); if (await M.Vendor.exists({ $or: [{ code }, { nameKey }] })) continue;
    await M.Vendor.create({ code, name, nameKey, contactPerson, phone, notes: 'Demo vendor - replace with real suppliers.', createdBy: owner?._id }); created += 1;
  }
  log(`Phase 9 init: ${JSON.stringify({ vendorsCreated: created, permissions: migration.permissions })}`); return { vendorsCreated: created };
}
module.exports = seedPhase9;
if (require.main === module) { (async () => { await connectDB(); await seedPhase9(); await mongoose.disconnect(); })().catch((e) => { console.error(e); process.exit(1); }); }
