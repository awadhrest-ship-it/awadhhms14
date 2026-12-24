import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, BedDouble, CalendarCheck, ClipboardList, LayoutDashboard, LogOut, Menu, MessageSquareWarning, ReceiptText, ScrollText, Search, Settings, ShieldCheck, Users, UserCog, KeyRound, Building2, X, ArrowLeftRight, Boxes, Package, Warehouse, ArrowRightLeft, ClipboardCheck, Siren, SprayCan, ListChecks, BadgeCheck, Droplets, FileWarning, Gauge, SlidersHorizontal } from 'lucide-react';
import { Wrench, Cpu, CalendarClock, HardHat, Moon } from 'lucide-react';
import { UserRound, CalendarDays, CalendarOff, Hourglass, Wallet, TrendingUp, TriangleAlert, GraduationCap, DoorOpen, Fingerprint, FileBarChart, Clock3, UsersRound, CalendarRange } from 'lucide-react';
import { UtensilsCrossed, Armchair, BookOpen, ShoppingCart, Receipt, FileCheck2, ChefHat, MonitorPlay, FlaskConical, Trash2 } from 'lucide-react';
import { Wine, GlassWater, Gift, Timer, BarChart3 } from 'lucide-react';
import { ShoppingBasket, Landmark, Building, Scale, Truck, PackageX, Undo2, Banknote } from 'lucide-react';
import { useAuth } from '../store/auth';
import api from '../services/api';
import { Avatar, Badge, cx } from '../components/ui';
import { SEVERITY_TONE } from '../utils/constants';
import { fmtDateTime } from '../utils/format';

