/**
 * Phase 10 initialisation (safe to run any number of times: create-if-missing, never deletes or overwrites).
 * Runs the migrations (maintenance permissions -> default roles) and creates two clearly-labelled DEMO technician logins so assignment can be tried.
 * It deliberately creates NO equipment, NO preventive schedule, NO urgency rule and NO notification recipient: the PDF marks all of them
 * "to be confirmed" (Q33, Q34) and the hotel must enter them under Maintenance -> Equipment / Schedules / Settings.
 * Real technicians are ordinary users with the Technician role (Settings -> Users). Usage: npm run seed:phase10 (server/).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const M = require('../models');
const { runMigrations } = require('../migrations');

const USERS = [['Mohan Lal (Technician, demo)', 'technician1@awadhpalace.test'], ['Imran Khan (Technician, demo)', 'technician2@awadhpalace.test']];
async function seedPhase10({ log = console.log } = {}) {
  const migration = await runMigrations({});
  const role = await M.Role.findOne({ key: 'technician' }); let created = 0;
  const hash = await bcrypt.hash('Awadh@123', 10);
  for (const [name, email] of USERS) {
    if (await M.User.exists({ email })) continue;
    await M.User.create({ name, email, password: hash, role: role._id, department: 'Maintenance', active: true }); created += 1;
  }
  log(`Phase 10 init: ${JSON.stringify({ techniciansCreated: created, permissions: migration.permissions })}`); return { techniciansCreated: created };
}
module.exports = seedPhase10;
if (require.main === module) { (async () => { await connectDB(); await seedPhase10(); await mongoose.disconnect(); })().catch((e) => { console.error(e); process.exit(1); }); }
