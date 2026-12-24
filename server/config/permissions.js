/**
 * Permission catalogue + demo default roles.
 * TBC (requirements §10 / Q06): the exact role x module rights were NOT provided by the client.
 * The matrices below are DEMO DEFAULTS only. They are editable at runtime in Settings > Roles.
 */
const PERMISSIONS = [
  ['lostfound.report', 'Report found items', 'Lost & Found'], ['lostfound.manage', 'Manage custody & claims', 'Lost & Found'], ['lostfound.approve', 'Approve valuable returns & disposal', 'Lost & Found'],
  ['sales.view', 'View corporate & agent accounts', 'Sales'], ['sales.manage', 'Manage leads, accounts & agreements', 'Sales'], ['sales.approve', 'Approve rate agreements', 'Sales'],
  ['event.view', 'View events', 'Events'], ['event.manage', 'Plan & close events', 'Events'],
  ['transport.view', 'View transport trips', 'Transport'], ['transport.manage', 'Book, assign & complete trips', 'Transport'],
  ['security.view', 'View security records', 'Security'], ['security.record', 'Record incidents, logs, patrols & handovers', 'Security'], ['security.manage', 'Investigate incidents, manage patrols & keys', 'Security'],
  ['laundry.view', 'View guest laundry', 'Laundry'], ['laundry.manage', 'Process guest laundry', 'Laundry'], ['laundry.configure', 'Manage laundry services & prices', 'Laundry'],
  ['visitor.view', 'View the visitor register', 'Visitors'], ['visitor.manage', 'Register visitors & record entry / exit', 'Visitors'],
  ['visitor.approve', 'Approve any visitor', 'Visitors'], ['visitor.configure', 'Configure visitor approval rules', 'Visitors'],
  ['banquet.view', 'View venues & banquet bookings', 'Banquet'], ['banquet.manage', 'Manage venues & banquet bookings', 'Banquet'],
  // [code, label, module]
  ['users.view', 'View users', 'Users'], ['users.create', 'Create users', 'Users'],
  ['users.edit', 'Edit users', 'Users'], ['users.delete', 'Deactivate users', 'Users'],
  ['roles.view', 'View roles', 'Roles'], ['roles.create', 'Create custom roles', 'Roles'], ['roles.edit', 'Edit roles', 'Roles'],
  ['property.view', 'View property setup', 'Property'], ['property.edit', 'Edit property setup & configuration', 'Property'],
  ['rooms.view', 'View rooms', 'Rooms'], ['rooms.create', 'Create rooms & categories', 'Rooms'],
  ['rooms.edit', 'Edit rooms & categories', 'Rooms'], ['rooms.delete', 'Delete rooms', 'Rooms'],
  ['rooms.status', 'Change room status / block / out of order', 'Rooms'],
  ['rates.view', 'View rate plans', 'Pricing'], ['rates.create', 'Create rate plans', 'Pricing'], ['rates.edit', 'Edit rate plans', 'Pricing'],
  ['reservations.view', 'View reservations', 'Reservations'], ['reservations.create', 'Create reservations', 'Reservations'],
  ['reservations.edit', 'Edit reservations', 'Reservations'], ['reservations.cancel', 'Request cancellation', 'Reservations'],
  ['reservations.checkin', 'Check guests in', 'Front Desk'], ['reservations.checkout', 'Check guests out', 'Front Desk'],
  ['guests.view', 'View guests', 'Guests'], ['guests.create', 'Create guests', 'Guests'], ['guests.edit', 'Edit guests', 'Guests'],
  ['bills.view', 'View guest bills', 'Billing'], ['bills.payment', 'Record payments', 'Billing'], ['bills.edit', 'Request bill edits', 'Billing'],
  ['complaints.view', 'View complaints', 'Complaints'], ['complaints.create', 'Register complaints', 'Complaints'], ['complaints.edit', 'Update / resolve complaints', 'Complaints'],
  ['approvals.view', 'View approval requests', 'Approvals'], ['approvals.approve', 'Approve requests', 'Approvals'], ['approvals.reject', 'Reject requests', 'Approvals'],
  ['audit.view', 'View audit log', 'Audit'],
  ['dashboard.owner', 'View management dashboard', 'Dashboard'], ['dashboard.frontoffice', 'View front-office dashboard', 'Dashboard'],
  // Phase 4 - Inventory & Stores
  ['inventory.view', 'View inventory items & stock', 'Inventory'], ['inventory.create', 'Create items, categories & units', 'Inventory'],
  ['inventory.edit', 'Edit items, categories, units & minimum levels', 'Inventory'], ['inventory.delete', 'Deactivate inventory items', 'Inventory'],
  ['inventory.move', 'Record stock-in, stock-out, transfers, wastage & breakage', 'Inventory'], ['inventory.adjust', 'Request manual stock adjustments (needs approval)', 'Inventory'],
  ['inventory.stocktake', 'Run physical-stock verification', 'Inventory'], ['inventory.prices', 'Record purchase prices', 'Inventory'],
  ['inventory.reports', 'View stock reports, valuation & price history', 'Inventory'], ['inventory.alerts', 'Receive low-stock & expiry alerts', 'Inventory'],
  // Phase 5 - Housekeeping
  ['housekeeping.view', 'View all housekeeping tasks & boards', 'Housekeeping'], ['housekeeping.work', 'Work on own assigned cleaning tasks', 'Housekeeping'],
  ['housekeeping.assign', 'Create, assign & reassign cleaning tasks', 'Housekeeping'], ['housekeeping.inspect', 'Inspect cleaned rooms (supervisor)', 'Housekeeping'],
  ['housekeeping.stock', 'View housekeeping stock, issues & usage', 'Housekeeping'], ['housekeeping.reports', 'Manage damage, missing-item & lost-and-found records', 'Housekeeping'],
  ['housekeeping.performance', 'View housekeeping staff performance', 'Housekeeping'], ['housekeeping.configure', 'Configure housekeeping checklists & targets', 'Housekeeping'],
  // Phase 6 - Restaurant, Room Service & POS (TBC: who may do what was not defined by the client - editable demo defaults)
  ['restaurant.view', 'View restaurant tables, menu, orders, bills & kitchen tickets', 'Restaurant'], ['restaurant.tables', 'Create, edit & take tables in or out of service', 'Restaurant'],
  ['restaurant.reservations', 'Create & manage table reservations', 'Restaurant'], ['restaurant.menu', 'Create & edit menu categories and items', 'Restaurant'],
  ['restaurant.availability', 'Mark menu items available / unavailable', 'Restaurant'], ['restaurant.orders', 'Take, edit, send, serve & transfer orders', 'Restaurant'],
  ['restaurant.kitchen', 'Move kitchen tickets to preparing / ready', 'Restaurant'], ['restaurant.billing', 'Generate, split & finalise bills; request discounts & complimentary items', 'Restaurant'],
  ['restaurant.payment', 'Record restaurant bill payments', 'Restaurant'], ['restaurant.void', 'Cancel sent orders & items; void bills (approval)', 'Restaurant'],
  ['restaurant.close', 'Run & confirm restaurant daily closing', 'Restaurant'], ['restaurant.configure', 'Configure restaurant taxes, payment methods & rules', 'Restaurant'],
  // Phase 7 - Kitchen & Kitchen Display (TBC: exact role x module rights were not defined by the client - editable demo defaults)
  ['kitchen.view', 'View the kitchen display, tickets & kitchen dashboard', 'Kitchen'], ['kitchen.allStations', 'See every kitchen station (otherwise only the stations assigned to the user)', 'Kitchen'],
  ['kitchen.update', 'Mark kitchen items / tickets preparing or ready', 'Kitchen'], ['kitchen.assign', 'Assign tickets and preparation work to kitchen staff', 'Kitchen'],
  ['kitchen.stations', 'Assign menu items to kitchen stations', 'Kitchen'],
  ['kitchen.recipes.view', 'View recipes & food cost', 'Kitchen'], ['kitchen.recipes.edit', 'Create, edit & activate recipes', 'Kitchen'],
  ['kitchen.consumption.view', 'View ingredient-consumption history', 'Kitchen'], ['kitchen.consumption.resolve', 'Retry or waive failed ingredient consumption', 'Kitchen'],
  ['kitchen.wastage.record', 'Record kitchen wastage', 'Kitchen'], ['kitchen.wastage.view', 'View wastage history & wastage reports', 'Kitchen'],
  ['kitchen.prep.manage', 'Create & edit daily preparation lists', 'Kitchen'], ['kitchen.prep.work', 'Work on assigned preparation tasks', 'Kitchen'],
  ['kitchen.performance.view', 'View chef performance', 'Kitchen'], ['kitchen.configure', 'Configure delay thresholds, alert recipients & kitchen rules', 'Kitchen'],
  // Phase 8 - Bar Management (TBC: exact role x module rights were not defined by the client - the matrix follows PDF Phase 8 "Applicable roles"; editable demo defaults)
  ['bar.view', 'View the bar overview, menu, orders & bottle inventory', 'Bar'], ['bar.menu.manage', 'Create & edit bar menu items, servings, mixers & availability', 'Bar'],
  ['bar.orders', 'Take, edit, serve & cancel drink orders', 'Bar'], ['bar.bottles.open', 'Record bottle openings', 'Bar'],
  ['bar.variance.view', 'View stock counts, variance reports & variance alerts', 'Bar'], ['bar.variance.record', 'Record physical stock counts (stock reconciliation)', 'Bar'],
  ['bar.variance.adjust', 'Request a stock adjustment from a counted variance (needs approval)', 'Bar'],
  ['bar.comp.view', 'View complimentary-drink requests', 'Bar'], ['bar.comp.request', 'Request complimentary drinks (needs General Manager / Owner approval)', 'Bar'],
  ['bar.comp.issue', 'Issue approved complimentary drinks', 'Bar'],
  ['bar.loss.view', 'View bar wastage & breakage records', 'Bar'], ['bar.loss.record', 'Record bar wastage & breakage', 'Bar'],
  ['bar.shift.work', 'Start and close own bartender shift', 'Bar'], ['bar.shift.manage', 'View all shifts, close another bartender\'s shift & correct closed shifts', 'Bar'],
  ['bar.reports', 'View bar reports (liquor stock, consumption, variance, complimentary, wastage, breakage, shift closing)', 'Bar'],
  ['bar.configure', 'Configure happy hour, variance tolerance & alert recipients, shifts and bar rules', 'Bar'],
  // Phase 9 - Purchase & Vendor Management (TBC: the PDF names the applicable roles per module but not create/edit/delete rights - the matrix follows PDF Phase 9; editable demo defaults)
  ['purchase.view', 'Open the Purchase module; see own-department purchase requests & budget', 'Purchase'], ['purchase.viewAll', 'See every department\'s purchase requests, budgets, vendors, quotations, orders, receipts, invoices & payments', 'Purchase'],
  ['purchase.request.create', 'Create, edit, submit & withdraw purchase requests (own department)', 'Purchase'], ['purchase.budget.manage', 'Create & edit department budgets', 'Purchase'],
  ['purchase.vendor.manage', 'Create, edit & deactivate vendors', 'Purchase'], ['purchase.quote.manage', 'Record vendor quotations, compare them & record the selected quotation', 'Purchase'],
  ['purchase.order.manage', 'Create, issue, amend, cancel & close purchase orders', 'Purchase'], ['purchase.receive', 'Record goods receipts (accepted & rejected goods) into stock', 'Purchase'],
  ['purchase.return', 'Create purchase returns to vendors', 'Purchase'], ['purchase.invoice.manage', 'Record, verify, dispute & void vendor invoices', 'Purchase'],
  ['purchase.payment.record', 'Record vendor payments against invoices', 'Purchase'], ['purchase.payment.reverse', 'Reverse a recorded vendor payment (auditable correction)', 'Purchase'],
  ['purchase.reports', 'View purchase reports', 'Purchase'], ['purchase.configure', 'Configure purchase approval rules, budget enforcement & purchase rules', 'Purchase'],
  // Phase 10 - Maintenance (TBC: the PDF names applicable roles but not per-module rights, and names NO Maintenance Manager role - editable demo defaults, see DEFAULT_ROLES)
  ['maintenance.issue.view', 'View maintenance issues reported by or for your own department, or assigned to you', 'Maintenance'], ['maintenance.issue.viewAll', 'View every maintenance issue', 'Maintenance'],
  ['maintenance.issue.create', 'Report maintenance issues', 'Maintenance'], ['maintenance.issue.edit', 'Edit issue details (category, priority, location, room / equipment link)', 'Maintenance'],
  ['maintenance.issue.urgent', 'Mark or clear the urgent flag on an issue', 'Maintenance'], ['maintenance.issue.assign', 'Assign & reassign technicians', 'Maintenance'],
  ['maintenance.issue.updateStatus', 'Cancel or reopen maintenance issues', 'Maintenance'],
  ['maintenance.repair.update', 'Work on repairs assigned to you: start, photos, spare parts, repair cost, mark complete (also makes a user assignable as a technician)', 'Maintenance'],
  ['maintenance.repair.verify', 'Verify (or send back) completed repairs', 'Maintenance'],
  ['maintenance.equipment.view', 'View the equipment register', 'Maintenance'], ['maintenance.equipment.manage', 'Create, edit & deactivate equipment', 'Maintenance'],
  ['maintenance.schedule.view', 'View preventive-maintenance schedules', 'Maintenance'], ['maintenance.schedule.manage', 'Create & edit preventive-maintenance schedules and generate maintenance work', 'Maintenance'],
  ['maintenance.roomStatus.manage', 'Put rooms out of order / maintenance required through an issue, release the hold and see room maintenance history', 'Maintenance'],
  ['maintenance.reports.view', 'View the maintenance dashboard, reports and repair-cost listing', 'Maintenance'], ['maintenance.configure', 'Configure maintenance priorities, urgency criteria, notification recipients and verification rules', 'Maintenance'],
  // Phase 11 - Employee & Staff Management (TBC: the PDF names applicable roles but not per-module rights; salary = Owner & General Manager only - Accounts Manager access is TBC; editable demo defaults)
  ['staff.dashboard.view', 'View the Employee & Staff dashboard', 'Staff'], ['staff.reports.view', 'View staff reports (attendance, leave, overtime, tasks, performance, training, warnings, resignations)', 'Staff'],
  ['staff.self.view', 'View own employee record, shifts, attendance, leave, weekly off, warnings and training', 'Staff'], ['staff.configure', 'Configure staff settings (leave types, late grace, overtime approval, rating scale, task rules)', 'Staff'],
  ['staff.employee.view', 'View employee records of your own department', 'Staff'], ['staff.employee.viewAll', 'View and work with employee records of every department', 'Staff'],
  ['staff.employee.create', 'Create employee records', 'Staff'], ['staff.employee.edit', 'Edit employee records', 'Staff'], ['staff.employee.status', 'Change employment status (activate / deactivate / mark as left)', 'Staff'],
  ['staff.document.view', 'View and download employee documents', 'Staff'], ['staff.document.manage', 'Upload and archive employee documents', 'Staff'],
  ['staff.shift.view', 'View shifts and shift schedules', 'Staff'], ['staff.shift.manage', 'Create / edit shifts and assign them to employees', 'Staff'],
  ['staff.attendance.view', 'View attendance registers, history and summaries', 'Staff'], ['staff.attendance.mark', 'Mark attendance (check-in, check-out, present, absent...)', 'Staff'],
  ['staff.attendance.correct', 'Correct existing attendance entries (reason required, audited)', 'Staff'], ['staff.attendance.import', 'Import biometric / attendance-device records and review unmatched ones', 'Staff'],
  ['staff.biometric.manage', 'Register attendance devices / providers and issue device keys', 'Staff'],
  ['staff.leave.view', 'View leave requests, history and the leave calendar', 'Staff'], ['staff.leave.request', 'Submit and cancel own leave requests', 'Staff'], ['staff.leave.decide', 'Approve or reject leave requests', 'Staff'],
  ['staff.weeklyoff.view', 'View weekly-off schedules', 'Staff'], ['staff.weeklyoff.manage', 'Assign weekly-off days', 'Staff'],
  ['staff.overtime.view', 'View overtime records', 'Staff'], ['staff.overtime.record', 'Record overtime from attendance', 'Staff'], ['staff.overtime.approve', 'Approve or reject overtime', 'Staff'],
  ['staff.salary.view', 'View salary information', 'Staff'], ['staff.salary.create', 'Create salary information / a new salary revision', 'Staff'],
  ['staff.salary.edit', 'Edit salary information', 'Staff'], ['staff.salary.history', 'View salary revision history', 'Staff'], ['staff.salary.report', 'View salary reports', 'Staff'],
  ['staff.performance.view', 'View performance reviews', 'Staff'], ['staff.performance.manage', 'Create and edit performance reviews', 'Staff'],
  ['staff.warning.view', 'View employee warnings', 'Staff'], ['staff.warning.manage', 'Issue and edit employee warnings', 'Staff'],
  ['staff.training.view', 'View training records', 'Staff'], ['staff.training.manage', 'Create and edit training records', 'Staff'],
  ['staff.resignation.view', 'View resignation records', 'Staff'], ['staff.resignation.manage', 'Record and track resignations', 'Staff'], ['staff.resignation.relieve', 'Confirm an employee\'s actual relieving (departure)', 'Staff'],
  ['staff.task.view', 'View employee tasks of your own department', 'Staff'], ['staff.task.assign', 'Create, assign, reassign, review, reopen and cancel tasks for your own department', 'Staff'],
  ['staff.task.assignAll', 'Assign tasks to employees of other departments', 'Staff'], ['staff.task.work', 'Work on tasks assigned to you and submit completion proof', 'Staff'],
  // Phase 12 - Accounts & Finance (TBC: the PDF names applicable roles but not per-module rights; Sales Manager access to receivables is TBC and is NOT granted by default; salary data is never part of finance - editable demo defaults)
  ['finance.overview.view', 'View the finance dashboard & overview', 'Finance'], ['finance.revenue.view', 'View revenue, department-wise revenue & trends', 'Finance'],
  ['finance.payments.view', 'View guest / restaurant payments, receipts & pending payments', 'Finance'],
  ['finance.refund.view', 'View refund requests & history', 'Finance'], ['finance.refund.request', 'Request a refund of a recorded payment (needs approval)', 'Finance'],
  ['finance.refund.approve', 'Approve or reject refunds (General Manager / Owner)', 'Finance'], ['finance.refund.execute', 'Record that an approved refund was actually paid out', 'Finance'],
  ['finance.expense.view', 'View expenses & expense reports', 'Finance'], ['finance.expense.create', 'Create expenses & attach receipts', 'Finance'],
  ['finance.expense.approve', 'Approve or reject expenses (General Manager / Owner)', 'Finance'], ['finance.expense.pay', 'Record payment of an approved expense', 'Finance'],
  ['finance.vendor.view', 'View vendor payables & vendor payments (read model of Purchase)', 'Finance'],
  ['finance.budget.view', 'View budget utilisation', 'Finance'], ['finance.budget.manage', 'Set budget owners / notes for budgets', 'Finance'],
  ['finance.cash.counter.manage', 'Create & configure cash counters', 'Finance'],
  ['finance.cash.shift.open', 'Open own cashier shift', 'Finance'], ['finance.cash.shift.close', 'Close own cashier shift', 'Finance'],
  ['finance.cash.shift.manage', 'View every cashier shift, close another cashier\'s shift & reconcile closed shifts', 'Finance'],
  ['finance.cash.adjust.request', 'Request a cash adjustment on own shift', 'Finance'], ['finance.cash.adjust.approve', 'Approve cash adjustments', 'Finance'],
  ['finance.cash.report.view', 'View cashier-closing & cash-mismatch reports', 'Finance'],
  ['finance.receivables.view', 'View corporate & travel-agent receivables', 'Finance'], ['finance.receivables.manage', 'Bill folios to a corporate / travel agent & record their payments', 'Finance'],
  ['finance.bank.view', 'View bank accounts, statements & reconciliation', 'Finance'], ['finance.bank.account.manage', 'Create & edit bank accounts', 'Finance'], ['finance.bank.reconcile', 'Import statements, match & reconcile', 'Finance'],
  ['finance.gst.view', 'View GST reports', 'Finance'], ['finance.pnl.view', 'View profit & loss', 'Finance'], ['finance.settings.manage', 'Configure finance settings (methods, tax, categories, rules)', 'Finance'],
  // Phase 13 - Night Audit & Daily Closing (TBC: the PDF names Receptionist (performs), Accounts Manager (TBC), Front Office Manager and General Manager but defines no per-action rights - editable demo defaults)
  ['nightaudit.view', 'View the night-audit dashboard, room-charge postings & occupancy verification', 'Night Audit'],
  ['nightaudit.execute', 'Start / resume a night audit, run & store verifications, acknowledge discrepancies, complete the audit', 'Night Audit'],
  ['nightaudit.charges.apply', 'Apply nightly room charges to guest folios', 'Night Audit'],
  ['nightaudit.payments.view', 'View payment verification & outstanding guest balances in the audit', 'Night Audit'],
  ['nightaudit.cashier.view', 'View cashier-closing information in the audit', 'Night Audit'],
  ['nightaudit.closings.view', 'View restaurant & bar closing records in the audit', 'Night Audit'],
  ['nightaudit.report.generate', 'Generate the daily report', 'Night Audit'],
  ['nightaudit.history.view', 'View historical audits, snapshots & reports', 'Night Audit'],
  ['nightaudit.businessdate.advance', 'Explicitly advance the hotel business date after an audit is completed', 'Night Audit'],
  ['nightaudit.configure', 'Configure night-audit settings (timezone, optional verification rules, report sections)', 'Night Audit'],
];
const ALL = PERMISSIONS.map((p) => p[0]);
const mod = (m) => ALL.filter((c) => c.startsWith(m + '.'));

