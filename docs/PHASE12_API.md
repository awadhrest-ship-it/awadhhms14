# Phase 12 — Accounts & Finance: API reference

All routes are under `/api`, require a bearer token, and are authorised **on the server** by permission (the UI hides actions too, but is never the guard). Money is exchanged as integer paise (`*Minor`); the server also adds a rupee twin (e.g. `amount`) for convenience. Mutating routes that can be retried take an **`Idempotency-Key`** header (or `idempotencyKey` in the body).

Response envelope: `{ success, data, replayed? }`. `replayed: true` means the same request had already been processed and the original result is returned.

| Method & path | Permission | Notes |
|---|---|---|
| `GET /finance/dashboard?from&to&department` | `finance.overview.view` | Each section is returned only if the user holds that section's permission, otherwise `null`. |
| `GET /finance/revenue` | `finance.revenue.view` | Collected, refunded, net, by department / method / day / week / month, charges raised, outstanding. Default period = current month (IST). |
| `GET /finance/payments` | `finance.payments.view` | Receipts (guest folio + restaurant), search, filters, pagination (`page`,`limit`≤200), refundable amount per row. |
| `GET /finance/pending` | `finance.payments.view` | Guest folios, restaurant bills and receivables still owed. |
| `GET /finance/refunds`, `GET /finance/refunds/:id` | `finance.refund.view` | |
| `POST /finance/refunds` | `finance.refund.request` | `{ sourceRef: "gp:<id>"\|"rp:<id>", amount, reason }` + Idempotency-Key. Creates a **Pending Approval** refund and a Phase 1 approval request (type `Refund`). |
| `POST /finance/refunds/:id/cancel` | `finance.refund.request` or `finance.refund.approve` | `{ reason }`. Requester or approver only; releases the reserved amount. |
| `POST /finance/refunds/:id/execute` | `finance.refund.execute` | `{ method, reference?, note? }`. Records that an **Approved** refund was actually paid out. Exactly-once. |
| Approve / reject a refund or expense | `approvals.approve` **and** `finance.refund.approve` / `finance.expense.approve` | Done through the existing `POST /approvals/:id/approve` and `/reject`. |
| `GET/POST /finance/expenses`, `GET /finance/expenses/:id` | view: `finance.expense.view` (a requester always sees their own); create: `finance.expense.create` | Create needs Idempotency-Key; creates an `Expense` approval request. |
| `POST /finance/expenses/:id/pay` | `finance.expense.pay` | `{ method, reference? }` on an **Approved** expense. |
| `POST /finance/expenses/:id/cancel` | create or approve | `{ reason }`; not possible once Paid. |
| `GET/POST /finance/expenses/:id/files` | view / create | Raw body upload (PDF/JPEG/PNG/WebP/GIF, `?name=`). Served only through the authenticated `GET /files/:id` (requires `finance.expense.view` or being the requester). |
| `GET /finance/vendor/payables`, `GET /finance/vendor/payments` | `finance.vendor.view` | Read model over Phase 9 (uses Phase 9's own services). |
| `GET /finance/budgets`, `PUT /finance/budgets/:id/meta` | `finance.budget.view` / `finance.budget.manage` | Phase 9 budgets + expenses; meta = owner name / note. |
| `GET/POST/PUT /finance/cash/counters[/:id]` | read: any cash permission; write: `finance.cash.counter.manage` | |
| `GET /finance/cash/shifts`, `GET …/shifts/:id` | shift open/close/manage/report | A cashier only sees their own shifts. |
| `POST /finance/cash/shifts` | `finance.cash.shift.open` | `{ counter, openingAmount, label? }` + Idempotency-Key. One open shift per cashier. |
| `POST /finance/cash/shifts/:id/close` | `finance.cash.shift.close` (own) / `finance.cash.shift.manage` (anyone) | `{ countedAmount, note?, denominations? }` + Idempotency-Key. **Any client-sent "expected" value is ignored.** |
| `POST /finance/cash/shifts/:id/adjustments` | `finance.cash.adjust.request` (own open shift) / manage | `{ direction: in\|out, amount, reason }`. |
| `POST /finance/cash/adjustments/:id/decide` | `finance.cash.adjust.approve` | `{ approve: bool, note }`. |
| `GET /finance/cash/closing-report` | `finance.cash.report.view` / manage | Cashier-wise, counter-wise, date-wise, mismatches, unclosed, unattributed cash, history. |
| `GET /finance/receivables`, `GET …/:id` | `finance.receivables.view` | Ageing, parties, due status. |
| `GET /finance/receivables/candidates`, `POST /finance/receivables`, `POST …/:id/payments`, `POST …/:id/cancel` | `finance.receivables.manage` | Bill a folio to a party; record partial payments (Idempotency-Key). |
| `GET/POST/PUT /finance/bank/accounts` | view / `finance.bank.account.manage` | |
| `POST /finance/bank/accounts/:id/import` | `finance.bank.reconcile` | `{ csv, fileName? }` — format below. |
| `GET /finance/bank/lines`, `GET /finance/bank/system-unmatched`, `GET /finance/bank/report` | `finance.bank.view` | |
| `GET /finance/bank/lines/:id/suggestions`, `POST …/match`, `POST …/exclude`, `POST …/restore`, `POST /finance/bank/matches/:id/undo`, `POST /finance/bank/accounts/:id/reconcile` | `finance.bank.reconcile` | Matching is manual; `match` takes `{ sourceRefs: [...] }` whose amounts must sum exactly to the row. |
| `GET /finance/gst` | `finance.gst.view` | |
| `GET /finance/pnl`, `GET /finance/pnl/lines?section=revenue\|refunds\|purchases\|expenses` | `finance.pnl.view` | |
| `GET/PUT /finance/settings` | read: any finance read permission; write: `finance.settings.manage` | |
| `POST /finance/admin/rebuild` | `finance.settings.manage` | `{ purge?: true }` rebuild the read model from the sources. |
| `GET /finance/export/:report` | the report's own view permission | `payments, refunds, expenses, vendor-payments, payables, cash-closing, receivables, gst, bank-unmatched`. CSV with a totals row; formula-injection safe; audited. |

## Bank statement CSV format
Header row required: `date,debit,credit` (optional `description,reference,balance`). Dates `YYYY-MM-DD`, `DD/MM/YYYY` or `DD-MM-YYYY`. Amounts are plain numbers with at most two decimals (commas allowed). Each row has exactly one of debit / credit greater than zero. The whole file is validated first; one bad row rejects the import. Maximum 5000 rows / ~900 KB. Re-importing identical content is refused (409); overlapping files only add rows not already stored.

## Phase 13 boundary (read only)
* `GET /finance/phase13/:date` (`finance.overview.view` or `finance.cash.report.view`) → `{ cashierClosing, payments, revenue, departmentSummary, closingReferences }` for the IST business date `YYYY-MM-DD`.
* `GET /finance/phase13/:date/payments` → payment / revenue summary for that date.
* `GET /finance/cash/closing-status/:date` and `GET /finance/cash/mismatch/:date` → cashier closing status and cash mismatch summary (also the source for the future Owner Dashboard "cash mismatch" tile).
* Domain events (in-process, fire-and-forget; persisted records are the real contract): `finance.refund.executed`, `finance.expense.paid`, `finance.cashier.closed`.
Nothing here closes a hotel day, posts room charges or changes Phase 6 / Phase 8 closings.

## Errors
`400` validation, `401` unauthenticated, `403` missing permission, `404` not found, `409` conflict (duplicate / already decided / over-refund / over-payment / already closed).
