import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import AppLayout from './layouts/AppLayout';
import { Toaster } from './components/feedback';
import { Loading } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Rooms from './pages/Rooms';
import Reservations from './pages/Reservations';
import ReservationNew from './pages/ReservationNew';
import ReservationDetail from './pages/ReservationDetail';
import Guests from './pages/Guests';
import GuestProfile from './pages/GuestProfile';
import CheckInOut from './pages/CheckInOut';
import { Bills, BillDetail } from './pages/Bills';
import Complaints from './pages/Complaints';
import Approvals from './pages/Approvals';
import AuditLog from './pages/AuditLog';
import { UsersPage, RolesPage, PropertyPage } from './pages/Settings';
import { Forbidden, NotFound } from './pages/Misc';
import InvOverview from './pages/inventory/Overview';
import InvItems from './pages/inventory/Items';
import InvStock from './pages/inventory/Stock';
import InvMovements from './pages/inventory/Movements';
import InvStocktakes from './pages/inventory/Stocktakes';
import InvAlerts from './pages/inventory/Alerts';
import InvSetup from './pages/inventory/Setup';
import Visitors from './pages/Visitors';
import BanquetEnquiries from './pages/BanquetEnquiries';
import BanquetEventOrder from './pages/BanquetEventOrder';
import Laundry from './pages/Laundry';
import Security from './pages/Security';
import Transport from './pages/Transport';
import Events from './pages/Events';
import Sales from './pages/Sales';
import LostFound from './pages/LostFound';
import BanquetCalendar from './pages/BanquetCalendar';
import OperationsReports from './pages/OperationsReports';
import BanquetQuotation from './pages/BanquetQuotation';
import Banquet from './pages/Banquet';
import MntDashboard from './pages/maintenance/Dashboard';
import MntIssues from './pages/maintenance/Issues';
import MntIssueNew from './pages/maintenance/IssueNew';
import MntIssueDetail from './pages/maintenance/IssueDetail';
import MntMyWork from './pages/maintenance/MyWork';
import MntEquipment from './pages/maintenance/Equipment';
import MntEquipmentDetail from './pages/maintenance/EquipmentDetail';
import MntSchedules from './pages/maintenance/Schedules';
import MntScheduleDetail from './pages/maintenance/ScheduleDetail';
import MntSettings from './pages/maintenance/Settings';
import StaffDashboard from './pages/staff/Dashboard';
import StaffEmployees from './pages/staff/Employees';
import StaffEmployeeForm from './pages/staff/EmployeeForm';
import StaffEmployeeProfile from './pages/staff/EmployeeProfile';
import StaffShifts from './pages/staff/Shifts';
import StaffAttendance from './pages/staff/Attendance';
import StaffLeave from './pages/staff/Leave';
import StaffWeeklyOffs from './pages/staff/WeeklyOffs';
import StaffOvertime from './pages/staff/Overtime';
import StaffSalary from './pages/staff/Salary';
import StaffPerformance from './pages/staff/Performance';
import StaffWarnings from './pages/staff/Warnings';
import StaffTraining from './pages/staff/Training';
import StaffResignations from './pages/staff/Resignations';
import StaffTasks from './pages/staff/Tasks';
import StaffTaskDetail from './pages/staff/TaskDetail';
import StaffMyTasks from './pages/staff/MyTasks';
import StaffMyStaff from './pages/staff/MyStaff';
import StaffBiometric from './pages/staff/Biometric';
import StaffReports from './pages/staff/Reports';
import StaffSettings from './pages/staff/Settings';
import HkBoard from './pages/housekeeping/Board';
import HkMyTasks from './pages/housekeeping/MyTasks';
import HkTaskDetail from './pages/housekeeping/TaskDetail';
import HkInspections from './pages/housekeeping/Inspections';
import HkSupplies from './pages/housekeeping/Supplies';
import HkReports from './pages/housekeeping/Reports';
import HkPerformance from './pages/housekeeping/Performance';
import HkSettings from './pages/housekeeping/Settings';
import RestOverview from './pages/restaurant/Overview';
import RestPos from './pages/restaurant/Pos';
import RestOrders from './pages/restaurant/Orders';
import RestFloor from './pages/restaurant/Floor';
import RestMenu from './pages/restaurant/Menu';
import { RestaurantBills as RestBills, RestaurantBillDetail as RestBillDetail, RestaurantApprovals as RestApprovals } from './pages/restaurant/Bills';
import RestClosing from './pages/restaurant/Closing';
import RestSettings from './pages/restaurant/Settings';
import KitchenOverview from './pages/kitchen/Overview';
import KitchenDisplay from './pages/kitchen/Display';
import KitchenRecipes from './pages/kitchen/Recipes';
import KitchenRecipeEditor from './pages/kitchen/RecipeEditor';
import KitchenConsumption from './pages/kitchen/Consumption';
import KitchenWastage from './pages/kitchen/Wastage';
import KitchenPrep from './pages/kitchen/Prep';
import KitchenPerformance from './pages/kitchen/Performance';
import KitchenSettings from './pages/kitchen/Settings';
import BarOverview from './pages/bar/Overview';
import BarMenu from './pages/bar/Menu';
import BarOrders from './pages/bar/Orders';
import BarInventory from './pages/bar/Inventory';
import BarVariance from './pages/bar/Variance';
import BarComplimentary from './pages/bar/Complimentary';
import BarLosses from './pages/bar/Losses';
import BarShifts from './pages/bar/Shifts';
import BarReports from './pages/bar/Reports';
import BarSettings from './pages/bar/Settings';
import NaAudit from './pages/nightaudit/Audit';
import { RoomCharges as NaRoomCharges, Occupancy as NaOccupancy, Cashier as NaCashier, Payments as NaPayments, Closings as NaClosings } from './pages/nightaudit/Verify';
import { Report as NaReport, History as NaHistory } from './pages/nightaudit/Reports';
import NaSettings from './pages/nightaudit/Settings';
import FinDashboard from './pages/finance/Dashboard';
import FinRevenue from './pages/finance/Revenue';
import FinPayments from './pages/finance/Payments';
import FinRefunds from './pages/finance/Refunds';
import FinExpenses from './pages/finance/Expenses';
import FinVendors from './pages/finance/Vendors';
import FinBudgets from './pages/finance/Budgets';
import FinCash from './pages/finance/Cash';
import FinReceivables from './pages/finance/Receivables';
import FinBank from './pages/finance/Bank';
import FinGst from './pages/finance/Gst';
import FinPnl from './pages/finance/Pnl';
import FinSettings from './pages/finance/Settings';
import PurchaseOverview from './pages/purchase/Overview';
import PurchaseRequests from './pages/purchase/Requests';
import PurchaseRequestEditor from './pages/purchase/RequestEditor';
import PurchaseRequestDetail from './pages/purchase/RequestDetail';
import PurchaseBudgets from './pages/purchase/Budgets';
import PurchaseVendors from './pages/purchase/Vendors';
import PurchaseVendorDetail from './pages/purchase/VendorDetail';
import PurchaseQuotations from './pages/purchase/Quotations';
import PurchaseComparison from './pages/purchase/Comparison';
import PurchaseOrders from './pages/purchase/Orders';
import PurchaseOrderEditor from './pages/purchase/OrderEditor';
import PurchaseOrderDetail from './pages/purchase/OrderDetail';
import PurchaseReceipts from './pages/purchase/Receipts';
import PurchaseReceiptEditor from './pages/purchase/ReceiptEditor';
import PurchaseReceiptDetail from './pages/purchase/ReceiptDetail';
import PurchaseRejected from './pages/purchase/Rejected';
import PurchaseReturns, { ReturnEditor as PurchaseReturnEditor } from './pages/purchase/Returns';
import PurchaseInvoices from './pages/purchase/Invoices';
import PurchaseInvoiceEditor from './pages/purchase/InvoiceEditor';
import PurchaseInvoiceDetail from './pages/purchase/InvoiceDetail';
import PurchasePayments from './pages/purchase/Payments';
import PurchaseReports from './pages/purchase/Reports';
import PurchaseSettings from './pages/purchase/Settings';