const FRONT_OFFICE = [
  ...mod('rooms').filter((c) => c !== 'rooms.delete'), 'rates.view',
  ...mod('reservations'), ...mod('guests'), ...mod('bills'), ...mod('complaints'),
  'dashboard.frontoffice', 'approvals.view',
];

// Department-level inventory rights (own department's stock only - enforced in services/inventory/access.js).
const INV_DEPT = ['inventory.view', 'inventory.move', 'inventory.adjust', 'inventory.stocktake'];
const RESTAURANT_ALL = ALL.filter((c) => c.startsWith('restaurant.'));
const RESTAURANT_KITCHEN = ['restaurant.view', 'restaurant.availability', 'restaurant.kitchen'];
const KITCHEN_ALL = ALL.filter((c) => c.startsWith('kitchen.'));
const KITCHEN_CHEF = ['kitchen.view', 'kitchen.update', 'kitchen.recipes.view', 'kitchen.wastage.record', 'kitchen.prep.work'];
const KITCHEN_HEAD = KITCHEN_ALL.filter((c) => c !== 'kitchen.configure' && c !== 'kitchen.consumption.resolve');
const BAR_ALL = ALL.filter((c) => c.startsWith('bar.'));
// PDF Phase 8: bartender = menu/orders, bottle & peg inventory, shift closing. Wastage/breakage and variance are Bar Manager / General Manager / Owner functions.
const BAR_BARTENDER = ['bar.view', 'bar.orders', 'bar.bottles.open', 'bar.comp.view', 'bar.comp.request', 'bar.comp.issue', 'bar.shift.work'];
// Phase 9: department managers raise purchase requests for their own department (PDF 9.1: "Department managers (requesters)").
const PUR_REQUESTER = ['purchase.view', 'purchase.request.create'];
// Phase 9 role bundles (PDF Phase 9 "Applicable roles"): Purchase Manager = quotations, orders, invoices, payment tracking and a purchase approver; Store Manager = goods receipt & returns; Accounts Manager = invoices & payment tracking.
const PUR_MANAGER = [...PUR_REQUESTER, 'purchase.viewAll', 'purchase.vendor.manage', 'purchase.quote.manage', 'purchase.order.manage', 'purchase.return', 'purchase.invoice.manage', 'purchase.payment.record', 'purchase.reports', 'approvals.approve', 'approvals.reject'];
const PUR_STORE = [...PUR_REQUESTER, 'purchase.viewAll', 'purchase.receive', 'purchase.return'];
const PUR_ACCOUNTS = ['purchase.view', 'purchase.viewAll', 'purchase.invoice.manage', 'purchase.payment.record', 'purchase.payment.reverse', 'purchase.reports'];
// Phase 10: the PDF says "Department managers report issues" and names a Technician and the General Manager. It names NO Maintenance Manager (and the verifying manager is TBC),
// so verification / assignment / schedules are NOT given to any manager by default - only General Manager and Owner (everything) hold them until the hotel decides.
const MNT_REPORTER = ['maintenance.issue.view', 'maintenance.issue.create', 'maintenance.issue.urgent'];
const MNT_TECHNICIAN = ['maintenance.issue.view', 'maintenance.repair.update', 'maintenance.equipment.view', 'maintenance.schedule.view'];
const HK_MANAGER = ['housekeeping.view', 'housekeeping.assign', 'housekeeping.inspect', 'housekeeping.stock', 'housekeeping.reports', 'housekeeping.performance', 'housekeeping.configure'];

