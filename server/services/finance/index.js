/** Phase 12 service registry + start-up wiring (events make the read model appear sooner; persisted sources are the real guarantee). */
const bus = require('../events');
const F = { projection: require('./projection'), revenue: require('./revenue'), refunds: require('./refunds'), expenses: require('./expenses'), files: require('./files'), vendor: require('./vendor'), budgets: require('./budgets'),
  cash: require('./cash'), receivables: require('./receivables'), bank: require('./bank'), gst: require('./gst'), pnl: require('./pnl'), dashboard: require('./dashboard'), core: require('./core') };
let wired = false;
F.init = () => {
  if (wired) return; wired = true;
  ['vendor.payment.recorded', 'vendor.payment.reversed'].forEach((e) => bus.on(e, () => F.projection.sync({ force: true }).catch((err) => console.error('finance sync failed:', err.message))));
};
F.sweep = async () => { const out = {}; out.projection = await F.projection.sync({ force: true, deep: true }); out.refunds = await F.refunds.resumeStuck(); out.expenses = await F.expenses.resumeStuck(); out.receivables = await F.receivables.resumeStuck(); return out; };
module.exports = F;