/** Guard: requires login, and (optionally) any of the listed permissions. Backend enforces the same rules. */
const MNT_ANY = ['maintenance.issue.view', 'maintenance.issue.viewAll', 'maintenance.repair.update', 'maintenance.issue.assign', 'maintenance.repair.verify', 'maintenance.reports.view', 'maintenance.issue.create'];
function Guard({ perm, children }) {
  const user = useAuth((s) => s.user);
  if (perm && !perm.some((p) => user.permissions.includes(p))) return <Forbidden />;
  return children;
}
export const homeFor = (user) => {
  const has = (p) => user.permissions.includes(p);
  if (has('dashboard.owner') || has('dashboard.frontoffice')) return '/dashboard';
  if (has('kitchen.view') && !has('restaurant.orders')) return '/kitchen/display';              // kitchen staff land on the kitchen display
  if (has('restaurant.orders') || has('restaurant.kitchen')) return '/restaurant';        // restaurant / kitchen staff land on the restaurant workspace
  if (has('bar.orders') && !has('rooms.view') && !has('restaurant.view')) return '/bar';
  if (has('purchase.view') && !has('rooms.view') && !has('restaurant.view') && !has('inventory.view') && !has('bar.view')) return '/purchase';   // purchasing / requester-only users          // bar staff land on the bar workspace
  if (has('rooms.view')) return '/rooms';
  if (has('maintenance.repair.update') && !has('maintenance.issue.assign') && !has('maintenance.reports.view')) return '/maintenance/my-work';   // technicians land on their own repairs (phone first)
  if (has('housekeeping.work') && !has('housekeeping.view')) return '/housekeeping/my-tasks';   // housekeepers land on their own work list (phone first)
  if (has('housekeeping.view') || has('housekeeping.inspect')) return '/housekeeping';
  if (has('inventory.view')) return '/inventory';
  if (has('restaurant.view')) return '/restaurant';
  if (has('staff.dashboard.view')) return '/staff';          // Phase 11: managers with staff access only
  if (has('staff.task.work')) return '/staff/my-tasks';       // employees whose only access is their own tasks (phone first)
  if (has('staff.self.view')) return '/staff/my';
  return '/profile-none';
};

