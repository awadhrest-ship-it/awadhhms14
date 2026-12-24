# Phase 12 — Configuration & open hotel decisions

Settings live in `Property.settings.finance` (Finance → Settings; `PUT /api/finance/settings`, permission `finance.settings.manage`, audited). Nothing below is policy the hotel has confirmed.

| PDF "to be confirmed" item | How it is handled | Where to set it |
|---|---|---|
| Payment methods accepted | Uses the property-wide method list; **classification** cash / bank / other is configurable. Defaults are provisional (UI says so until saved). | Finance → Settings → Payment methods |
| Budget periods / owners | Periods come from Phase 9 budgets (free label + dates). Owners are a free-text note with no authority. | Purchase → Department budgets; Finance → Budgets |
| What the common counter covers | Two counters seeded by name only (`REC` Reception, `COM` Common). Coverage is free text; assignment optional. | Finance → Cash → Counters |
| Number of cashiers / shifts, shift timings | Not assumed. One open shift per cashier; labels are free text. | — |
| Bank accounts | None exist until added (last 4 digits only). | Finance → Bank |
| Tax rates by category, report formats | No rates exist. Catalogue entries label snapshots; reports are internal CSV / screen. | Finance → Settings → Tax catalogue |
| Corporate / agent credit terms, billing cycle | Credit days null ⇒ no due date. Ageing buckets default 30/60/90 (display only). | Finance → Settings → Receivables |
| Sales Manager access to receivables | **Not granted.** The permission exists; grant `finance.receivables.view/manage` to a role if the hotel decides. | Settings → Roles |
| Approval thresholds / who approves | Phase 1 rules for `Refund` and `Expense` (General Manager, Owner). `Expense` is switched to *required* once (PDF §8). No thresholds invented. | Settings → Approval rules |
| Bar billing destination | Undecided; bar sales are memo only. A note field records the decision. | Finance → Settings |
| Repair cost → expenses | Off; memo line in P&L. | Finance → Settings → Reporting |
| Salary visibility for Accounts | Not granted; finance code never reads salaries. | — |
| Accounting-software integration (12.6) | **Not implemented** (future / optional). The read APIs and `FinanceTxn.sourceRef` are the natural adapter boundary. | — |

## Roles (starting point from the PDF)
* **Owner / General Manager:** all `finance.*` permissions, including `finance.refund.approve` and `finance.expense.approve`.
* **Accounts Manager:** everything except the two approval permissions (cash adjustments are approved by Accounts Manager).
* **Cashier:** `finance.cash.shift.open`, `finance.cash.shift.close`, `finance.cash.adjust.request` (own shift only).
* **Everyone else:** none. Custom roles can be given any combination.
Department restriction: finance routes are for the Accounts department plus Front Office / Restaurant / Bar / Sales / Purchase users **only if** their role has the permission; management is cross-department.

## Environment variables
No new variables. Existing: `MONGO_URI`, `JWT_SECRET`, `PORT`, `UPLOAD_DIR` (expense receipts use the existing storage).

## Migration (additive, idempotent)
`npm run migrate` / automatic at start-up:
1. Registers the new `finance.*` permissions.
2. Grants them **once per default role** to roles that carry them in the code defaults (Owner receives all). Custom roles, edited roles, users and passwords are untouched; a re-run grants nothing.
3. Switches the `Expense` approval rule to *required* only if it is still the untouched default (`required:false`).
4. Creates counters `REC` and `COM` if missing.
5. Builds indexes for the new collections.
No financial record is modified. The read model fills itself on first use (or `POST /finance/admin/rebuild`). Historical payments have no counter / shift and appear as unattributed cash.