// Phase 11 role bundles (PDF Phase 11 "Applicable roles": General Manager; department managers; Owner; Director = HR responsibility TBC). Everything here is an editable demo default.
// Salary information is NOT in any bundle: only the Owner and General Manager (who hold every permission) have it - Accounts Manager access is TBC and must be granted explicitly in Settings -> Roles.
const STF_SELF = ['staff.self.view', 'staff.leave.request', 'staff.task.work'];                 // every employee: own record, own leave, tasks assigned to them
const STF_MANAGER = [...STF_SELF, 'staff.dashboard.view', 'staff.employee.view', 'staff.shift.view', 'staff.shift.manage', 'staff.attendance.view', 'staff.attendance.mark', 'staff.leave.view', 'staff.leave.decide',
  'staff.weeklyoff.view', 'staff.weeklyoff.manage', 'staff.overtime.view', 'staff.overtime.record', 'staff.performance.view', 'staff.performance.manage', 'staff.warning.view', 'staff.warning.manage',
  'staff.training.view', 'staff.training.manage', 'staff.resignation.view', 'staff.resignation.manage', 'staff.task.view', 'staff.task.assign', 'staff.reports.view'];   // own-department scope; cross-department needs staff.employee.viewAll / staff.task.assignAll
const STF_DIRECTOR = [...STF_SELF, 'staff.employee.viewAll', 'staff.employee.view'];            // PDF 11.1 lists the Director; HR responsibility is undefined (TBC) so view-only
const STF_ROLE = { front_office_manager: STF_MANAGER, housekeeping_manager: STF_MANAGER, restaurant_manager: STF_MANAGER, kitchen_manager: STF_MANAGER, bar_manager: STF_MANAGER,
  accounts_manager: STF_MANAGER, store_manager: STF_MANAGER, purchase_manager: STF_MANAGER, banquet_manager: STF_MANAGER, sales_manager: STF_MANAGER, director: STF_DIRECTOR };

