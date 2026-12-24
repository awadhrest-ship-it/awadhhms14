/**
 * Phase 11 initialisation (safe to run any number of times: create-if-missing, never deletes or overwrites).
 * Runs the migrations (staff permissions -> default roles, employee records for existing logins) and adds two clearly-labelled DEMO employees WITHOUT logins
 * so the "employee record without an application login" case can be tried. It deliberately creates NO shifts, NO salary, NO leave policy and NO biometric device:
 * shift timings, salary and device details are decisions / facts the hotel must supply (PDF 11.2 / 11.3, Q35). Usage: npm run seed:phase11 (server/).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const M = require('../models');
const { runMigrations } = require('../migrations');

const DEMO = [['Ramesh Kumar (demo, no login)', 'Housekeeping', 'Room attendant'], ['Sunita Devi (demo, no login)', 'Kitchen', 'Kitchen helper']];
async function seedPhase11({ log = console.log } = {}) {
  const migration = await runMigrations({}); let created = 0;
  for (const [fullName, department, designation] of DEMO) {
    if (await M.Employee.exists({ fullName })) continue;
    await M.Employee.create({ employeeCode: await M.Counter.next('EMP', 4), fullName, department, designation, notes: 'DEMO record - delete or replace', history: [{ at: new Date(), byName: 'Seed', action: 'created', note: 'demo data' }] }); created += 1;
  }
  log(`Phase 11 init: ${JSON.stringify({ demoEmployeesCreated: created, employeesBackfilled: migration.employeesBackfilled || 0, permissions: migration.permissions })}`); return { demoEmployeesCreated: created };
}
module.exports = seedPhase11;
if (require.main === module) { (async () => { await connectDB(); await seedPhase11(); await mongoose.disconnect(); })().catch((e) => { console.error(e); process.exit(1); }); }