const NAV = [
  { group: null, items: [{ to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perm: ['dashboard.owner', 'dashboard.frontoffice'] }] },
  { group: 'Front Office', items: [
    { to: '/rooms', label: 'Rooms', icon: BedDouble, perm: ['rooms.view'] },
    { to: '/reservations', label: 'Reservations', icon: CalendarCheck, perm: ['reservations.view'] },
    { to: '/guests', label: 'Guests', icon: Users, perm: ['guests.view'] },
    { to: '/check-in', label: 'Check-in / out', icon: ArrowLeftRight, perm: ['reservations.checkin', 'reservations.checkout'], match: ['/check-in', '/check-out'] },
    { to: '/bills', label: 'Guest bills', icon: ReceiptText, perm: ['bills.view'] },
    { to: '/complaints', label: 'Complaints', icon: MessageSquareWarning, perm: ['complaints.view'] },
  ] },
  { group: 'Maintenance', items: [
    { to: '/laundry', label: 'Laundry', icon: ClipboardList, perm: ['laundry.view'] },
    { to: '/security', label: 'Security', icon: ClipboardList, perm: ['security.view'] },
    { to: '/transport', label: 'Transport', icon: ClipboardList, perm: ['transport.view'] },
    { to: '/events', label: 'Events', icon: ClipboardList, perm: ['event.view'] },
    { to: '/sales/corporate', label: 'Corporate Sales', icon: ClipboardList, perm: ['sales.view'] },
    { to: '/sales/agents', label: 'Travel Agents', icon: ClipboardList, perm: ['sales.view'] },
    { to: '/lost-found', label: 'Lost & Found', icon: ClipboardList, perm: ['lostfound.report'] },
    { to: '/operations-reports', label: 'Operations Reports', icon: ClipboardList, perm: ['event.view', 'laundry.view', 'security.view', 'visitor.view', 'lostfound.manage', 'transport.view'] },
    { to: '/visitors', label: 'Visitors', icon: ClipboardList, perm: ['visitor.view', 'visitor.manage'] },
    { to: '/banquet/calendar', label: 'Banquet Calendar', icon: ClipboardList, perm: ['banquet.view'] },
    { to: '/banquet/enquiries', label: 'Enquiries', icon: ClipboardList, perm: ['banquet.view'] },
    { to: '/banquet', label: 'Banquet', icon: ClipboardList, perm: ['banquet.view'], exact: true },
    { to: '/maintenance/my-work', label: 'My repairs', icon: HardHat, perm: ['maintenance.repair.update'] },
    { to: '/maintenance', label: 'Maintenance', icon: Wrench, perm: ['maintenance.reports.view', 'maintenance.issue.viewAll', 'maintenance.issue.assign', 'maintenance.repair.verify', 'maintenance.issue.view', 'maintenance.issue.create'], exact: true },
    { to: '/maintenance/issues', label: 'Issues', icon: ClipboardList, perm: ['maintenance.issue.view', 'maintenance.issue.viewAll', 'maintenance.issue.assign', 'maintenance.repair.verify', 'maintenance.reports.view'] },
    { to: '/maintenance/equipment', label: 'Equipment', icon: Cpu, perm: ['maintenance.equipment.view', 'maintenance.equipment.manage'] },
    { to: '/maintenance/schedules', label: 'Preventive', icon: CalendarClock, perm: ['maintenance.schedule.view', 'maintenance.schedule.manage'] },
    { to: '/maintenance/settings', label: 'Maintenance settings', icon: SlidersHorizontal, perm: ['maintenance.configure'] },
  ] },
  { group: 'Night Audit', items: [
    { to: '/night-audit', label: 'Night audit', icon: Moon, perm: ['nightaudit.view'], exact: true },
    { to: '/night-audit/room-charges', label: 'Room charges', icon: BedDouble, perm: ['nightaudit.view'] },
    { to: '/night-audit/occupancy', label: 'Occupancy check', icon: ShieldCheck, perm: ['nightaudit.view'] },
    { to: '/night-audit/cashier', label: 'Cashier check', icon: Wallet, perm: ['nightaudit.cashier.view'] },
    { to: '/night-audit/payments', label: 'Payment check', icon: ReceiptText, perm: ['nightaudit.payments.view'] },
    { to: '/night-audit/closings', label: 'Department closings', icon: ClipboardList, perm: ['nightaudit.closings.view'] },
    { to: '/night-audit/report', label: 'Daily report', icon: ScrollText, perm: ['nightaudit.report.generate', 'nightaudit.history.view'] },
    { to: '/night-audit/history', label: 'Audit history', icon: CalendarClock, perm: ['nightaudit.history.view'] },
    { to: '/night-audit/settings', label: 'Night audit settings', icon: Settings, perm: ['nightaudit.configure'] },
  ] },
  { group: 'Finance', items: [
    { to: '/finance', label: 'Finance dashboard', icon: Wallet, perm: ['finance.overview.view'], exact: true },
    { to: '/finance/revenue', label: 'Revenue', icon: TrendingUp, perm: ['finance.revenue.view'] },
    { to: '/finance/payments', label: 'Payments & pending', icon: ReceiptText, perm: ['finance.payments.view'] },
    { to: '/finance/refunds', label: 'Refunds', icon: ArrowLeftRight, perm: ['finance.refund.view'] },
    { to: '/finance/expenses', label: 'Expenses', icon: ReceiptText, perm: ['finance.expense.view', 'finance.expense.create'] },
    { to: '/finance/vendors', label: 'Vendor payables', icon: ScrollText, perm: ['finance.vendor.view'] },
    { to: '/finance/budgets', label: 'Budget utilisation', icon: TrendingUp, perm: ['finance.budget.view'] },
    { to: '/finance/cash', label: 'Cash & cashier closing', icon: Wallet, perm: ['finance.cash.shift.open', 'finance.cash.shift.manage', 'finance.cash.report.view'] },
    { to: '/finance/receivables', label: 'Corporate & agent dues', icon: Building2, perm: ['finance.receivables.view'] },
    { to: '/finance/bank', label: 'Bank reconciliation', icon: ShieldCheck, perm: ['finance.bank.view'] },
    { to: '/finance/gst', label: 'GST report', icon: ScrollText, perm: ['finance.gst.view'] },
    { to: '/finance/pnl', label: 'Profit & loss', icon: TrendingUp, perm: ['finance.pnl.view'] },
    { to: '/finance/settings', label: 'Finance settings', icon: Settings, perm: ['finance.settings.manage'] },
  ] },
  { group: 'Staff', items: [
    { to: '/staff/my', label: 'My space', icon: UserRound, perm: ['staff.self.view'] },
    { to: '/staff/my-tasks', label: 'My tasks', icon: ClipboardCheck, perm: ['staff.task.work'] },
    { to: '/staff', label: 'Staff dashboard', icon: LayoutDashboard, perm: ['staff.dashboard.view'] },
    { to: '/staff/employees', label: 'Employees', icon: UsersRound, perm: ['staff.employee.view'] },
    { to: '/staff/shifts', label: 'Shifts', icon: CalendarRange, perm: ['staff.shift.view', 'staff.shift.manage'] },
    { to: '/staff/attendance', label: 'Attendance', icon: Clock3, perm: ['staff.attendance.view'] },
    { to: '/staff/leave', label: 'Leave', icon: CalendarDays, perm: ['staff.leave.view', 'staff.leave.decide'] },
    { to: '/staff/weekly-off', label: 'Weekly off', icon: CalendarOff, perm: ['staff.weeklyoff.view'] },
    { to: '/staff/overtime', label: 'Overtime', icon: Hourglass, perm: ['staff.overtime.view'] },
    { to: '/staff/tasks', label: 'Tasks', icon: ListChecks, perm: ['staff.task.view', 'staff.task.assign'] },
    { to: '/staff/performance', label: 'Performance', icon: TrendingUp, perm: ['staff.performance.view'] },
    { to: '/staff/warnings', label: 'Warnings', icon: TriangleAlert, perm: ['staff.warning.view'] },
    { to: '/staff/training', label: 'Training', icon: GraduationCap, perm: ['staff.training.view'] },
    { to: '/staff/resignations', label: 'Resignations', icon: DoorOpen, perm: ['staff.resignation.view'] },
    { to: '/staff/salary', label: 'Salary information', icon: Wallet, perm: ['staff.salary.view'] },
    { to: '/staff/biometric', label: 'Biometric / devices', icon: Fingerprint, perm: ['staff.attendance.import', 'staff.biometric.manage'] },
    { to: '/staff/reports', label: 'Staff reports', icon: FileBarChart, perm: ['staff.reports.view', 'staff.salary.report'] },
    { to: '/staff/settings', label: 'Staff settings', icon: SlidersHorizontal, perm: ['staff.configure'] },
  ] },
  { group: 'Housekeeping', items: [
    { to: '/housekeeping/my-tasks', label: 'My tasks', icon: ListChecks, perm: ['housekeeping.work'] },
    { to: '/housekeeping', label: 'Task board', icon: SprayCan, perm: ['housekeeping.view'], exact: true },
    { to: '/housekeeping/inspections', label: 'Inspections', icon: BadgeCheck, perm: ['housekeeping.inspect', 'housekeeping.view'] },
    { to: '/housekeeping/supplies', label: 'Linen & supplies', icon: Droplets, perm: ['housekeeping.work', 'housekeeping.stock', 'housekeeping.view'] },
    { to: '/housekeeping/reports', label: 'Damage & lost-found', icon: FileWarning, perm: ['housekeeping.work', 'housekeeping.view'] },
    { to: '/housekeeping/performance', label: 'Staff performance', icon: Gauge, perm: ['housekeeping.performance', 'housekeeping.work'] },
    { to: '/housekeeping/settings', label: 'HK settings', icon: SlidersHorizontal, perm: ['housekeeping.configure'] },
  ] },
  { group: 'Inventory & Stores', items: [
    { to: '/inventory', label: 'Overview', icon: Warehouse, perm: ['inventory.view'], exact: true },
    { to: '/inventory/items', label: 'Items', icon: Package, perm: ['inventory.view'] },
    { to: '/inventory/stock', label: 'Department stock', icon: Boxes, perm: ['inventory.view'] },
    { to: '/inventory/movements', label: 'Stock movements', icon: ArrowRightLeft, perm: ['inventory.view'] },
    { to: '/inventory/stocktakes', label: 'Stock count', icon: ClipboardCheck, perm: ['inventory.stocktake', 'inventory.view'] },
    { to: '/inventory/alerts', label: 'Alerts & expiry', icon: Siren, perm: ['inventory.view'] },
    { to: '/inventory/setup', label: 'Units & categories', icon: SlidersHorizontal, perm: ['inventory.view'] },
  ] },
  { group: 'Restaurant', items: [
    { to: '/restaurant', label: 'Overview', icon: UtensilsCrossed, perm: ['restaurant.view'], exact: true },
    { to: '/restaurant/pos', label: 'POS / new order', icon: ShoppingCart, perm: ['restaurant.orders'] },
    { to: '/restaurant/orders', label: 'Orders & kitchen', icon: ChefHat, perm: ['restaurant.view'] },
    { to: '/restaurant/floor', label: 'Tables & reservations', icon: Armchair, perm: ['restaurant.view'] },
    { to: '/restaurant/menu', label: 'Menu', icon: BookOpen, perm: ['restaurant.view'] },
    { to: '/restaurant/bills', label: 'Restaurant bills', icon: Receipt, perm: ['restaurant.view'] },
    { to: '/restaurant/approvals', label: 'Discount approvals', icon: ShieldCheck, perm: ['restaurant.view'] },
    { to: '/restaurant/closing', label: 'Daily closing', icon: FileCheck2, perm: ['restaurant.close'] },
    { to: '/restaurant/settings', label: 'Restaurant settings', icon: SlidersHorizontal, perm: ['restaurant.configure'] },
  ] },
  { group: 'Kitchen', items: [
    { to: '/kitchen', label: 'Kitchen overview', icon: ChefHat, perm: ['kitchen.view'], exact: true },
    { to: '/kitchen/display', label: 'Kitchen display', icon: MonitorPlay, perm: ['kitchen.view'] },
    { to: '/kitchen/recipes', label: 'Recipes & food cost', icon: BookOpen, perm: ['kitchen.recipes.view'] },
    { to: '/kitchen/consumption', label: 'Ingredient consumption', icon: FlaskConical, perm: ['kitchen.consumption.view'] },
    { to: '/kitchen/wastage', label: 'Wastage', icon: Trash2, perm: ['kitchen.wastage.record', 'kitchen.wastage.view'] },
    { to: '/kitchen/prep', label: 'Preparation list', icon: ListChecks, perm: ['kitchen.prep.work', 'kitchen.prep.manage'] },
    { to: '/kitchen/performance', label: 'Chef performance', icon: Gauge, perm: ['kitchen.performance.view'] },
    { to: '/kitchen/settings', label: 'Kitchen settings', icon: SlidersHorizontal, perm: ['kitchen.view'] },
  ] },
  { group: 'Bar', items: [
    { to: '/bar', label: 'Bar overview', icon: Wine, perm: ['bar.view'], exact: true },
    { to: '/bar/orders', label: 'Drink orders', icon: ShoppingCart, perm: ['bar.view'] },
    { to: '/bar/menu', label: 'Bar menu', icon: BookOpen, perm: ['bar.view'] },
    { to: '/bar/inventory', label: 'Bottle & peg stock', icon: GlassWater, perm: ['bar.view'] },
    { to: '/bar/variance', label: 'Stock count & variance', icon: ClipboardCheck, perm: ['bar.variance.view', 'bar.variance.record'] },
    { to: '/bar/complimentary', label: 'Complimentary drinks', icon: Gift, perm: ['bar.comp.view', 'bar.comp.request', 'bar.comp.issue'] },
    { to: '/bar/losses', label: 'Wastage & breakage', icon: Trash2, perm: ['bar.loss.view', 'bar.loss.record'] },
    { to: '/bar/shifts', label: 'Shifts', icon: Timer, perm: ['bar.shift.work', 'bar.shift.manage'] },
    { to: '/bar/reports', label: 'Bar reports', icon: BarChart3, perm: ['bar.reports', 'bar.shift.work'] },
    { to: '/bar/settings', label: 'Bar settings', icon: SlidersHorizontal, perm: ['bar.view'] },
  ] },
  { group: 'Purchase', items: [
    { to: '/purchase', label: 'Purchase overview', icon: ShoppingBasket, perm: ['purchase.view'], exact: true },
    { to: '/purchase/requests', label: 'Purchase requests', icon: ClipboardList, perm: ['purchase.view'] },
    { to: '/purchase/budgets', label: 'Department budgets', icon: Landmark, perm: ['purchase.view'] },
    { to: '/purchase/vendors', label: 'Vendors', icon: Building, perm: ['purchase.viewAll'] },
    { to: '/purchase/quotations', label: 'Quotations', icon: Scale, perm: ['purchase.viewAll'] },
    { to: '/purchase/orders', label: 'Purchase orders', icon: ShoppingCart, perm: ['purchase.viewAll'] },
    { to: '/purchase/receipts', label: 'Goods received', icon: Truck, perm: ['purchase.viewAll'] },
    { to: '/purchase/rejected', label: 'Rejected goods', icon: PackageX, perm: ['purchase.viewAll'] },
    { to: '/purchase/returns', label: 'Purchase returns', icon: Undo2, perm: ['purchase.viewAll'] },
    { to: '/purchase/invoices', label: 'Vendor invoices', icon: ReceiptText, perm: ['purchase.viewAll'] },
    { to: '/purchase/payments', label: 'Vendor payments', icon: Banknote, perm: ['purchase.viewAll'] },
    { to: '/purchase/reports', label: 'Purchase reports', icon: BarChart3, perm: ['purchase.reports'] },
    { to: '/purchase/settings', label: 'Purchase settings', icon: SlidersHorizontal, perm: ['purchase.view'] },
  ] },
  { group: 'Management', items: [
    { to: '/approvals', label: 'Approvals', icon: ShieldCheck, perm: ['approvals.view'], badge: 'approvals' },
    { to: '/audit-log', label: 'Audit log', icon: ScrollText, perm: ['audit.view'] },
  ] },
  { group: 'Settings', items: [
    { to: '/settings/users', label: 'Users', icon: UserCog, perm: ['users.view'] },
    { to: '/settings/roles', label: 'Roles & permissions', icon: KeyRound, perm: ['roles.view'] },
    { to: '/settings/property', label: 'Property & rules', icon: Building2, perm: ['property.view', 'property.edit'] },
  ] },
];