// Phase 12 role bundles (PDF Phase 12 "Primary roles": Accounts Manager, Cashier, Owner, General Manager). Owner / GM hold ALL. Approval permissions are NOT in the Accounts Manager bundle (approvals are GM / Owner).
const FIN_ALL = ALL.filter((c) => c.startsWith('finance.'));
const FIN_ACCOUNTS = FIN_ALL.filter((c) => !['finance.refund.approve', 'finance.expense.approve'].includes(c));
const FIN_CASHIER = ['finance.cash.shift.open', 'finance.cash.shift.close', 'finance.cash.adjust.request'];

// Phase 13 role bundles (PDF Phase 13: Receptionist performs the audit; Accounts Manager TBC; Front Office Manager and General Manager are listed roles). Owner / GM hold ALL.
// Nothing here is a confirmed hotel policy: who may execute, apply charges, view history or advance the business date is TBC and editable in Settings -> Roles.
const NA_RECEPTIONIST = ['nightaudit.view', 'nightaudit.execute', 'nightaudit.charges.apply', 'nightaudit.payments.view', 'nightaudit.cashier.view', 'nightaudit.closings.view', 'nightaudit.report.generate'];
const NA_ACCOUNTS = ['nightaudit.view', 'nightaudit.payments.view', 'nightaudit.cashier.view', 'nightaudit.closings.view', 'nightaudit.report.generate', 'nightaudit.history.view'];
const NA_FRONT_OFFICE_MANAGER = ['nightaudit.view', 'nightaudit.payments.view', 'nightaudit.cashier.view', 'nightaudit.closings.view', 'nightaudit.report.generate', 'nightaudit.history.view'];
const NA_ROLE = { receptionist: NA_RECEPTIONIST, accounts_manager: NA_ACCOUNTS, front_office_manager: NA_FRONT_OFFICE_MANAGER };

