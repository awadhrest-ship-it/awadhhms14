// Room status palette copied from the HMS UI Preview (tinted tile + coloured left edge).
export const ROOM_STATUS = {
  'Available': { tile: 'bg-green-100 border-green-600 text-green-800', dot: 'bg-green-600', short: 'Available' },
  'Reserved': { tile: 'bg-blue-100 border-blue-600 text-blue-800', dot: 'bg-blue-600', short: 'Reserved' },
  'Occupied': { tile: 'bg-indigo-100 border-indigo-700 text-indigo-800', dot: 'bg-indigo-700', short: 'Occupied' },
  'Vacant & Clean': { tile: 'bg-teal-100 border-teal-700 text-teal-800', dot: 'bg-teal-700', short: 'Vac. Clean' },
  'Vacant & Dirty': { tile: 'bg-amber-100 border-amber-600 text-amber-800', dot: 'bg-amber-600', short: 'Vac. Dirty' },
  'Cleaning in Progress': { tile: 'bg-orange-100 border-orange-600 text-orange-800', dot: 'bg-orange-600', short: 'Cleaning' },
  'Inspection Pending': { tile: 'bg-violet-100 border-violet-600 text-violet-800', dot: 'bg-violet-600', short: 'Inspection' },
  'Maintenance Required': { tile: 'bg-pink-100 border-pink-700 text-pink-800', dot: 'bg-pink-700', short: 'Maintenance' },
  'Out of Order': { tile: 'bg-red-100 border-red-600 text-red-800', dot: 'bg-red-600', short: 'Out of Order' },
  'Blocked': { tile: 'bg-slate-200 border-slate-800 text-slate-800', dot: 'bg-slate-800', short: 'Blocked' },
};
export const ROOM_STATUS_LIST = Object.keys(ROOM_STATUS);

export const TONES = {
  green: 'bg-green-100 text-green-700', blue: 'bg-blue-100 text-blue-700', indigo: 'bg-indigo-100 text-indigo-700', amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-700', slate: 'bg-slate-100 text-slate-600', violet: 'bg-violet-100 text-violet-700', teal: 'bg-teal-100 text-teal-700', orange: 'bg-orange-100 text-orange-700',
};
export const RES_TONE = { Pending: 'amber', Confirmed: 'blue', 'Checked In': 'indigo', 'Checked Out': 'slate', Cancelled: 'red' };
export const PAY_TONE = { Pending: 'red', 'Part-paid': 'amber', Paid: 'green' };
export const PRIORITY_TONE = { Low: 'slate', Medium: 'blue', High: 'orange', Urgent: 'red' };
export const COMPLAINT_TONE = { Open: 'red', 'In Progress': 'amber', Resolved: 'green', Closed: 'slate' };
export const APPROVAL_TONE = { Pending: 'amber', Approved: 'green', Rejected: 'red' };
export const SEVERITY_TONE = { info: 'blue', warning: 'amber', urgent: 'red' };
export const DEPARTMENTS = ['Management', 'Front Office', 'Housekeeping', 'Restaurant', 'Kitchen', 'Bar', 'Accounts', 'Stores', 'Purchase', 'Maintenance', 'Sales'];
export const RATE_PLAN_TYPES = ['Room Only', 'Room with Breakfast', 'Corporate Rate', 'Travel Agent Rate', 'Group Booking Rate', 'Long Stay Rate', 'Special Package'];

// ---- Phase 4/5 ----
export const STOCK_DEPARTMENTS = ['Stores', 'Housekeeping', 'Kitchen', 'Restaurant', 'Bar', 'Maintenance', 'Front Office'];
export const MOVEMENT_TYPES = ['Stock In', 'Stock Out', 'Transfer', 'Wastage', 'Breakage', 'Damaged', 'Consumption', 'Adjustment', 'Opening Stock'];
export const MOVEMENT_TONE = { 'Stock In': 'green', 'Opening Stock': 'teal', 'Stock Out': 'blue', Transfer: 'indigo', Wastage: 'orange', Breakage: 'red', Damaged: 'red', Consumption: 'slate', Adjustment: 'violet' };
export const MOVEMENT_STATUS_TONE = { Posted: 'green', 'Awaiting Approval': 'amber', Pending: 'blue', Rejected: 'red', Failed: 'red' };
export const HK_TASK_TONE = { Unassigned: 'red', Assigned: 'blue', 'In Progress': 'orange', 'Inspection Pending': 'violet', 'Re-clean Required': 'red', Completed: 'green', Cancelled: 'slate' };
export const HK_PRIORITY_TONE = { Normal: 'slate', High: 'orange', Urgent: 'red' };
export const HK_REPORT_TONE = { Reported: 'amber', 'Under Review': 'blue', Resolved: 'green', Recovered: 'green', 'Written Off': 'slate', Closed: 'slate', Found: 'amber', 'In Storage': 'blue', Returned: 'green', Disposed: 'slate' };
export const HK_REPORT_KINDS = ['Damage', 'Missing Item', 'Lost & Found'];
export const HK_SUPPLY_KINDS = ['Linen Replacement', 'Toiletry Replacement', 'Cleaning Supplies'];

// Phase 10 - Maintenance
export const MNT_STATUS_TONE = { Reported: 'red', Assigned: 'blue', 'In Progress': 'orange', 'Awaiting Verification': 'violet', Verified: 'green', Reopened: 'amber', Cancelled: 'slate' };
export const MNT_PRIORITY_TONE = { Low: 'slate', Medium: 'blue', High: 'orange', Critical: 'red' };   // provisional labels: priorities are configured under Maintenance settings
export const MNT_CATEGORIES = ['Electrical', 'Plumbing', 'Air conditioning', 'Television', 'Wi-Fi', 'Furniture', 'Door lock', 'Lift', 'Kitchen equipment', 'Fire-safety equipment'];

// ---- Phase 11: Employee & Staff Management ----
export const EMP_STATUS_TONE = { Active: 'green', Inactive: 'amber', Left: 'slate' };
export const ATT_TONE = { Present: 'green', 'Half Day': 'amber', Absent: 'red', 'On Leave': 'blue', 'Weekly Off': 'slate', 'Not Marked': 'orange' };
export const LEAVE_TONE = { Pending: 'amber', Approved: 'green', Rejected: 'red', Cancelled: 'slate' };
export const OT_TONE = { Recorded: 'blue', 'Pending Approval': 'amber', Approved: 'green', Rejected: 'red' };
export const TASK_TONE = { Assigned: 'blue', 'In Progress': 'orange', Submitted: 'violet', Completed: 'green', Reopened: 'amber', Cancelled: 'slate' };
export const TASK_PRIORITY_TONE = { Low: 'slate', Normal: 'blue', High: 'orange', Urgent: 'red' };
export const RES_STATUS_TONE = { Submitted: 'amber', Acknowledged: 'blue', Accepted: 'indigo', Declined: 'red', Withdrawn: 'slate', Relieved: 'green' };
export const SHIFT_TYPE_TONE = { Morning: 'amber', Evening: 'orange', Night: 'indigo', Split: 'violet', Custom: 'teal', Rotating: 'blue' };
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