const TITLES = [['/staff/employees/new', 'New employee'], ['/staff/employees', 'Employees'], ['/staff/my-tasks', 'My tasks'], ['/staff/my', 'My space'], ['/staff/shifts', 'Shifts'], ['/staff/attendance', 'Attendance'], ['/staff/leave', 'Leave'], ['/staff/weekly-off', 'Weekly off'], ['/staff/overtime', 'Overtime'], ['/staff/tasks', 'Tasks'], ['/staff/performance', 'Performance'], ['/staff/warnings', 'Warnings'], ['/staff/training', 'Training'], ['/staff/resignations', 'Resignations'], ['/staff/salary', 'Salary information'], ['/staff/biometric', 'Biometric & devices'], ['/staff/reports', 'Staff reports'], ['/staff/settings', 'Staff settings'], ['/staff', 'Employee & Staff'], ['/maintenance/issues/new', 'Report issue'], ['/maintenance/issues', 'Maintenance issues'], ['/maintenance/my-work', 'My repairs'], ['/maintenance/equipment', 'Equipment'], ['/maintenance/schedules', 'Preventive maintenance'], ['/maintenance/settings', 'Maintenance settings'], ['/maintenance', 'Maintenance'], ['/bar/orders', 'Drink orders'], ['/bar/menu', 'Bar menu'], ['/bar/inventory', 'Bottle & peg stock'], ['/bar/variance', 'Stock count & variance'], ['/bar/complimentary', 'Complimentary drinks'], ['/bar/losses', 'Bar wastage & breakage'], ['/bar/shifts', 'Bartender shifts'], ['/bar/reports', 'Bar reports'], ['/bar/settings', 'Bar settings'], ['/bar', 'Bar'], ['/kitchen/display', 'Kitchen display'], ['/kitchen/recipes', 'Recipes & food cost'], ['/kitchen/consumption', 'Ingredient consumption'], ['/kitchen/wastage', 'Kitchen wastage'], ['/kitchen/prep', 'Preparation list'], ['/kitchen/performance', 'Chef performance'], ['/kitchen/settings', 'Kitchen settings'], ['/kitchen', 'Kitchen'], ['/restaurant/pos', 'Point of sale'], ['/restaurant/orders', 'Orders & kitchen'], ['/restaurant/floor', 'Tables & reservations'], ['/restaurant/menu', 'Menu'], ['/restaurant/bills', 'Restaurant bills'], ['/restaurant/approvals', 'Discount approvals'], ['/restaurant/closing', 'Daily closing'], ['/restaurant/settings', 'Restaurant settings'], ['/restaurant', 'Restaurant'], ['/dashboard', 'Dashboard'], ['/rooms', 'Rooms'], ['/reservations/new', 'New reservation'], ['/reservations', 'Reservations'], ['/guests', 'Guests'], ['/check-in', 'Check-in / out'], ['/check-out', 'Check-in / out'], ['/bills', 'Guest bills'], ['/complaints', 'Complaints'], ['/approvals', 'Approvals'], ['/audit-log', 'Audit log'], ['/settings/users', 'Users'], ['/settings/roles', 'Roles & permissions'], ['/settings/property', 'Property & rules'], ['/housekeeping/my-tasks', 'My tasks'], ['/housekeeping/tasks', 'Housekeeping task'], ['/housekeeping/inspections', 'Inspections'], ['/housekeeping/supplies', 'Linen & supplies'], ['/housekeeping/reports', 'Damage & lost-found'], ['/housekeeping/performance', 'Staff performance'], ['/housekeeping/settings', 'Housekeeping settings'], ['/housekeeping', 'Housekeeping board'], ['/inventory/items', 'Inventory items'], ['/inventory/stock', 'Department stock'], ['/inventory/movements', 'Stock movements'], ['/inventory/stocktakes', 'Stock count'], ['/inventory/alerts', 'Alerts & expiry'], ['/inventory/setup', 'Units & categories'], ['/inventory', 'Inventory & Stores']];