// crossDepartment: may use modules belonging to other departments (TBC - Q07).
const DEFAULT_ROLES_BASE = [
  { key: 'hotel_owner', name: 'Hotel Owner', department: 'Management', crossDepartment: true, permissions: ALL },
  { key: 'director', name: 'Director', department: 'Management', crossDepartment: true,
    permissions: ['rooms.view', 'reservations.view', 'guests.view', 'bills.view', 'complaints.view', 'audit.view', 'dashboard.owner', 'approvals.view',
      'inventory.view', 'inventory.reports', 'housekeeping.view', 'housekeeping.performance', 'restaurant.view'] }, // TBC Q08
  { key: 'general_manager', name: 'General Manager', department: 'Management', crossDepartment: true,
    permissions: ALL.filter((c) => !['users.delete'].includes(c)) },
  { key: 'front_office_manager', name: 'Front Office Manager', department: 'Front Office', crossDepartment: false,
    permissions: [...MNT_REPORTER, 'maintenance.issue.viewAll', 'maintenance.roomStatus.manage', ...FRONT_OFFICE, 'rates.create', 'rates.edit', 'rooms.delete', 'restaurant.view', ...PUR_REQUESTER] }, // TBC (PDF Phase 6): front-office responsibility for room bills - view only until confirmed
  { key: 'receptionist', name: 'Receptionist', department: 'Front Office', crossDepartment: false,
    permissions: ['rooms.view', 'rates.view', 'reservations.view', 'reservations.create', 'reservations.edit', 'reservations.cancel',
      'reservations.checkin', 'reservations.checkout', 'guests.view', 'guests.create', 'guests.edit', 'bills.view', 'bills.payment', 'visitor.view', 'visitor.manage',
      'complaints.view', 'complaints.create', 'complaints.edit', 'dashboard.frontoffice'] },
  { key: 'sales_manager', name: 'Sales Manager', department: 'Sales', crossDepartment: false,
    permissions: [...MNT_REPORTER, 'guests.view', 'guests.create', 'guests.edit', 'reservations.view', 'reservations.create', 'rates.view', 'rooms.view'] },
  { key: 'accounts_manager', name: 'Accounts Manager', department: 'Accounts', crossDepartment: false,
    permissions: [...MNT_REPORTER, 'bills.view', 'bills.payment', 'guests.view', 'audit.view', 'approvals.view', 'restaurant.view', ...PUR_ACCOUNTS, ...FIN_ACCOUNTS] },
  { key: 'housekeeping_manager', name: 'Housekeeping Manager', department: 'Housekeeping', crossDepartment: false,
    // TBC Q46-Q49: the form says the General Manager assigns housekeeping tasks, so assign is NOT granted here (grant 'housekeeping.assign' in Roles if the hotel confirms the manager may assign).
    permissions: [...MNT_REPORTER, 'rooms.view', 'rooms.status', ...HK_MANAGER, ...INV_DEPT, ...PUR_REQUESTER] },
  { key: 'supervisor', name: 'Supervisor', department: 'Housekeeping', crossDepartment: false, // TBC: which role is the supervisor (Q49). Inspection is permission-based, so any role holding housekeeping.inspect can inspect.
    permissions: ['housekeeping.view', 'housekeeping.inspect'] },
  { key: 'restaurant_manager', name: 'Restaurant Manager', department: 'Restaurant', crossDepartment: false, permissions: [...MNT_REPORTER, 'rooms.view', ...INV_DEPT, ...RESTAURANT_ALL, 'approvals.view', 'kitchen.view', 'kitchen.allStations', 'kitchen.stations', 'kitchen.recipes.view', 'kitchen.consumption.view', 'kitchen.wastage.view', 'kitchen.performance.view', 'kitchen.configure', ...PUR_REQUESTER] },
  { key: 'kitchen_manager', name: 'Kitchen Manager', department: 'Kitchen', crossDepartment: false, permissions: [...MNT_REPORTER, ...INV_DEPT, ...RESTAURANT_KITCHEN, ...KITCHEN_ALL, ...PUR_REQUESTER] },
  { key: 'head_chef', name: 'Head Chef', department: 'Kitchen', crossDepartment: false, permissions: ['inventory.view', 'inventory.move', ...RESTAURANT_KITCHEN, ...KITCHEN_HEAD] },
  { key: 'bar_manager', name: 'Bar Manager', department: 'Bar', crossDepartment: false, permissions: [...MNT_REPORTER, ...INV_DEPT, ...BAR_ALL, 'approvals.view', ...PUR_REQUESTER] },
  { key: 'store_manager', name: 'Store Manager', department: 'Stores', crossDepartment: false, permissions: [...MNT_REPORTER, ...mod('inventory'), 'housekeeping.stock', 'approvals.view', 'kitchen.recipes.view', 'kitchen.consumption.view', 'kitchen.consumption.resolve', 'kitchen.wastage.view', 'bar.view', ...PUR_STORE] }, // PDF 8.2: the Store Manager works with the bottle & peg-wise inventory (view only; reports come from the Bar Manager)
  { key: 'purchase_manager', name: 'Purchase Manager', department: 'Purchase', crossDepartment: false, permissions: [...MNT_REPORTER, 'approvals.view', 'inventory.view', 'inventory.reports', 'inventory.prices', 'inventory.alerts', ...PUR_MANAGER] },
  { key: 'banquet_manager', name: 'Banquet Manager', department: 'Sales', crossDepartment: false, permissions: [...MNT_REPORTER, 'banquet.view', 'banquet.manage'] },
  { key: 'security_supervisor', name: 'Security Supervisor', department: 'Security', crossDepartment: false, permissions: ['visitor.view', 'visitor.manage', 'visitor.approve', 'visitor.configure'] },
  { key: 'security_staff', name: 'Security Staff', department: 'Security', crossDepartment: false, permissions: ['visitor.view', 'visitor.manage'] },
  // TBC (Q23): whether the Captain or waiters enter orders / prepare bills is not confirmed. Provisional: the Captain does tables, reservations, orders and bills; payments/void/closing stay with the manager and cashier.
  { key: 'captain', name: 'Captain', department: 'Restaurant', crossDepartment: false, permissions: ['restaurant.view', 'restaurant.reservations', 'restaurant.orders', 'restaurant.billing'] },
  { key: 'chef', name: 'Chef', department: 'Kitchen', crossDepartment: false, permissions: [...RESTAURANT_KITCHEN, ...KITCHEN_CHEF] },
  { key: 'housekeeping_staff', name: 'Housekeeping Staff', department: 'Housekeeping', crossDepartment: false, permissions: ['housekeeping.work'] }, // least privilege: own tasks only (no rooms.view)
  { key: 'bartender', name: 'Bartender', department: 'Bar', crossDepartment: false, permissions: BAR_BARTENDER },
  { key: 'cashier', name: 'Cashier', department: 'Accounts', crossDepartment: false, permissions: ['bills.view', 'bills.payment', 'restaurant.view', 'restaurant.billing', 'restaurant.payment', ...FIN_CASHIER] },
  { key: 'technician', name: 'Technician', department: 'Maintenance', crossDepartment: false, permissions: [...MNT_TECHNICIAN] },
];

