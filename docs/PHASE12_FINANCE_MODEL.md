# Phase 12 — Finance data model & rules

## 1. Single source of truth
Phase 12 **reads** the operational records and writes none of them (one explicit exception, below).

| Source (phase) | Used for | Notes |
|---|---|---|
| `Payment` (3) | Guest folio receipts (incl. advances) | `receivedBy` / `receivedAt` is the only attribution available. No counter / shift is stored by Phase 3. |
| `Folio` charges (3) | Charges raised, outstanding guest balances | **Room-service postings are charges, never receipts.** |
| `RestaurantPayment` (6) | Restaurant receipts | |
| `RestaurantBill` (6) | Outstanding bills, charges raised, GST tax snapshots | A bill posted to a room is excluded from direct-restaurant charges (already in the folio). |
| `BarOrder` (8) | Memo only | Bar billing destination is undecided (PDF Q28): bar sales are **not** revenue, not billed, not taxed. |
| `VendorInvoice` / `VendorPayment` / `PurchaseBudget` (9) | Payables, payments, reversals, budgets | Immutable payment history is untouched; reversals stay reversals. |
| `MaintenanceIssue` cost (10) | Optional P&L line (off by default) | Whether repair cost flows to expenses is TBC. |
| Salaries (11) | **Never read.** | No finance report or export contains salary data; Accounts Manager has no salary permission. |

**Exception — receivables settlement.** A payment from a corporate / travel agent is recorded as a normal Phase 3 `Payment` on the billed folio (same primitives as the bill screen: create payment, recalculate folio, refresh reservation payment status). The `ReceivableSettlement` only points to it. There is therefore exactly one money record.

## 2. The `FinanceTxn` read model
One row per money movement, keyed by a unique `sourceRef`:

| Prefix | Source | Direction |
|---|---|---|
| `gp:<id>` | guest `Payment` | in |
| `rp:<id>` | `RestaurantPayment` | in |
| `vp:<id>` | Posted vendor payment | out |
| `vr:<id>` | Posted vendor reversal | in (not revenue) |
| `rf:<id>` | **Executed** `Refund` | out |
| `ex:<id>` | **Paid** `Expense` | out |

* Rows are inserted with `$setOnInsert` on the unique key → idempotent, replay-safe, never mutated by the sources.
* **Not event-only.** `sync()` reads the persisted sources incrementally (watermark on `updatedAt`, 15-minute overlap, keyset paging) and runs before every finance read, on a 5-minute sweeper, and after relevant events. A lost event is harmless.
* **Rebuild / recovery:** `POST /finance/admin/rebuild` (`{purge:true}` empties the read model first). The model holds nothing that is not in the sources. Changing payment-method classes re-labels `methodClass` on existing rows (no source is touched).
* Only money that really moved is projected: Pending vendor payments, unpaid / unapproved expenses and approved-but-unpaid refunds are not.

## 3. Revenue rules (cash basis, provisional)
* **Revenue received** = guest + restaurant receipts. **Refunds** = Executed refunds. **Net collections** = received − refunds.
* **Charges raised** (folio charges by type, direct restaurant bills) and **outstanding** (guest folios, restaurant bills, receivables) are reported separately and never called revenue.
* A guest folio mixes room and room-service charges, so folio receipts are shown under **Front Office**; the restaurant bill posted to the room is not counted again.
* Method classification (`cash` / `bank` / `other`) comes from Finance settings; the defaults (Cash=cash; Card, UPI, Bank Transfer=bank) are **provisional** until saved.

## 4. Refunds
`Pending Approval → Approved → Executed`, or `Rejected` / `Cancelled`.
* Approval uses the Phase 1 framework (`Refund` rule; General Manager / Owner). The handler additionally requires `finance.refund.approve`.
* **Approved ≠ paid.** `Executed` means a person recorded the payout (method, reference, who, when). The system never moves money.
* The original payment is never edited. The refund references `sourceRef`.
* **Over-refund guard:** `RefundLedger.reservedMinor` is increased with one conditional atomic update (`reservedMinor <= original − amount`). Pending, approved and executed refunds all hold the reservation; reject / cancel release it exactly once (status-guarded). Concurrent requests cannot exceed the original amount.
* Idempotent request (unique key) and status-guarded execution (`Approved → Executed` claim).
* No thresholds or multi-level rules are invented.

## 5. Expenses
`Requested → Approved → Paid` (or `Rejected` / `Cancelled`). Requested = awaiting approval; Approved = approved and recorded (not paid); Paid = payout recorded. Only **Paid** expenses reach cash closing, `FinanceTxn` and P&L. `expenses.autoMarkPaid` (off) lets the hotel choose that approval also marks paid. `expenses.requireReceipt` (off) blocks approval until a receipt is attached. Vendor invoices must not be entered as expenses (they'd be counted twice).

## 6. Cashier closing
`Expected = Opening + Cash received − Cash paid out ± approved adjustments`; `Difference = Counted − Expected` (negative = Shortage).
* Cash transaction belongs to a shift when: method class is **cash**, the **recorder is the shift's cashier**, and it happened within the shift window. One open shift per cashier (unique partial index).
* Cash recorded by someone without an open shift is listed as **unattributed**, never guessed.
* Excluded: non-cash, room-service postings, Pending / failed vendor payments, unapproved / unpaid expenses, other cashiers' money.
* Closing is a single status-guarded update (`Open → Closed`) that stores an **immutable snapshot** with every source reference. Late entries and post-close adjustments are displayed beside it; `reconciledDifference = counted − (expected + approved post-close adjustments)`.
* Older records (before Phase 12) have no shift / counter; they appear only as unattributed cash. No backfill is performed.

## 7. Receivables
No company / agent master exists in Phase 3 (only `Guest.corporate.name` / `Guest.travelAgent.name`). Phase 12 creates **no master record**: the party is the name on the guest profile. A folio is explicitly **billed** to a party (`ReceivableLink`: billed amount, date, invoice ref). Outstanding = billed − settled (atomic reservation prevents overpayment, even concurrently). Ageing counts days since billing (buckets configurable). **A due date exists only if credit days are configured** for that party type. No commission logic.

## 8. Bank reconciliation
Accounts (last 4 digits only), CSV statement import (all-or-nothing validation, content-hash and per-row keys prevent duplicates), manual matching (amounts must add up exactly; partial unique index prevents reconciling a transaction twice), explicit exclusion of internal transfers / bank charges (never revenue or expense), undo with reason until a reconciliation locks the period, and a reconciliation snapshot that keeps exceptions visible. Cash is reconciled through cashier closing, not the bank.

## 9. GST (internal report, not a return)
Tax comes only from tax data stored on documents (finalised restaurant bill snapshots). The configured catalogue labels and validates lines (flags a code/rate/date not in the catalogue) but is never applied retroactively and never invents tax. Room charges carry no tax data in Phase 3, so they are reported as "no tax data". Bar sales are excluded.

## 10. Profit & loss
Revenue = net collections (cash basis). Purchases = vendor payments net of reversals **or** recorded invoices (setting `pnl.purchaseBasis`) — never both; the other is a memo. Operating expenses = Paid expenses. Repair costs optional (setting). Not included: internal transfers, salaries, commitments, unpaid / unapproved items, bar sales. Not double-entry. Every figure can be traced via `GET /finance/pnl/lines`.