function Sidebar({ onNavigate, pending }) {
  const user = useAuth((s) => s.user);
  const visible = NAV.map((g) => ({ ...g, items: g.items.filter((i) => (i.perm || []).some((p) => (user?.permissions || []).includes(p))) })).filter((g) => g.items.length);
  return (
    <nav className="flex h-full flex-col bg-navy-900 text-slate-300" aria-label="Main">
      <div className="px-5 pb-4 pt-6" style={{ paddingTop: 'max(1.5rem, var(--safe-top))' }}>
        <p className="text-base font-extrabold tracking-wide text-white">AWADH PALACE</p>
        <p className="text-xs text-slate-400">Hotel Management</p>
      </div>
      <div className="scroll-thin flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {visible.map((g, gi) => (
          <div key={gi}>
            {g.group && <p className="mb-1 px-3 text-[10px] font-bold uppercase tracking-wider text-slate-500">{g.group}</p>}
            {g.items.map((it) => (
              <NavLink key={it.to} to={it.to} end={it.exact} onClick={onNavigate}
                className={({ isActive }) => cx('mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition', (isActive || it.match?.some((m) => location.pathname.startsWith(m))) ? 'bg-brand-600 text-white shadow' : 'hover:bg-white/5 hover:text-white')}>
                <it.icon size={17} /><span className="flex-1">{it.label}</span>
                {it.badge === 'approvals' && pending > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-navy-900">{pending}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </div>
      <p className="px-5 py-3 text-[10px] text-slate-500" style={{ paddingBottom: 'max(0.75rem, var(--safe-bottom))' }}>Phases 1–13 · Core, Rooms, Front Desk, Inventory, Housekeeping, Restaurant, Kitchen, Bar, Purchase, Maintenance, Staff, Finance, Night Audit</p>
    </nav>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false); const [data, setData] = useState({ data: [], unread: 0 }); const nav = useNavigate(); const ref = useRef();
  const load = async () => { try { const { data: d } = await api.get('/notifications'); setData(d); } catch { /* ignore */ } };
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  useEffect(() => { const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const click = async (n) => { setOpen(false); if (!n.read) { await api.post(`/notifications/${n._id}/read`); load(); } if (n.link) nav(n.link); };
  const readAll = async () => { await api.post('/notifications/read-all'); load(); };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => { setOpen(!open); if (!open) load(); }} aria-label={`Notifications, ${data.unread} unread`} className="relative rounded-full p-2 text-slate-500 hover:bg-slate-100">
        <Bell size={19} />{data.unread > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold text-white">{data.unread}</span>}
      </button>
      {open && (
        <div className="anim-fade fixed inset-x-3 top-16 z-40 rounded-xl border border-slate-200 bg-white shadow-pop sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3"><p className="text-sm font-bold">Notifications</p>{data.unread > 0 && <button onClick={readAll} className="text-xs font-semibold text-brand-700">Mark all read</button>}</div>
          <ul className="scroll-thin max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {data.data.length === 0 && <li className="px-4 py-8 text-center text-sm text-slate-500">You're all caught up.</li>}
            {data.data.map((n) => (
              <li key={n._id}><button onClick={() => click(n)} className={cx('flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50', !n.read && 'bg-brand-50/50')}>
                <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-transparent' : 'bg-brand-600')} />
                <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="truncate text-sm font-semibold text-slate-800">{n.title}</span><Badge tone={SEVERITY_TONE[n.severity]}>{n.severity}</Badge></span>
                  <span className="mt-0.5 block truncate text-xs text-slate-500">{n.message}</span><span className="text-[10px] text-slate-400">{fmtDateTime(n.createdAt)}</span></span>
              </button></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SearchBox() {
  const [q, setQ] = useState(''); const nav = useNavigate(); const can = useAuth((s) => s.can);
  const go = (e) => { e.preventDefault(); if (!q.trim()) return; const t = q.trim();
    if (/^\d{3}$/.test(t) && can('rooms.view')) nav(`/rooms?q=${t}`);
    else if (/^RES-/i.test(t) && can('reservations.view')) nav(`/reservations?q=${t}`);
    else if (can('guests.view')) nav(`/guests?q=${encodeURIComponent(t)}`);
    else if (can('rooms.view')) nav(`/rooms?q=${encodeURIComponent(t)}`);
    setQ(''); };
  return <form onSubmit={go} className="relative hidden w-full max-w-sm sm:block" role="search"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} className="input !rounded-full !bg-slate-100 !pl-9" placeholder="Search guest, phone, room, booking #…" aria-label="Global search" /></form>;
}

export default function AppLayout() {
  const user = useAuth((s) => s.user); const logout = useAuth((s) => s.logout); const nav = useNavigate(); const loc = useLocation();
  const [drawer, setDrawer] = useState(false); const [menu, setMenu] = useState(false); const [pending, setPending] = useState(0); const mref = useRef();
  useEffect(() => { setDrawer(false); window.scrollTo(0, 0); }, [loc.pathname]);
  useEffect(() => { if (!user.permissions.includes('approvals.view')) return undefined; const f = () => api.get('/approvals', { params: { status: 'Pending' } }).then((r) => setPending(r.data.data.length)).catch(() => {}); f(); const t = setInterval(f, 30000); return () => clearInterval(t); }, [user, loc.pathname]);
  useEffect(() => { const h = (e) => mref.current && !mref.current.contains(e.target) && setMenu(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const title = (TITLES.find(([p]) => loc.pathname.startsWith(p)) || ['', 'Awadh Palace'])[1];
  return (
    <div className="flex h-full bg-surface">
      <aside className="hidden w-60 shrink-0 lg:block"><div className="fixed inset-y-0 w-60"><Sidebar pending={pending} /></div></aside>
      {drawer && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-slate-900/50 anim-fade" onClick={() => setDrawer(false)} /><div className="anim-slide absolute inset-y-0 left-0 w-72"><Sidebar pending={pending} onNavigate={() => setDrawer(false)} /><button onClick={() => setDrawer(false)} aria-label="Close menu" className="absolute right-3 top-4 text-slate-400"><X size={20} /></button></div></div>}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6" style={{ paddingTop: 'var(--safe-top)', minHeight: 'calc(3.75rem + var(--safe-top))' }}>
          <button onClick={() => setDrawer(true)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="Open menu"><Menu size={20} /></button>
          <h2 className="hidden shrink-0 text-base font-bold text-slate-900 sm:block lg:hidden xl:block">{title}</h2>
          <div className="flex flex-1 justify-center sm:justify-start sm:pl-4"><SearchBox /><span className="text-base font-bold sm:hidden">{title}</span></div>
          <Notifications />
          <div className="relative" ref={mref}>
            <button onClick={() => setMenu(!menu)} className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 hover:bg-slate-100" aria-haspopup="menu">
              <Avatar name={user.name} size={32} />
              <span className="hidden text-left leading-tight md:block"><span className="block text-sm font-semibold text-slate-800">{user.name}</span><span className="block text-[11px] text-slate-500">{user.role.name}</span></span>
            </button>
            {menu && <div className="anim-fade absolute right-0 top-11 z-40 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop" role="menu">
              <div className="border-b border-slate-100 px-3 py-2"><p className="text-sm font-semibold">{user.name}</p><p className="text-xs text-slate-500">{user.role.name} · {user.department}</p><p className="truncate text-[11px] text-slate-400">{user.email}</p></div>
              <button role="menuitem" onClick={async () => { await logout(); nav('/login'); }} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50"><LogOut size={15} />Sign out</button>
            </div>}
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6 sm:py-6" style={{ paddingBottom: 'max(1.5rem, var(--safe-bottom))' }}><Outlet /></main>
      </div>
    </div>
  );
}