// Phase 11: every default role gets the self-service set; managers / Director get their bundle (Owner & GM already hold ALL).
const DEFAULT_ROLES = DEFAULT_ROLES_BASE.map((r) => ({ ...r, permissions: [...new Set([...r.permissions, ...(STF_ROLE[r.key] || STF_SELF), ...(NA_ROLE[r.key] || [])])] }));

const DEPARTMENTS = ['Security', 'Management', 'Front Office', 'Housekeeping', 'Restaurant', 'Kitchen', 'Bar', 'Accounts', 'Stores', 'Purchase', 'Maintenance', 'Sales'];

// Which department "owns" each API module. Used by department restriction middleware.
const MODULE_DEPARTMENT = {
  rooms: 'Front Office', reservations: 'Front Office', guests: 'Front Office', bills: 'Front Office',
  complaints: 'Front Office', rates: 'Front Office',
  inventory: 'Stores', maintenance: 'Maintenance', housekeeping: 'Housekeeping', restaurant: 'Restaurant', kitchen: 'Kitchen', bar: 'Bar', purchase: 'Purchase', finance: 'Accounts', nightaudit: 'Front Office', banquet: 'Sales', laundry: 'Housekeeping', sales: 'Sales', event: 'Sales', transport: 'Front Office', security: 'Security', visitor: 'Security',
};
// Departments that may legitimately touch a module besides the owning department (TBC - demo default).
const MODULE_EXTRA_DEPARTMENTS = {
  visitor: ['Front Office'],
  laundry: ['Front Office'],
  nightaudit: ['Accounts'], // the Accounts Manager (TBC) may view / verify the audit; WHAT each user may do is decided by the nightaudit.* permissions
  rooms: ['Housekeeping', 'Maintenance', 'Restaurant'],
  guests: ['Sales', 'Accounts'], reservations: ['Sales'], bills: ['Accounts'], rates: ['Sales'],
  inventory: ['Purchase', 'Housekeeping', 'Kitchen', 'Restaurant', 'Bar', 'Maintenance'],
  housekeeping: ['Stores'],
  maintenance: ['Management', 'Front Office', 'Housekeeping', 'Restaurant', 'Kitchen', 'Bar', 'Accounts', 'Stores', 'Purchase', 'Sales'], // every department reports faults; WHAT a user sees / does is decided by permissions + services/maintenance/core.js (own-department issues only)
  kitchen: ['Restaurant', 'Stores'], // the restaurant manager oversees the kitchen; the store manager reviews ingredient consumption (TBC)
  bar: ['Stores', 'Accounts'], // the store manager sees bottle inventory; accounts will consume bar sales in Phase 12 (TBC)
  purchase: ['Stores', 'Accounts', 'Front Office', 'Housekeeping', 'Restaurant', 'Kitchen', 'Bar', 'Maintenance', 'Sales'], // every department raises requests; what each user may see/do is decided by permissions + services/purchase/access.js
  finance: ['Front Office', 'Restaurant', 'Bar', 'Sales', 'Purchase'], // which departments may use finance at all; WHAT they may do is decided by permissions (Sales Manager receivables access is TBC - not granted by default)
  restaurant: ['Kitchen', 'Front Office', 'Accounts'], // kitchen staff work the tickets; front office sees room bills; cashiers take payments (TBC)
};