export default function App() {
  const { user, loading, init } = useAuth();
  useEffect(() => { init(); }, [init]);
  if (loading) return <div className="flex h-full items-center justify-center"><Loading label="Starting…" /></div>;
  return (
    <>
      <Toaster />
      <Routes>
        <Route path="/login" element={user ? <Navigate to={homeFor(user)} replace /> : <Login />} />
        {!user ? <Route path="*" element={<Navigate to="/login" replace />} /> : (
          <Route element={<AppLayout />}>
            <Route index element={<Navigate to={homeFor(user)} replace />} />
            <Route path="dashboard" element={<Guard perm={['dashboard.owner', 'dashboard.frontoffice']}><Dashboard /></Guard>} />
            <Route path="rooms" element={<Guard perm={['rooms.view']}><Rooms /></Guard>} />
            <Route path="rooms/:id" element={<Guard perm={['rooms.view']}><Rooms /></Guard>} />
            <Route path="reservations" element={<Guard perm={['reservations.view']}><Reservations /></Guard>} />
            <Route path="reservations/new" element={<Guard perm={['reservations.create']}><ReservationNew /></Guard>} />
            <Route path="reservations/:id" element={<Guard perm={['reservations.view']}><ReservationDetail /></Guard>} />
            <Route path="guests" element={<Guard perm={['guests.view']}><Guests /></Guard>} />
            <Route path="guests/:id" element={<Guard perm={['guests.view']}><GuestProfile /></Guard>} />
            <Route path="check-in" element={<Guard perm={['reservations.checkin']}><CheckInOut mode="in" /></Guard>} />
            <Route path="check-out" element={<Guard perm={['reservations.checkout']}><CheckInOut mode="out" /></Guard>} />
            <Route path="bills" element={<Guard perm={['bills.view']}><Bills /></Guard>} />
            <Route path="bills/:id" element={<Guard perm={['bills.view']}><BillDetail /></Guard>} />
            <Route path="complaints" element={<Guard perm={['complaints.view']}><Complaints /></Guard>} />
            <Route path="complaints/:id" element={<Guard perm={['complaints.view']}><Complaints /></Guard>} />
            <Route path="inventory" element={<Guard perm={['inventory.view']}><InvOverview /></Guard>} />
            <Route path="inventory/items" element={<Guard perm={['inventory.view']}><InvItems /></Guard>} />
            <Route path="inventory/items/:id" element={<Guard perm={['inventory.view']}><InvItems /></Guard>} />
            <Route path="inventory/stock" element={<Guard perm={['inventory.view']}><InvStock /></Guard>} />
            <Route path="inventory/movements" element={<Guard perm={['inventory.view']}><InvMovements /></Guard>} />
            <Route path="inventory/stocktakes" element={<Guard perm={['inventory.stocktake', 'inventory.view']}><InvStocktakes /></Guard>} />
            <Route path="inventory/stocktakes/:id" element={<Guard perm={['inventory.stocktake', 'inventory.view']}><InvStocktakes /></Guard>} />
            <Route path="inventory/alerts" element={<Guard perm={['inventory.view']}><InvAlerts /></Guard>} />
            <Route path="inventory/setup" element={<Guard perm={['inventory.view']}><InvSetup /></Guard>} />
            <Route path="staff" element={<Guard perm={['staff.dashboard.view']}><StaffDashboard /></Guard>} />
            <Route path="staff/my" element={<Guard perm={['staff.self.view']}><StaffMyStaff /></Guard>} />
            <Route path="staff/my-tasks" element={<Guard perm={['staff.task.work']}><StaffMyTasks /></Guard>} />
            <Route path="staff/employees" element={<Guard perm={['staff.employee.view']}><StaffEmployees /></Guard>} />
            <Route path="staff/employees/new" element={<Guard perm={['staff.employee.create']}><StaffEmployeeForm /></Guard>} />
            <Route path="staff/employees/:id" element={<Guard perm={['staff.employee.view', 'staff.self.view']}><StaffEmployeeProfile /></Guard>} />
            <Route path="staff/employees/:id/edit" element={<Guard perm={['staff.employee.edit']}><StaffEmployeeForm /></Guard>} />
            <Route path="staff/shifts" element={<Guard perm={['staff.shift.view', 'staff.shift.manage']}><StaffShifts /></Guard>} />
            <Route path="staff/attendance" element={<Guard perm={['staff.attendance.view', 'staff.self.view']}><StaffAttendance /></Guard>} />
            <Route path="staff/leave" element={<Guard perm={['staff.leave.view', 'staff.leave.request', 'staff.leave.decide']}><StaffLeave /></Guard>} />
            <Route path="staff/weekly-off" element={<Guard perm={['staff.weeklyoff.view']}><StaffWeeklyOffs /></Guard>} />
            <Route path="staff/overtime" element={<Guard perm={['staff.overtime.view', 'staff.overtime.record']}><StaffOvertime /></Guard>} />
            <Route path="staff/salary" element={<Guard perm={['staff.salary.view']}><StaffSalary /></Guard>} />
            <Route path="staff/performance" element={<Guard perm={['staff.performance.view']}><StaffPerformance /></Guard>} />
            <Route path="staff/warnings" element={<Guard perm={['staff.warning.view', 'staff.self.view']}><StaffWarnings /></Guard>} />
            <Route path="staff/training" element={<Guard perm={['staff.training.view', 'staff.self.view']}><StaffTraining /></Guard>} />
            <Route path="staff/resignations" element={<Guard perm={['staff.resignation.view', 'staff.self.view']}><StaffResignations /></Guard>} />
            <Route path="staff/tasks" element={<Guard perm={['staff.task.view', 'staff.task.assign', 'staff.task.work']}><StaffTasks /></Guard>} />
            <Route path="staff/tasks/:id" element={<Guard perm={['staff.task.view', 'staff.task.assign', 'staff.task.work']}><StaffTaskDetail /></Guard>} />
            <Route path="staff/biometric" element={<Guard perm={['staff.attendance.import', 'staff.biometric.manage']}><StaffBiometric /></Guard>} />
            <Route path="staff/reports" element={<Guard perm={['staff.reports.view', 'staff.salary.report']}><StaffReports /></Guard>} />
            <Route path="staff/settings" element={<Guard perm={['staff.configure']}><StaffSettings /></Guard>} />
            <Route path="visitors" element={<Visitors />} />
            <Route path="banquet/enquiries" element={<Guard perm={['banquet.view']}><BanquetEnquiries /></Guard>} />
            <Route path="banquet/bookings/:id" element={<BanquetEventOrder />} />
            <Route path="laundry" element={<Guard perm={['laundry.view']}><Laundry /></Guard>} />
            <Route path="security" element={<Guard perm={['security.view']}><Security /></Guard>} />
            <Route path="transport" element={<Guard perm={['transport.view']}><Transport /></Guard>} />
            <Route path="events" element={<Guard perm={['event.view']}><Events /></Guard>} />
            <Route path="sales/corporate" element={<Guard perm={['sales.view']}><Sales key="c" type="corporate" /></Guard>} />
            <Route path="sales/agents" element={<Guard perm={['sales.view']}><Sales key="a" type="travel-agent" /></Guard>} />
            <Route path="lost-found" element={<LostFound />} />
            <Route path="banquet/calendar" element={<Guard perm={['banquet.view']}><BanquetCalendar /></Guard>} />
            <Route path="operations-reports" element={<OperationsReports />} />
            <Route path="banquet/enquiries/:id/quotation/:version" element={<Guard perm={['banquet.view']}><BanquetQuotation /></Guard>} />
            <Route path="banquet" element={<Guard perm={['banquet.view']}><Banquet /></Guard>} />
            <Route path="maintenance" element={<Guard perm={MNT_ANY}><MntDashboard /></Guard>} />
            <Route path="maintenance/my-work" element={<Guard perm={['maintenance.repair.update']}><MntMyWork /></Guard>} />
            <Route path="maintenance/issues" element={<Guard perm={MNT_ANY}><MntIssues /></Guard>} />
            <Route path="maintenance/issues/new" element={<Guard perm={['maintenance.issue.create']}><MntIssueNew /></Guard>} />
            <Route path="maintenance/issues/:id" element={<Guard perm={MNT_ANY}><MntIssueDetail /></Guard>} />
            <Route path="maintenance/equipment" element={<Guard perm={['maintenance.equipment.view', 'maintenance.equipment.manage']}><MntEquipment /></Guard>} />
            <Route path="maintenance/equipment/:id" element={<Guard perm={['maintenance.equipment.view', 'maintenance.equipment.manage', 'maintenance.issue.create']}><MntEquipmentDetail /></Guard>} />
            <Route path="maintenance/schedules" element={<Guard perm={['maintenance.schedule.view', 'maintenance.schedule.manage']}><MntSchedules /></Guard>} />
            <Route path="maintenance/schedules/:id" element={<Guard perm={['maintenance.schedule.view', 'maintenance.schedule.manage']}><MntScheduleDetail /></Guard>} />
            <Route path="maintenance/settings" element={<Guard perm={['maintenance.configure', 'maintenance.reports.view']}><MntSettings /></Guard>} />
            <Route path="housekeeping" element={<Guard perm={['housekeeping.view']}><HkBoard /></Guard>} />
            <Route path="housekeeping/my-tasks" element={<Guard perm={['housekeeping.work']}><HkMyTasks /></Guard>} />
            <Route path="housekeeping/tasks/:id" element={<Guard perm={['housekeeping.view', 'housekeeping.work']}><HkTaskDetail /></Guard>} />
            <Route path="housekeeping/inspections" element={<Guard perm={['housekeeping.inspect', 'housekeeping.view']}><HkInspections /></Guard>} />
            <Route path="housekeeping/supplies" element={<Guard perm={['housekeeping.work', 'housekeeping.stock', 'housekeeping.view']}><HkSupplies /></Guard>} />
            <Route path="housekeeping/reports" element={<Guard perm={['housekeeping.work', 'housekeeping.view']}><HkReports /></Guard>} />
            <Route path="housekeeping/performance" element={<Guard perm={['housekeeping.performance', 'housekeeping.work']}><HkPerformance /></Guard>} />
            <Route path="housekeeping/settings" element={<Guard perm={['housekeeping.configure']}><HkSettings /></Guard>} />
            <Route path="restaurant" element={<Guard perm={['restaurant.view']}><RestOverview /></Guard>} />
            <Route path="restaurant/pos" element={<Guard perm={['restaurant.orders']}><RestPos /></Guard>} />
            <Route path="restaurant/orders" element={<Guard perm={['restaurant.view']}><RestOrders /></Guard>} />
            <Route path="restaurant/floor" element={<Guard perm={['restaurant.view']}><RestFloor /></Guard>} />
            <Route path="restaurant/menu" element={<Guard perm={['restaurant.view']}><RestMenu /></Guard>} />
            <Route path="restaurant/bills" element={<Guard perm={['restaurant.view']}><RestBills /></Guard>} />
            <Route path="restaurant/bills/:id" element={<Guard perm={['restaurant.view']}><RestBillDetail /></Guard>} />
            <Route path="restaurant/approvals" element={<Guard perm={['restaurant.view']}><RestApprovals /></Guard>} />
            <Route path="restaurant/closing" element={<Guard perm={['restaurant.close']}><RestClosing /></Guard>} />
            <Route path="restaurant/settings" element={<Guard perm={['restaurant.configure']}><RestSettings /></Guard>} />
            <Route path="kitchen" element={<Guard perm={['kitchen.view']}><KitchenOverview /></Guard>} />
            <Route path="kitchen/display" element={<Guard perm={['kitchen.view']}><KitchenDisplay /></Guard>} />
            <Route path="kitchen/recipes" element={<Guard perm={['kitchen.recipes.view']}><KitchenRecipes /></Guard>} />
            <Route path="kitchen/recipes/:id" element={<Guard perm={['kitchen.recipes.view']}><KitchenRecipeEditor /></Guard>} />
            <Route path="kitchen/consumption" element={<Guard perm={['kitchen.consumption.view']}><KitchenConsumption /></Guard>} />
            <Route path="kitchen/wastage" element={<Guard perm={['kitchen.wastage.record', 'kitchen.wastage.view']}><KitchenWastage /></Guard>} />
            <Route path="kitchen/prep" element={<Guard perm={['kitchen.prep.work', 'kitchen.prep.manage']}><KitchenPrep /></Guard>} />
            <Route path="kitchen/performance" element={<Guard perm={['kitchen.performance.view']}><KitchenPerformance /></Guard>} />
            <Route path="kitchen/settings" element={<Guard perm={['kitchen.view']}><KitchenSettings /></Guard>} />
            <Route path="purchase" element={<Guard perm={['purchase.view']}><PurchaseOverview /></Guard>} />
            <Route path="purchase/requests" element={<Guard perm={['purchase.view']}><PurchaseRequests /></Guard>} />
            <Route path="purchase/requests/new" element={<Guard perm={['purchase.request.create']}><PurchaseRequestEditor /></Guard>} />
            <Route path="purchase/requests/:id" element={<Guard perm={['purchase.view']}><PurchaseRequestDetail /></Guard>} />
            <Route path="purchase/requests/:id/edit" element={<Guard perm={['purchase.request.create']}><PurchaseRequestEditor /></Guard>} />
            <Route path="purchase/requests/:id/compare" element={<Guard perm={['purchase.viewAll']}><PurchaseComparison /></Guard>} />
            <Route path="night-audit" element={<Guard perm={['nightaudit.view']}><NaAudit /></Guard>} />
            <Route path="night-audit/room-charges" element={<Guard perm={['nightaudit.view']}><NaRoomCharges /></Guard>} />
            <Route path="night-audit/occupancy" element={<Guard perm={['nightaudit.view']}><NaOccupancy /></Guard>} />
            <Route path="night-audit/cashier" element={<Guard perm={['nightaudit.cashier.view']}><NaCashier /></Guard>} />
            <Route path="night-audit/payments" element={<Guard perm={['nightaudit.payments.view']}><NaPayments /></Guard>} />
            <Route path="night-audit/closings" element={<Guard perm={['nightaudit.closings.view']}><NaClosings /></Guard>} />
            <Route path="night-audit/report" element={<Guard perm={['nightaudit.report.generate', 'nightaudit.history.view']}><NaReport /></Guard>} />
            <Route path="night-audit/history" element={<Guard perm={['nightaudit.history.view']}><NaHistory /></Guard>} />
            <Route path="night-audit/settings" element={<Guard perm={['nightaudit.configure']}><NaSettings /></Guard>} />
            <Route path="finance" element={<Guard perm={['finance.overview.view']}><FinDashboard /></Guard>} />
            <Route path="finance/revenue" element={<Guard perm={['finance.revenue.view']}><FinRevenue /></Guard>} />
            <Route path="finance/payments" element={<Guard perm={['finance.payments.view']}><FinPayments /></Guard>} />
            <Route path="finance/refunds" element={<Guard perm={['finance.refund.view']}><FinRefunds /></Guard>} />
            <Route path="finance/expenses" element={<Guard perm={['finance.expense.view', 'finance.expense.create']}><FinExpenses /></Guard>} />
            <Route path="finance/vendors" element={<Guard perm={['finance.vendor.view']}><FinVendors /></Guard>} />
            <Route path="finance/budgets" element={<Guard perm={['finance.budget.view']}><FinBudgets /></Guard>} />
            <Route path="finance/cash" element={<Guard perm={['finance.cash.shift.open', 'finance.cash.shift.manage', 'finance.cash.report.view']}><FinCash /></Guard>} />
            <Route path="finance/receivables" element={<Guard perm={['finance.receivables.view']}><FinReceivables /></Guard>} />
            <Route path="finance/bank" element={<Guard perm={['finance.bank.view']}><FinBank /></Guard>} />
            <Route path="finance/gst" element={<Guard perm={['finance.gst.view']}><FinGst /></Guard>} />
            <Route path="finance/pnl" element={<Guard perm={['finance.pnl.view']}><FinPnl /></Guard>} />
            <Route path="finance/settings" element={<Guard perm={['finance.settings.manage']}><FinSettings /></Guard>} />
            <Route path="purchase/budgets" element={<Guard perm={['purchase.view']}><PurchaseBudgets /></Guard>} />
            <Route path="purchase/vendors" element={<Guard perm={['purchase.viewAll']}><PurchaseVendors /></Guard>} />
            <Route path="purchase/vendors/:id" element={<Guard perm={['purchase.viewAll']}><PurchaseVendorDetail /></Guard>} />
            <Route path="purchase/quotations" element={<Guard perm={['purchase.viewAll']}><PurchaseQuotations /></Guard>} />
            <Route path="purchase/orders" element={<Guard perm={['purchase.viewAll']}><PurchaseOrders /></Guard>} />
            <Route path="purchase/orders/new" element={<Guard perm={['purchase.order.manage']}><PurchaseOrderEditor /></Guard>} />
            <Route path="purchase/orders/:id" element={<Guard perm={['purchase.viewAll']}><PurchaseOrderDetail /></Guard>} />
            <Route path="purchase/orders/:id/receive" element={<Guard perm={['purchase.receive']}><PurchaseReceiptEditor /></Guard>} />
            <Route path="purchase/receipts" element={<Guard perm={['purchase.viewAll']}><PurchaseReceipts /></Guard>} />
            <Route path="purchase/receipts/:id" element={<Guard perm={['purchase.viewAll']}><PurchaseReceiptDetail /></Guard>} />
            <Route path="purchase/rejected" element={<Guard perm={['purchase.viewAll']}><PurchaseRejected /></Guard>} />
            <Route path="purchase/returns" element={<Guard perm={['purchase.viewAll']}><PurchaseReturns /></Guard>} />
            <Route path="purchase/returns/new" element={<Guard perm={['purchase.return']}><PurchaseReturnEditor /></Guard>} />
            <Route path="purchase/invoices" element={<Guard perm={['purchase.viewAll']}><PurchaseInvoices /></Guard>} />
            <Route path="purchase/invoices/new" element={<Guard perm={['purchase.invoice.manage']}><PurchaseInvoiceEditor /></Guard>} />
            <Route path="purchase/invoices/:id" element={<Guard perm={['purchase.viewAll']}><PurchaseInvoiceDetail /></Guard>} />
            <Route path="purchase/payments" element={<Guard perm={['purchase.viewAll']}><PurchasePayments /></Guard>} />
            <Route path="purchase/reports" element={<Guard perm={['purchase.reports']}><PurchaseReports /></Guard>} />
            <Route path="purchase/settings" element={<Guard perm={['purchase.view']}><PurchaseSettings /></Guard>} />
            <Route path="bar" element={<Guard perm={['bar.view']}><BarOverview /></Guard>} />
            <Route path="bar/orders" element={<Guard perm={['bar.view']}><BarOrders /></Guard>} />
            <Route path="bar/menu" element={<Guard perm={['bar.view']}><BarMenu /></Guard>} />
            <Route path="bar/inventory" element={<Guard perm={['bar.view']}><BarInventory /></Guard>} />
            <Route path="bar/variance" element={<Guard perm={['bar.variance.view', 'bar.variance.record']}><BarVariance /></Guard>} />
            <Route path="bar/complimentary" element={<Guard perm={['bar.comp.view', 'bar.comp.request', 'bar.comp.issue']}><BarComplimentary /></Guard>} />
            <Route path="bar/losses" element={<Guard perm={['bar.loss.view', 'bar.loss.record']}><BarLosses /></Guard>} />
            <Route path="bar/shifts" element={<Guard perm={['bar.shift.work', 'bar.shift.manage']}><BarShifts /></Guard>} />
            <Route path="bar/reports" element={<Guard perm={['bar.reports', 'bar.shift.work']}><BarReports /></Guard>} />
            <Route path="bar/settings" element={<Guard perm={['bar.view']}><BarSettings /></Guard>} />
            <Route path="approvals" element={<Guard perm={['approvals.view']}><Approvals /></Guard>} />
            <Route path="audit-log" element={<Guard perm={['audit.view']}><AuditLog /></Guard>} />
            <Route path="settings/users" element={<Guard perm={['users.view']}><UsersPage /></Guard>} />
            <Route path="settings/roles" element={<Guard perm={['roles.view']}><RolesPage /></Guard>} />
            <Route path="settings/property" element={<Guard perm={['property.view', 'property.edit']}><PropertyPage /></Guard>} />
            <Route path="*" element={<NotFound />} />
          </Route>
        )}
      </Routes>
    </>
  );
}