// Approval types (requirements §8). Thresholds are TBC (Q41) -> empty by default and editable.
const APPROVAL_TYPES = [
  'Booking cancellation', 'Booking price change', 'Complimentary room', 'Late-checkout waiver', 'Discount',
  'Refund', 'Bill editing', 'Complimentary food', 'Complimentary drinks', 'Expense', 'Purchase', 'Stock adjustment', 'Banquet discount', 'Banquet cancellation', 'Laundry adjustment', 'Event order',
];
const PURCHASE_APPROVERS = ['purchase_manager', 'general_manager', 'hotel_owner']; // PDF 9.1 / s8: Purchase Manager, General Manager and Owner are the purchase approvers. Which one acts at which value is TBC (Q41) - thresholds stay empty.
const DEFAULT_APPROVAL_RULES = Object.fromEntries(APPROVAL_TYPES.map((t) => [t, t === 'Purchase' ? { required: true, approverRoles: PURCHASE_APPROVERS, thresholds: [] } : {
  required: ['Booking cancellation', 'Booking price change', 'Complimentary room', 'Late-checkout waiver', 'Discount', 'Refund', 'Bill editing', 'Stock adjustment', 'Complimentary food', 'Complimentary drinks', 'Expense'].includes(t), // PDF s8 (Expense: Yes): complimentary food and complimentary drinks need approval
  approverRoles: ['general_manager', 'hotel_owner'],
  thresholds: [], // TBC Q41: [{ minAmount, approverRoles }] - not invented
}]));

const ROOM_STATUSES = ['Available', 'Reserved', 'Occupied', 'Vacant & Clean', 'Vacant & Dirty', 'Cleaning in Progress',
  'Inspection Pending', 'Maintenance Required', 'Out of Order', 'Blocked'];
const SELLABLE_STATUSES = ['Available', 'Reserved', 'Occupied', 'Vacant & Clean', 'Vacant & Dirty', 'Cleaning in Progress', 'Inspection Pending'];
// PDF Module 10.1: the ten issue categories (fixed by the PDF).
const MAINTENANCE_CATEGORIES = ['Electrical', 'Plumbing', 'Air conditioning', 'Television', 'Wi-Fi', 'Furniture', 'Door lock', 'Lift', 'Kitchen equipment', 'Fire-safety equipment'];
const RATE_PLAN_TYPES = ['Room Only', 'Room with Breakfast', 'Corporate Rate', 'Travel Agent Rate', 'Group Booking Rate', 'Long Stay Rate', 'Special Package'];

const SECURITY_GRANTS = { hotel_owner: ['view', 'record', 'manage'], general_manager: ['view', 'record', 'manage'], security_supervisor: ['view', 'record', 'manage'], security_staff: ['view', 'record'] };
DEFAULT_ROLES.forEach((r) => { if (SECURITY_GRANTS[r.key]) r.permissions = [...new Set([...r.permissions, ...SECURITY_GRANTS[r.key].map((a) => `security.${a}`)])]; });
DEFAULT_ROLES.forEach((r) => { if (['hotel_owner', 'general_manager', 'receptionist'].includes(r.key)) r.permissions = [...new Set([...r.permissions, 'transport.view', 'transport.manage'])]; });
DEFAULT_ROLES.forEach((r) => { if (['hotel_owner', 'general_manager', 'banquet_manager'].includes(r.key)) r.permissions = [...new Set([...r.permissions, 'event.view', 'event.manage'])]; });
DEFAULT_ROLES.forEach((r) => { const a = { hotel_owner: ['view', 'manage', 'approve'], general_manager: ['view', 'manage', 'approve'], sales_manager: ['view', 'manage'] }[r.key]; if (a) r.permissions = [...new Set([...r.permissions, ...a.map((x) => `sales.${x}`)])]; });
const LOSTFOUND_MANAGE = ['hotel_owner', 'general_manager', 'receptionist', 'housekeeping_manager', 'security_supervisor', 'security_staff'];
DEFAULT_ROLES.forEach((r) => { r.permissions = [...new Set([...r.permissions, 'lostfound.report', ...(LOSTFOUND_MANAGE.includes(r.key) ? ['lostfound.manage'] : []), ...(['hotel_owner', 'general_manager', 'security_supervisor'].includes(r.key) ? ['lostfound.approve'] : [])])]; });
const LAUNDRY_GRANTS = { hotel_owner: ['view', 'manage', 'configure'], general_manager: ['view', 'manage', 'configure'], housekeeping_manager: ['view', 'manage', 'configure'], housekeeping_staff: ['view', 'manage'], receptionist: ['view', 'manage'] };
DEFAULT_ROLES.forEach((r) => { if (LAUNDRY_GRANTS[r.key]) r.permissions = [...new Set([...r.permissions, ...LAUNDRY_GRANTS[r.key].map((a) => `laundry.${a}`)])]; });
module.exports = { LAUNDRY_GRANTS, SECURITY_GRANTS, PURCHASE_APPROVERS, PERMISSIONS, ALL, DEFAULT_ROLES, DEPARTMENTS, MODULE_DEPARTMENT, MODULE_EXTRA_DEPARTMENTS,
  APPROVAL_TYPES, DEFAULT_APPROVAL_RULES, ROOM_STATUSES, SELLABLE_STATUSES, RATE_PLAN_TYPES, MAINTENANCE_CATEGORIES };
