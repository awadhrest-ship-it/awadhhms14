# Awadh Palace Hotel Management System — Phases 1–13

MERN application: **Phase 1** Core System & Access, **Phase 2** Room Management & Pricing, **Phase 3** Guests, Reservations & Front Desk,
**Phase 4** Inventory & Stores, **Phase 5** Housekeeping, **Phase 6** Restaurant, Room Service & POS, **Phase 7** Kitchen & Kitchen Display, **Phase 8** Bar Management, **Phase 9** Purchase & Vendor Management, **Phase 10** Maintenance, **Phase 11** Employee & Staff Management.
**Phase 13** Night Audit & Daily Closing (see its section). Later phases (banquet & additional modules, consolidated reports / Owner Dashboard) are intentionally **not** built.

## Tech stack
React 18 + Vite + Tailwind + React Router + Axios + Zustand + lucide-react + PWA (vite-plugin-pwa) · Node + Express · MongoDB + Mongoose · JWT + bcryptjs · zod validation.

## Structure
```
awadh-palace-hms/
├── client/   src/{components,layouts,pages,hooks,services,store,utils}
└── server/   config/ controllers/ middleware/ models/ routes/ services/ seed/ tests/ utils/
```
Business logic lives in `server/services/` (availability & double-booking, pricing, reservations, approvals, room status, audit, notifications, domain events).

## Setup
Requires Node 18+ and MongoDB (local `mongod` or an Atlas URI).
```bash
npm install                      # root (concurrently)
npm run install:all              # root + server + client
cp server/.env.example server/.env     # then edit MONGO_URI / JWT_SECRET
cp client/.env.example client/.env
npm run seed                     # DEMO DATA. Wipes and re-seeds a fresh/dev database (refuses if users exist, see below)
npm run dev                      # API on :5000, web app on :5173
```
**Existing database?** Never run `npm run seed` on it. Run `npm run migrate` (or just start the server, which does it on boot): it only *adds* — permissions, units, inventory categories, new roles and the Phase 4/5 permissions on existing default roles — is idempotent, and never deletes data or changes who has which role. `npm run seed:phase45` additionally adds clearly labelled demo items, demo housekeeping users and demo tasks/reports (create-if-missing, repeatable). `npm run seed` itself now refuses to run when users already exist unless `ALLOW_SEED_WIPE=yes`, and always refuses in production.

Separately: `npm run dev:server`, `npm run dev:client`. Production client: `npm run build` (output `client/dist`).
Tests (need a reachable MongoDB; they **wipe and re-seed** `MONGO_URI`, default `awadh_test`, and refuse to run unless the database name contains `test`): `MONGO_URI=mongodb://127.0.0.1:27017/awadh_test npm run test:server`.

## Demo accounts — password for all: `Awadh@123`
| Role | Email |
|---|---|
| Hotel Owner | owner@awadhpalace.test |
| Director | director@awadhpalace.test |
| General Manager | gm@awadhpalace.test |
| Front Office Manager | fom@awadhpalace.test |
| Receptionist | reception@awadhpalace.test (also reception2@) |
| Sales Manager | sales@awadhpalace.test |
| Accounts Manager | accounts@awadhpalace.test |
| Housekeeping Manager | housekeeping@awadhpalace.test |
| Restaurant Manager | restaurant@awadhpalace.test |
| Supervisor (inspects rooms) | supervisor@awadhpalace.test |
| Housekeeping staff | hkstaff1@awadhpalace.test, hkstaff2@awadhpalace.test |
| Store Manager | store@awadhpalace.test |
| Purchase Manager | purchase@awadhpalace.test |
| Captain *(Phase 6)* | captain@awadhpalace.test |
| Kitchen Manager *(Phase 6)* | kitchen@awadhpalace.test |
| Chef *(Phase 6)* | chef@awadhpalace.test |
| Head Chef *(Phase 7)* | headchef@awadhpalace.test |
| Cashier *(Phase 6)* | cashier@awadhpalace.test |
| Bar Manager *(Phase 8)* | barmanager@awadhpalace.test |
| Bartender *(Phase 8)* | bartender@awadhpalace.test, bartender2@awadhpalace.test |

## Routes
Phase 11: `/staff /staff/my /staff/my-tasks /staff/employees[/new|/:id|/:id/edit] /staff/shifts /staff/attendance /staff/leave /staff/weekly-off /staff/overtime /staff/tasks[/:id] /staff/performance /staff/warnings /staff/training /staff/resignations /staff/salary /staff/biometric /staff/reports /staff/settings` (see the Phase 11 section).
Phase 10: `/maintenance /maintenance/my-work /maintenance/issues[/new|/:id] /maintenance/equipment[/:id] /maintenance/schedules[/:id] /maintenance/settings` (the room drawer on `/rooms` also shows maintenance history).
`/purchase /purchase/requests[/new|/:id|/:id/edit|/:id/compare] /purchase/budgets /purchase/vendors[/:id] /purchase/quotations /purchase/orders[/new|/:id|/:id/receive] /purchase/receipts[/:id] /purchase/rejected /purchase/returns[/new] /purchase/invoices[/new|/:id] /purchase/payments /purchase/reports /purchase/settings` (Phase 9) · `/bar /bar/orders /bar/menu /bar/inventory /bar/variance /bar/complimentary /bar/losses /bar/shifts /bar/reports /bar/settings` (Phase 8) · `/restaurant /restaurant/pos /restaurant/orders /restaurant/floor /restaurant/menu /restaurant/bills /restaurant/bills/:id /restaurant/approvals /restaurant/closing /restaurant/settings /inventory /inventory/items /inventory/stock /inventory/movements /inventory/stocktakes /inventory/alerts /inventory/setup /housekeeping /housekeeping/my-tasks /housekeeping/tasks/:id /housekeeping/inspections /housekeeping/supplies /housekeeping/reports /housekeeping/performance /housekeeping/settings` plus `/login /dashboard /rooms /rooms/:id /reservations /reservations/new /reservations/:id /guests /guests/:id /check-in /check-out /bills /bills/:id /complaints /complaints/:id /approvals /audit-log /settings/users /settings/roles /settings/property`
API is under `/api` (**staff** [Phase 11, see its section], **maintenance** [Phase 10, see its section], **purchase** [Phase 9, see its section], auth, users, roles, permissions, property, rooms, room-categories, rate-plans, guests, reservations, bills, complaints, approvals, audit-logs, notifications, dashboard, **inventory**, **housekeeping**, **restaurant**, **files**).

## Implemented
**Phase 1** — property setup; JWT login/logout/me; per-employee accounts; roles + permission catalogue (view/create/edit/delete/approve per module); custom roles (cannot grant permissions you don't hold); department restriction enforced in middleware; reusable approval framework (cancellation + price change wired end-to-end); audit trail with old/new values and IP/device; in-app notification centre; DB-driven dashboards.
**Phase 2** — room categories and rooms (floors, amenities, photo links, capacity, extra-bed charge); the ten required statuses; grid with floor/type/status filters + search; room drawer with history; block/unblock/out-of-order/restore (reason required, audited); 7-day availability calendar; configurable rate plans (7 types, rules by weekday, dates, nights, guests, client, source) with price quoting.
**Phase 3** — guests (VIP, blacklist, marketing consent + channel preferences as data only, corporate/agent profiles, ID-document metadata, preferences, repeat-guest detection); 6-step reservation wizard; server-side double-booking prevention (overlap check + per-room lock); edit with re-validation; cancellation and price change via approval; check-in (verification, room assignment, folio charges, room → Occupied); check-out (balance check, room → Vacant & Dirty, `checkout.completed` event); guest folio with payments and outstanding balance; complaints (register, filter, resolve, shown in guest history and dashboard).

## Phase 4 — Inventory & Stores
- **Items & categories**: item code (unique), category, base / purchase / usage unit, per-department minimum levels, optional expiry tracking, active/inactive (items with history are deactivated, never deleted). Default categories: food, soft drinks, liquor, linen, toiletries, cleaning supplies, kitchen supplies, maintenance parts (editable; Housekeeping finds linen / toiletries / cleaning supplies by a stable category *key*, so renaming is safe).
- **Units & conversions**: count / weight / volume units convert automatically (kg↔g, l↔ml, dozen↔pcs). Package units (bag, carton, box…) need an explicit factor **per item** (a bag of rice ≠ a bag of sugar); an unsafe conversion is refused with a clear message. Quantities are stored as exact integers (1 unit = 1,000,000 micro-units), so there is no floating-point drift.
- **Stock movements**: Opening Stock, Stock In (supplier, price, batch, expiry), Stock Out, Transfer between departments, Wastage / Breakage / Damaged (reason required), Consumption, Adjustment. Every movement writes immutable ledger rows (who, when, before/after). Issues use first-expiry-first-out across batches.
- **Never negative, never twice**: each stock change is a single guarded atomic update on one document (it only succeeds if enough stock is there and its own idempotency marker is absent). Every movement has a unique idempotency key (the `Idempotency-Key` header; the web app sends one per open form), so a retry after a timeout is a no-op and returns `replayed: true`. Interrupted movements are resumed on start-up and every 5 minutes. A failed multi-line movement is rolled back.
- **Manual adjustments are approval-gated** (PDF §8): the request creates an approval ("Stock adjustment" rule, now required by default) and stock does not change until an approver approves; approving applies it exactly once; rejecting changes nothing. Stock-count (stocktake) variances use the same route.
- **Stock control**: department-wise stock, low-stock alerts (notify once per occurrence, with state, not on every movement), expiry/expired lists, price history per item, stocktakes (count → variance → explain → approved adjustment), movement reports and CSV export, dashboard KPIs.
- **Department scoping**: permissions say *what* a user may do; `settings.inventory.allAccessDepartments` (default Management, Stores, Purchase) and cross-department roles decide *whose* stock — everyone else sees and moves only their own department's stock (enforced in the API).
- **MongoDB transactions**: the code does **not** require a replica set / transactions. Exactly-once behaviour comes from single-document atomic updates + idempotency keys + a resumable movement state machine, so it works on a standalone `mongod`. (If you later run a replica set you may wrap multi-document steps in transactions; the idempotency design stays valid.)

## Phase 5 — Housekeeping
- **Tasks**: created automatically at check-out (one per reservation, idempotent; a failure in housekeeping never undoes a check-out — use *Sync rooms* to recreate a missed task), plus manual and stay-over tasks (one per occupied room per day). Statuses: Unassigned → Assigned → In Progress → Inspection Pending → Completed (or Re-clean Required / Cancelled). Priority, due time and overdue flag; arrival-today rooms start High priority (configurable).
- **Assignment**: only users whose role has `housekeeping.work` can be assigned; staff see only their own tasks (others return 404), managers see all; reassignment history is kept and the assignee is notified.
- **Checklist, photos, inspection**: the task owns the checklist (mirrored to the room so the Rooms screen stays truthful); before/after photos (JPEG/PNG/WebP/GIF, real file type checked from the bytes, size-limited, stored in `UPLOAD_DIR`, served only to people allowed to see the task); submit → room **Inspection Pending**.
- **Supervisor inspection is enforced in the backend**: a room in the cleaning cycle becomes Vacant & Clean / Available only when someone holding `housekeeping.inspect` approves the task. The generic room-status endpoint, the legacy checklist endpoints and the Blocked/Out-of-Order release path all refuse to bypass it (409 with an explanation). Rejection needs a reason, reopens the failed checklist items, sends the room back to Cleaning in Progress and notifies the cleaner. The cleaner cannot inspect their own work (configurable). Two supervisors acting at once: one wins, the other gets 409.
- **Linen / toiletries / cleaning supplies**: recorded against a task or room; each use is exactly one *Consumption* movement of Housekeeping stock (retry-safe `clientKey`), so stock, ledger and low-stock alerts stay consistent with Phase 4.
- **Damage, missing items, lost & found**: one report flow with photos and status workflow; lost-and-found "Returned" needs the claimant's name and the ID checked. Creating a maintenance request from a damage report is **not** done (Phase 10, TBC) — the report only records that maintenance is needed.
- **Staff performance**: tasks submitted, passed inspections, average clean time, rejection rate, first-pass rate, on-time %. Every figure is computed from task/inspection records; definitions are shown in the app. Staff see only their own row.

## Phase 6 — Restaurant, Room Service & POS
Everything below is persisted by the backend; the browser never holds authoritative orders, bills, approvals or stock. Menu/order prices, discounts, taxes, totals, payment status and folio ownership are **always recomputed on the server** — unknown or crafted fields in a request are stripped.

**6.1 Tables & reservations** — tables (unique number, section, capacity, active / out-of-service). Occupied / Reserved / Available is **derived**, never typed in: a dine-in order takes an atomic claim on its table (`RestaurantTable.currentOrder`), released when the order completes, is cancelled or moves. Reservations validate capacity, reject overlapping bookings on the same table (back-to-back is fine), refuse past times, and have Booked → Seated → Completed / Cancelled / No-show with history. A walk-in cannot take a table that is booked within the hold window (default 30 min); starting an order *from* the reservation seats it. **Table transfer** moves the whole order (items, tickets, reservation link) to a free table atomically and leaves a history entry.

**6.2 Menu** — categories and items (code, description, price ≤ 2 decimals, taxable flag, veg flag). Items are retired, never deleted. Orders snapshot name/price, so editing or retiring an item never changes an existing order or bill (price history is kept). Kitchen/restaurant staff toggle *available today*; unavailable and retired items are refused **by the server** when an order is placed. `station` and `recipe` fields exist but are empty — they are the Phase 7 extension points; no recipe or stock deduction happens in Phase 6.

**6.3 Orders** — Dine-in, Takeaway, Delivery, Room Service. Lifecycle: `Draft → Confirmed (sent) → Preparing → Ready → Served → Completed`, or `Cancelled` (kept, with reason). After sending, status is **derived from kitchen tickets**; `Completed` is reached only automatically when the order is Served and every bill is settled. Items can be edited freely until sent; sent items are locked (cancelling one needs `restaurant.void` + a reason and stays visible). Item-level and order-level special instructions. Creating an order requires an `Idempotency-Key` (the web app sends one per submit): a retry returns the same order. **Room service** takes the stay from `/restaurant/in-house` (checked-in guests only); the guest, room and folio are loaded from the database and cross-checked — a typed name or room number can never choose the billing account.
**Kitchen tickets (the Phase 7 contract)** — sending raises a `KitchenTicket` (KOT-nnnn) per round; `(order, round)` is unique so a retry/double-click cannot duplicate it. Tickets carry order type, table/room, items + instructions, station (null) and timestamps. Phase 7 should read `GET /api/restaurant/tickets` and move tickets with `POST /api/restaurant/tickets/:id/status` (`Preparing`, `Ready`; `Served` is front-of-house). Phase 6 only ships a basic queue (Orders page) to prove tickets work — **not** the kitchen display, stations, recipes, delayed-order alerts or chef performance.

**6.4 Billing** — one bill per order, or a **split** into N bills. Every ordered quantity must be assigned to exactly one bill (over-assignment and left-overs are refused). Maths is integer paise; discounts are spread over lines by largest remainder; **tax is calculated once on the combined taxable amount of all of an order's bills and allocated to the bills by largest remainder, so split bills always add up to the unsplit bill to the paisa** (tested with awkward prices). Draft → Final freezes totals and a **snapshot of the tax rates used**. Payments: configured methods only, partial payments allowed, an atomic balance guard makes over-collection impossible, and an idempotency key makes a double-submit record one payment. A finalised bill can't be edited; to void it a manager raises a **Bill editing** approval (paid bills can't be voided in Phase 6 — refunds are Phase 12).
- **Discounts and complimentary food always need approval** (PDF §8). The request creates an `ApprovalRequest` (types *Discount* / *Complimentary food*) with reason, items/value and a link to the bill; the bill is **unchanged while pending** and can't be finalised. Rejecting changes nothing. Approving applies it **exactly once** (version-checked), records before/after totals and the approval reference; a request made stale by a changed order is withdrawn automatically and can't be applied. A user can't approve their own request (except the Owner). Value thresholds are still TBC — the existing approval-rule thresholds only decide *who* approves; no amount is invented. Complimentary-food approval was `required: false` by default in earlier phases; the PDF says it is required, so the default is now `true` (migration `phase6-approval-complimentary-food`) and the restaurant code requires approval regardless.
- **Room-service charges post to the existing guest folio** when the bill is finalised: one `Room Service` charge (net) plus a `Tax` charge per configured tax, each carrying `sourceRef = rb:<billId>:…` and a link to the bill. The folio write is a single conditional update that only happens if that reference is absent, so retries, double-clicks and concurrent requests cannot double-charge. If posting fails (e.g. folio closed) the bill stays *Final / Not posted*, the order is **not** marked complete, an urgent notification is raised, and *Retry posting* (`POST /restaurant/bills/:id/post-to-folio`) is safe. A folio posting is a **charge**, never a payment; it is settled by the guest at the front desk. Voiding a posted bill (approval) adds reversal entries; history is never rewritten.

**6.5 Daily closing (provisional)** — pick a business date (hotel time, IST). The server rebuilds, from saved orders/bills/payments: sales (gross, complimentary, discount, net, tax, total), by order type, **collected payments by method** (cash basis, by receipt date), **room-service postings (not cash)**, outstanding balances, cancelled orders and voided bills (never counted as sales). Exceptions are *Must be resolved* (open/unserved orders, unbilled served orders, draft bills, pending approvals, unposted room charges), *Acknowledge to carry forward* (unpaid bills) or *Information* (no tax configured; payments for earlier days). Closing stores an immutable snapshot with references and who/when, is idempotent, and `businessDate` is unique so a day closes once. After closing, new orders for that date and voiding that day's finalised bills are refused. **Phase 13 boundary:** `GET /api/restaurant/closings/:date/status` (and `/:date`) return the closed flag, snapshot and timestamps; the `restaurant.closing.completed` event is published. Phase 6 does not close the hotel day or post nightly room charges.

### Phase 6 API (all under `/api/restaurant`, all authenticated; permission in brackets)
`GET overview, settings, tables, tables/:id, reservations, menu, menu/categories, menu/items(/:id), orders(/:id), tickets, bills(/:id), adjustments` `[view]` · `PUT settings` `[configure]` · `POST/PUT tables` `[tables]` · `POST/PUT reservations`, `…/:id/{cancel,no-show,seat,complete}` `[reservations]` · `POST/PUT menu/categories, menu/items` `[menu]` · `PATCH menu/items/:id/availability`, `POST menu/reset-availability` `[availability|menu]` · `GET in-house`, `POST orders`, `PATCH orders/:id`, `POST orders/:id/{items,send,serve,cancel,transfer}`, `PATCH/DELETE orders/:id/items/:itemId` `[orders]` (cancelling sent orders/items needs `[void]`) · `POST tickets/:id/status` `[kitchen|orders]` · `POST orders/:orderId/bills`, `bills/:id/{adjustments,finalise,post-to-folio}` `[billing]` · `POST bills/:id/payments` `[payment]` · `POST bills/:id/void` `[billing]` for drafts, `[void]` + approval for final bills · `GET closing/preview`, `POST closing`, `GET closings(/:date)` `[close]` · `GET closings/:date/status` `[close|view]`.
Orders, payments and closing require an `Idempotency-Key` header (or `idempotencyKey` in the body).

### Phase 6 configuration — what the hotel must confirm
Set under **Restaurant → Settings** (`Property.settings.restaurant`, audited):
- **Taxes** — *none by default*. No GST rate is assumed. Add the confirmed tax(es) (name + rate %, up to 6). Rates apply to the taxable (post-discount) amount, prices are tax-exclusive, items can be flagged non-taxable, and a finalised bill keeps the rates it was finalised with. The UI states "no tax configured" until set.
- **Payment methods** — the hotel-wide list (`Property.settings.paymentMethods`, demo defaults) unless a restaurant-specific list is set. Not confirmed by the hotel.
- Reservation default length (90 min), table hold before a booking (30 min), delivery fields required (contact name, phone, address — minimum set, TBC), max quantity per line (50).

### Phase 6 permissions
`restaurant.{view,tables,reservations,menu,availability,orders,kitchen,billing,payment,void,close,configure}`. Provisional defaults (editable in Settings → Roles; the PDF does not define them — Q23): **Restaurant Manager** all; **Captain** view + reservations + orders + billing (no payments/void/close/menu); **Kitchen Manager / Head Chef / Chef** view + availability + kitchen tickets; **Cashier** view + billing + payment; **Front Office Manager, Director, Accounts Manager** view only (front-office room-bill responsibility TBC); **GM / Owner** all and approve. The module is department-scoped (Restaurant, plus Kitchen, Front Office and Accounts users). Existing databases get the new permissions added to the *default* roles by migration `phase6-role:<role>` (additive; custom roles and edits are never touched).

### Provisional rules (PDF marks these TBC — change them when the hotel decides)
Who enters orders (Captain vs waiters) · tax rates and structure · payment methods · approval value thresholds · delivery details and staff (no dispatch/driver tracking built) · restaurant closing steps and what must be closed before Night Audit · front-office responsibility for room bills · hotel business day = calendar day in IST · "one common counter" and cashier shifts (Phase 12).

### Pending for later phases
**Phase 7**: kitchen display screen, stations (Main/Indian/Chinese/Tandoor mapping), recipes → ingredient consumption, food cost, wastage, delayed-order alerts, chef performance. **Phase 12**: refunds, cashier shift closing, accounts/GST reports, payments rolling into revenue (Phase 6 payments are a separate collection and do not change the dashboard's room "revenue"). **Phase 13**: night audit consuming the closing snapshot.

### Phase 6 consistency model (be aware)
Like Phases 4–5, nothing requires a replica set or transactions. Consistency comes from single-document atomic/conditional updates (table claim, bill-set revision, payment balance guard, folio posting reference, ticket `(order, round)`), unique indexes (idempotency keys, closing date), and compensation (a payment whose record fails to save releases its reserved balance). The check-then-write for reservation overlap uses an in-process lock (single instance); on several instances use a replica set with transactions. Multi-step operations that could stop half-way (sending items, posting to folio) are written so a retry resumes safely.

## Phase 7 — Kitchen & Kitchen Display

Phase 7 extends the Phase 6 `KitchenTicket` / `MenuItem` and the Phase 4 stock engine; it adds **no** second inventory engine, ticket workflow or ingredient catalogue.
UI: sidebar group **Kitchen** (`/kitchen/*`); kitchen staff land on the Kitchen display after login.

### What was added
| Module | What it does | Where |
|---|---|---|
| 7.1 Kitchen display | Station-aware KDS (Main kitchen, Indian, Chinese, Tandoor + *Unassigned*), new / preparing / ready lanes, delayed + new highlighting, filters (station, order type, delayed, new), item-level and station-level actions, assign / claim, sound, full screen, availability drawer | `pages/kitchen/Display.jsx`, `services/kitchen/tickets.js` |
| 7.2 Delayed orders | Configurable thresholds, one deduplicated in-app alert per ticket + station, auto-resolve, optional single escalation (off) | `services/kitchen/delays.js` |
| 7.3 Recipes & consumption | Versioned recipes on real inventory items, unit conversion, food cost, automatic consumption when a bill is finalised, history / retry / waive | `services/kitchen/recipes.js`, `consumption.js` |
| 7.4 Wastage & prep list | Wastage through the stock engine (ingredient or dish), reports; one preparation list per business date with planned vs actual | `wastage.js`, `prep.js` |
| 7.5 Chef performance | Transparent activity metrics derived from recorded actions; optional configurable indicator (off) | `performance.js` |

### Ticket lifecycle (design decision)
Phase 6's **one ticket per order round** (`orderRound` unique → duplicate sends cannot create tickets) is **kept**. Each ticket item now has its own `status` (Queued → Preparing → Ready → Served, or Cancelled), its station (snapshotted from `MenuItem.station` when the order is sent) and who/when. A ticket's `status` is **derived** from its non-cancelled items (never set independently), so one station finishing never marks the whole ticket Ready, and Ready ≠ Served (serving stays front-of-house, `restaurant.orders`). The KDS shows a **station slice** of a ticket, so each station sees and acts on only its own items. Two stations updating one ticket at the same moment are protected by an optimistic `rev` counter with retry. The Phase 6 ticket-level endpoint `POST /restaurant/tickets/:id/status` still works (it moves every open item). Every transition records who and when (`history`, item `startedBy/readyBy`, audit log). Tickets created before Phase 7 are read as "item status = ticket status" and back-filled by a migration.

### Station configuration
The PDF lists the four stations but marks the item → station mapping **TBC**, so nothing is pre-assigned. Items without a station appear under **Unassigned** (visible to users who may see all stations or assign stations); a manager can route an item on a live ticket (`PATCH /kitchen/tickets/:id/items/:itemId/station`) or assign stations in bulk in **Kitchen → Settings → Stations**. A user with `kitchenStations` set (Users form) sees/acts only on those stations unless their role has `kitchen.allStations`; no stations = not restricted.

### Delay thresholds & alerts (all provisional — PDF: limit, recipients, escalation are TBC)
Delayed = a station's share is Queued/Preparing and more than its limit has passed since the ticket was queued. Limit precedence: **station value → order-type value (if enabled) → default** (default **20 min is a provisional starting value, not hotel policy**). Stored in `Property.settings.kitchen`. Recipients = configurable roles and/or people (provisional default: Kitchen Manager, Restaurant Manager) via the existing in-app notifications; **no SMS/WhatsApp/e-mail**. Spam control: `KitchenDelayAlert.key = ticket:station` is unique, so repeated sweeps (30 s interval + board refresh) create one alert; it resolves on Ready/Cancelled/re-route. Escalation: off; when on, one extra alert N minutes after the first.

### Recipes & food cost
One recipe per menu item; ingredients are `InventoryItem`s with a quantity and any unit the item can convert from (existing conversion engine; invalid conversions, zero quantities, inactive/unknown items and duplicate lines are rejected). `yield` = how many servings the listed quantities make. Every create/edit/activation bumps `version` and writes an immutable `RecipeVersion`.
**Food cost % = (ingredient cost ÷ selling price) × 100**, selling price excluding tax; also shown: per-ingredient cost, cost per serving, gross contribution (price − cost). Ingredient cost uses the item's latest purchase price, else the weighted cost of stock lots on hand. If any ingredient has no cost on record the result is flagged **incomplete** and the percentage/contribution is *not* shown — a cost is never invented. Overheads, salaries and utilities are not included; this is not profit.

### Ingredient consumption — trigger, lifecycle, idempotency
* **Trigger: a restaurant bill is finalised** (Phase 6 `finaliseBill`, which also posts room-service bills to the folio). Not on draft orders, adding items, sending to the kitchen, Preparing, Ready or Served.
* **Only path to stock:** `services/inventory/stock.js` `postMovement` — type `Consumption`, source `kitchen`, department `Kitchen` (configurable), reference → the bill. The one engine change is additive: decrement ops now also record the lot's `unitCost` (cost basis).
* `KitchenConsumption` is **unique per bill** and is created (`Pending`) with a frozen snapshot of the recipes/quantities **before** the movement is posted; the movement's idempotency key is derived from that record. Crash after the stock change → the sweeper re-posts with the same key and the engine recognises it (no second deduction); crash before it → rolled forward once. A start-up and 2-minute sweep also picks up finalised bills that never got a record.
* The movement is all-or-nothing. **Billing is never blocked by a shortage:** the record becomes `Failed` (nothing deducted), Store/Kitchen managers with `kitchen.consumption.resolve` are notified, and they **Retry** after restocking or **Waive** with a reason (audited). Nothing is skipped silently. Menu items with no recipe → status *No Recipe* (listed in "menu items without a recipe").
* Split bills consume their own portions; **void → re-bill never double-consumes** (portions already consumed per order line are subtracted). A void does **not** auto-return stock (the food may be cooked) — use a stock adjustment (needs approval).
* **Bills finalised before Phase 7 are never consumed retroactively** (`consumption.enabledFrom` is stamped once by the migration; moving it earlier in Settings back-fills).
* Historical accuracy: each record keeps recipe version, ingredient quantities and the cost basis used; the food-cost report reads those snapshots, never today's recipe.

### Preparation vs sale vs wastage (no double deduction)
The preparation list records **planned vs actual/remaining quantities only and never touches inventory**. Ingredients leave stock at **sale**; thrown-away food leaves stock through **wastage**. A wasted *dish* writes off its recipe ingredients (they were never consumed by a sale); a wasted *ingredient* writes off that item. So an ingredient can be deducted by exactly one of: a sale, or a wastage record.

### Wastage
`POST /kitchen/wastage` requires an `Idempotency-Key`; a row (unique key) is created first and the stock-engine movement (`Wastage`, source `kitchen`) uses a derived key, so resubmitting never deducts twice. Department rules of the stock engine apply. Reasons are configurable (defaults are practical, not an official list; "Other" needs a note). Only notes can be corrected afterwards (history kept); stock mistakes are corrected with an inventory adjustment. Reports: daily, ingredient, station, reason, person; cost only where cost data exists (else flagged incomplete).

### Chef performance
Derived only from recorded actions: assigned/claimed tickets and items started/marked ready. Shared work counts for every participant (flagged), pre-Phase-7 tickets are "unattributed". Metrics: tickets handled, completed, avg total (queued→ready) and prep (started→ready) time, on-time rate (vs the station's current limit), delayed orders handled, cancelled (assigned), prep tasks assigned/completed, wastage records (context only). Averages are blank, not zero, when there is no data. The optional combined indicator is **off**, configurable, and labelled internal — the hotel has not decided how performance is measured.

### Permissions (all `kitchen.*`, assignable per role; defaults are editable, the PDF does not define create/edit/delete per role)
`view`, `allStations`, `update`, `assign`, `stations`, `recipes.view`, `recipes.edit`, `consumption.view`, `consumption.resolve`, `wastage.record`, `wastage.view`, `prep.manage`, `prep.work`, `performance.view`, `configure`. Defaults: Kitchen Manager all; Head Chef all except `configure` and `consumption.resolve`; Chef view/update/recipes.view/wastage.record/prep.work; Restaurant Manager view, all stations, stations, recipes.view, consumption.view, wastage.view, performance.view, configure; Store Manager recipes.view, consumption.view/resolve, wastage.view; General Manager / Owner everything. Availability reuses the Phase 6 `restaurant.availability` permission and the **same** `MenuItem.available` flag (no second flag; stock replenishment never re-enables an item). Every route is authorised on the server.

### Real-time
The app has no socket layer and none was added: the display **polls** `GET /kitchen/board` (default 5 s, 3–60 s configurable), pauses while the tab is hidden, refreshes on re-focus/online, cleans up its timers, and only announces tickets that were not on screen before (a reconnect never re-announces).

### New API (`/api/kitchen`, all authenticated)
`GET overview, board, staff, settings, delays, menu, ingredients, recipes, recipes-missing, recipes/:id, recipes/:id/versions, consumption, consumption/:id, consumption/food-cost, wastage, wastage/report, prep, prep/date/:date, prep/:id, prep-reference, performance, tickets/:id` ·
`POST tickets/:id/items/status | assign | unassign | claim, menu/stations, recipes, recipes/:id/active, consumption/:id/retry | waive, wastage, prep, prep/:id/tasks, delays/sweep` · `PUT settings, menu/:id/station, recipes/:id` · `PATCH tickets/:id/items/:itemId/station, wastage/:id, prep/:id, prep/:id/tasks/:taskId` · `DELETE prep/:id/tasks/:taskId`.

### New database models
`Recipe`, `RecipeVersion`, `KitchenConsumption`, `KitchenWastage`, `KitchenPrepList`, `KitchenDelayAlert`. Extended (backward compatible): `KitchenTicket` (item status/timestamps/actors, `rev`, `assignees`, `history`), `MenuItem` (`recipe` ref, station audit fields), `User.kitchenStations`, `Property.settings.kitchen`.

### Migrations / upgrading an existing database
`npm run seed:phase7` (in `server/`) or simply start the server — migrations are idempotent and additive: `phase7-role:<key>` (adds the new permissions to the **default** roles only; custom roles untouched), `phase7-ticket-item-status` (back-fills item status on old tickets), `phase7-consumption-start` (stamps the consumption start date once), plus index creation for the new collections. No data is deleted or reset; no demo data is required. `seedPhase7` also creates a demo **Head Chef** login (`headchef@awadhpalace.test`). Menu stations and recipes are **not** seeded (hotel decisions). No new environment variables.

### Phase 7 tests and verification (what was actually run)
Environment: no real `mongod` was available; everything ran against **FerretDB 1.24 (SQLite)** like earlier phases (see "Honest limits" below).
* `cd server && npm test` → **107 tests: 102 pass, 0 fail, 5 skipped** (Phases 1–6 regression + 31 new Phase 7 tests: 29 pass, 2 skipped).
* `cd client && node --test src/utils/*.test.js` → 7 pass. `npm --prefix client run build` → succeeds (PWA service worker generated).
* A fresh `npm run seed` + real `node server.js` was started and queried over HTTP (login, board, overview, settings, recipes, performance, 403s for unauthorised roles).
* **Not run / not verified:** the 5 skipped concurrency tests (3 from earlier phases, 2 new: parallel competing bills, same-key parallel wastage) need real MongoDB — forcing them on FerretDB showed over-consumption, which is the documented FerretDB limitation (its conditional updates are not atomic), not evidence either way for MongoDB. **The UI was verified by production build and by exercising its APIs; it was not clicked through in a browser in this environment.** Replica-set transactions are not required by Phase 7.

### Known limitations
* Concurrency guarantees rely on MongoDB's atomic conditional updates (same as Phase 4); verify with `FORCE_CONCURRENCY_TESTS=1` against a real MongoDB.
* A `Failed` consumption needs a person to retry/waive; failed ones are not auto-retried.
* No "undo ready" on the KDS; Ready → Preparing is intentionally not offered.
* Stock is not returned automatically when a bill is voided.
* Wastage amounts cannot be edited after posting (notes only).
* On-time rate uses the delay limit configured *today* for past tickets.
* One recipe per menu item; no sub-recipes; bar items are out of scope.
* Polling (not push) — up to `pollSeconds` of latency.

### Outstanding hotel decisions (PDF Q25–Q27, Q60 — all configurable, none invented)
1. How menu items map to stations (Settings → Stations; starts Unassigned).
2. The delayed-order time limit (provisional 20 min; per-station / per-order-type supported).
3. Who receives delayed-order alerts (provisional: Kitchen Manager, Restaurant Manager; in-app only).
4. Whether delayed alerts escalate (off).
5. Whether recipes/consumption apply to bar items (not implemented; Phase 8).
6. The kitchen's current missing-item inspection process (not implemented / not invented).
7. How chef performance is measured (transparent metrics only; indicator off).

## Phase 8 — Bar Management

Phase 8 extends Phase 1 (users, roles, approvals, audit, alerts) and Phase 4 (the stock engine). It adds **no** second inventory engine, approval system, ledger or notification system. It does **not** touch Phase 6 billing, guest folios or the Phase 7 kitchen consumption code (the only edit to an earlier phase's logic is a 6-line hook in `services/inventory/approvalHandlers.js`, described below).

### What was added
| PDF module | What you get |
|---|---|
| **8.1 Bar menu & drink orders** | Bar menu (`/bar/menu`) with 30 ml / 60 ml / full-bottle servings, prices, optional per-serving happy-hour price, mixers per serving, availability. Drink orders (`/bar/orders`): save, edit while open, serve, cancel; "Serve now" for fast service. Happy-hour pricing is **configurable and OFF** until the hotel sets a rule. |
| **8.2 Bottle & peg-wise inventory** | `/bar/inventory`: sealed bottles, opened ml, pegs left, mixers. Bottle-opening records. Opening / closing stock report, liquor stock report. All quantities are Phase 4 balances. |
| **8.3 Stock variance** | `/bar/variance`: count sealed bottles + ml in opened bottles + mixers; expected stock is derived from the ledger; bottle-, peg- and item-level variance; immutable history; alerts; variance → Phase 4 stock-adjustment request (needs approval). |
| **8.4 Complimentary, wastage, breakage** | Complimentary request → General Manager / Owner approval (common approval framework) → issue (stock deducted once). Separate wastage and breakage workflows that post Phase 4 `Wastage` / `Breakage` movements. |
| **8.5 Bartender shift closing** | `/bar/shifts`: start, count, close; bar-closing report; corrections by a manager with a reason, original figures kept. |
| Reports | Liquor stock, opening & closing, bottle/peg consumption, stock & peg variance, complimentary, wastage, breakage, shift closing, and a daily summary for Phase 12 / 13 (`/bar/reports`). |

### How bar stock works (read this)
* Total liquor on hand (sealed + opened) is **one normal Phase 4 balance in ml** in the department `Bar`. Only the Phase 4 movement engine changes it. Receive stock with the normal Stock In (e.g. 12 *bottles* → 9000 ml), transfer, adjust and count in Inventory & Stores as before.
* **Bottle capacity is per item**: it is the item's own explicit `bottle` conversion in Phase 4 (`1 bottle = 750 ml`, `1000 ml`, …). Set it in **Bar menu → Bottle sizes**. Nothing is hard-coded to 750 ml.
* A liquor item is "measured" (gets the sealed / opened / peg treatment) only if its category is a liquor category (default `Liquor`, configurable), its stock unit is **ml**, and it has a bottle capacity. A liquor-category item stored in bottles (like the Phase 4 demo "Whisky 750 ml (demo)") is simply counted in its own unit and shown as **Needs setup** — create it in ml to use pegs.
* **Opening a bottle** moves liquor from *sealed* to *opened* inside the bar layer (`BarOpenStock`, with its own ledger `BarOpenLedger`). It changes **no** Phase 4 quantity, so it can never be mistaken for consumption or wastage. Each opening is an immutable `BarBottleOpening` (who, when, bottles, capacity, Phase 4 total at that moment, opened pool before/after).
* `sealed = total − opened`. **Pegs (30 ml / 60 ml)** are poured from the opened pool; if the pool is too small the order is refused with *"Open a bottle first"* (or, if you switch on **auto-open** in settings, a recorded opening is created automatically). **Full-bottle** sales and sealed wastage/breakage take from sealed stock.
* Serving consumption: 30 ml → 30 ml, 60 ml → 60 ml, full bottle → the item's configured capacity. Mixers are deducted **only** if you configured them on the drink (quantity, unit, which servings). A drink whose consumption is not fully configured shows **Incomplete** and cannot be sold (unless you explicitly allow it in settings, in which case **no** stock is deducted and the line is flagged). A drink can be explicitly marked *Not stock-tracked*.
* **One deduction path**: `services/bar/core.js → consume()`. Order: pre-check → opened-pool decrement (single-document atomic, idempotent marker) → **one** Phase 4 movement (all-or-nothing, idempotent key) → ledger rows. If the Phase 4 movement is refused (e.g. insufficient stock) the pool decrement is reversed and nothing has changed. Keys are `bar-order:<id>:a<attempt>`, `bar-comp:<id>:a<attempt>`, `bar-loss:<id>:a<attempt>`; a failed attempt increments `attempt`, a repeated request reuses the key.
* **Idempotency**: creating an order, opening a bottle, requesting a complimentary drink, recording wastage/breakage and recording a stock count all **require an `Idempotency-Key`** (header, or `idempotencyKey` in the body). The same key returns the same record; serving/issuing an already served/issued record is a no-op.

### Stock variance (8.3)
* **Expected** = opening + received + sold + complimentary + wastage + breakage + adjustments + other, summed from the persisted Phase 4 ledger of the bar department (sales and complimentary are told apart by the movement `source`: `bar-sale` / `bar-comp`; wastage/breakage by Phase 4 type). Expected opened ml comes from `BarOpenLedger`. It is never typed in or estimated.
* A count records expected, counted and variance **at that moment** and is **immutable**. A variance never changes stock. To fix stock, press *Request adjustment* on the line → a normal Phase 4 `Stock adjustment` approval (General Manager / Owner). When approved, the Phase 4 balance **and** the opened pool are aligned to the count; when rejected nothing changes. The original expected / counted / variance stay on the record.
* Peg variance = variance ml ÷ peg size (default 30 ml, configurable). Bottle variance = variance ml ÷ bottle capacity.
* **Alerts** reuse Phase 1.6 in-app notifications (`type: bar_variance`) plus a `BarVarianceAlert` record with a unique key per variance event, so the same variance is never alerted twice. **Provisional until the hotel decides**: with no tolerance set, *every* difference is reported; with no recipients set, the alert goes to everyone holding `bar.variance.view` (flagged on the alert as "no recipients configured").

### Complimentary drinks (8.4)
Request (`bar.comp.request`) → `Complimentary drinks` approval (General Manager / Owner only — Bar Manager and Bartender cannot approve) → **Approved** (still no stock movement) → **Issue** (`bar.comp.issue`) → stock deducted once → **Issued**. Pending, rejected and withdrawn requests never touch stock; there is no endpoint that records a complimentary drink without a request. No monetary threshold or extra hierarchy is invented (the approval framework's thresholds stay TBC). The migration sets the stored rule `Complimentary drinks` to *required* if the database still had the old default.

### Wastage & breakage (8.4)
Two workflows (`/bar/wastage`, `/bar/breakage`) → Phase 4 movement types `Wastage` / `Breakage`, with reason (from a configurable list), notes, supporting reference, who/when, shift. Record either a **stock item** (opened or sealed bottle, mixer) or a **poured drink** (uses the drink's configured consumption). Records can never be edited or deleted (there is no such endpoint); an append-only addendum note is allowed; corrections are made with a stock adjustment (approval).

### Shifts (8.5)
`Start shift` snapshots the opening stock of every tracked bar item (liquor in the configured liquor categories + mixers in the tracked categories). `Close shift`: the bartender counts **blind** (managers see expected figures); closing requires a count of every item that had stock or movement; expected closing, variance, sales by measure, complimentary, wastage and breakage are stored. A closed shift cannot be closed again (409) and cannot be edited; `bar.shift.manage` can **correct** counts with a reason (≥10 chars) — the original figures stay in `corrections[].before`, a revision number increments, an audit entry and (if needed) a new alert are written. One live shift per bartender (unique partial index). Shift timings / number of shifts are **not invented**: `Property.settings.bar.shifts.definitions` is empty by default (free-text label); add definitions only when the hotel confirms them.

### Bar billing is NOT decided (PDF: "to be confirmed")
Every `BarOrder` carries `billing: { status: "Pending destination decision", destination: null }`. **Nothing** is posted to a restaurant bill, guest folio or payment, no tax is applied, and the room-number field on an order is a note only. The setting `billing.mode` cannot be set (the API rejects it) until the decision is made and the integration is built. `GET /api/bar/reports/daily-summary` exposes bar sales, complimentary, wastage, breakage, closed shifts and `unbilledOrders` in a stable shape for Phase 12 / 13.

### How to configure (Bar → Settings; permission `bar.configure`)
* **Happy hour**: add a rule (name, days, start/end time in hotel time, past-midnight windows supported, all drinks or selected drinks, *percent off* or *use each drink's happy-hour price*). No rule exists by default; until one is active the normal menu price applies everywhere and the UI says "Happy hour is not configured". The price is calculated on the backend when the order is saved and stored on the line (`basePrice`, `unitPrice`, `happyHour.rule`).
* **Variance**: liquor tolerance (ml), other-items tolerance (units), tolerance (% of expected), alert recipient roles. Empty = provisional behaviour described above.
* **Shifts**, **peg size**, **liquor / tracked categories**, **auto-open bottles**, **allow sales without consumption config**, **require open shift**, **wastage / breakage reasons**, **billing note**.
* **Bar menu**: Bar → Bar menu → *New drink*: choose "poured from bottles" and the liquor item, tick the servings you sell (30 ml / 60 ml / full bottle), set prices (and optionally a happy-hour price), add mixers only if the drink really uses them. *Bottle sizes* sets the capacity of each liquor item.

### Operating guide
1. Receive liquor in Inventory & Stores (Stock In to department `Bar`, unit `bottle`). 2. Bartender **starts a shift**. 3. **Open a bottle** (Bar → Bottle & peg stock) before pouring pegs. 4. Take orders → **Serve**. 5. Free drinks: **Request complimentary** → GM/Owner approves in Approvals → **Issue**. 6. Spills / breakage: Bar manager records them. 7. End of shift: **Count stock & close shift**. 8. Periodically: **Stock count & variance**; open the variance, *Request adjustment* if stock must be corrected.

### New API (`/api/bar`, all authenticated; permission in brackets)
`GET overview` `GET|PUT settings` `GET staff` · menu: `GET menu` `GET menu/:id` `POST menu` `PUT menu/:id` `POST menu/:id/available` (`bar.menu.manage` to change) `GET liquor-items` `PUT liquor-items/:itemId/capacity` · orders: `GET orders` `GET orders/:id` `POST orders` `PUT orders/:id/lines` `POST orders/:id/serve` `POST orders/:id/cancel` (`bar.orders`) · stock: `GET inventory` `GET openings` `POST openings` (`bar.bottles.open`) · variance: `GET variance/expected` `GET|POST variance` `GET variance/:id` `POST variance/:id/lines/:lineId/adjust` `GET variance/alerts` `POST variance/alerts/:id/acknowledge` · complimentary: `GET|POST complimentary` `POST complimentary/:id/issue` `POST complimentary/:id/cancel` · losses: `GET loss-reasons` `GET|POST wastage` `GET|POST breakage` `POST losses/:id/note` · shifts: `GET shifts/current` `GET|POST shifts` `GET shifts/:id` `GET shifts/:id/sheet` `POST shifts/:id/close` `POST shifts/:id/correct` · reports: `GET reports/{liquor-stock,opening-closing,consumption,variance,complimentary,wastage,breakage,shift-closing,daily-summary}`. Query filters (`from`, `to`, `item`, `user`, `status`, `reason`, `onlyVariance`) are validated; an invalid id is a 400.

### New permissions (`bar.*`, assignable per role; defaults follow the PDF "applicable roles" and are editable — the PDF does not define create/edit/delete rights)
`bar.view`, `bar.menu.manage`, `bar.orders`, `bar.bottles.open`, `bar.variance.{view,record,adjust}`, `bar.comp.{view,request,issue}`, `bar.loss.{view,record}`, `bar.shift.{work,manage}`, `bar.reports`, `bar.configure`. Defaults: **Bar Manager** all `bar.*` (+ `approvals.view`); **Bartender** `bar.view`, `bar.orders`, `bar.bottles.open`, `bar.comp.{view,request,issue}`, `bar.shift.work`; **Store Manager** `bar.view` (bottle inventory, view only); **General Manager / Owner** all. Complimentary-drink **approval** is the existing `approvals.approve` permission restricted by the approval rule to General Manager / Owner. Department scope: the `bar` module belongs to department `Bar` (Stores and Accounts may also use it). Permissions are enforced on the backend (tested), not just hidden in the UI.

### New database models
`BarMenuItem`, `BarOpenStock`, `BarOpenLedger`, `BarBottleOpening`, `BarOrder`, `BarComplimentary`, `BarLoss`, `BarReconciliation`, `BarVarianceAlert`, `BarShift` (`server/models/bar.js`; registered in `models/index.js`). `Property.settings.bar` holds the configuration. Counters: `BAR`, `BOP`, `BCM`, `BWS`, `BBK`, `BRC`, `BSH`.

### Migrations / upgrading an existing Phase 7 database
Start the server (or `cd server && npm run seed:phase8`): the migration registers the 16 `bar.*` permissions, adds them to the **default** roles that carry them (additive; custom roles and edits are never touched) and sets the `Complimentary drinks` approval rule to required. `seed:phase8` also creates **demo** data (create-if-missing, never deletes): Bar Manager + 2 Bartender logins, demo liquor items stored in ml (750 ml and 1000 ml bottles), a demo soda and a demo bar menu with **demo prices**. It does **not** configure a happy hour, tolerance, recipients, shifts, mixer quantities or a billing destination. Verified by upgrading a database seeded by the unmodified Phase 7 code (see below). For a fresh database use `npm run seed` (it now also runs Phase 8).

### Phase 8 tests and verification (what was actually run)
* Environment: **real MongoDB 7.0.34 (standalone)**, not FerretDB. Server `npm test` → **137 tests, 137 pass, 0 fail, 0 skipped** (Phases 1–7 regression = 107 tests, + **30 new Phase 8 tests** in `server/tests/phase8.test.js`). The concurrency tests (parallel serve / issue / create / close) ran because the database is a real MongoDB. Run: `cd server && MONGO_URI=mongodb://127.0.0.1:27017/awadh_test npm test` (the DB name must contain `test`; the tests wipe it) or just `node --test tests/phase8.test.js`.
* Phase 8 tests cover: menu create/update/duplicate/validation, per-item capacity, incomplete consumption refusal, unavailable items, normal-price fallback and client-price ignored, happy-hour rules (days, window, end-exclusive, overnight, scope, item price, validation, applied by the backend), bottle opening (no Phase 4 change, idempotent, limits), 30 / 60 / full-bottle deductions on 750 ml and 1000 ml items, "open a bottle first" refusal, auto-open, mixers (configured only), duplicate-request / retry / 8-way concurrent serve / 6-way same-key create, insufficient stock (no partial change, retry after restock), served-order finality, billing untouched (no folio / bill / payment created), permissions and department scope, expected-stock maths vs ledger, variance maths (ml / pegs / bottles), alert de-duplication, tolerance and recipient configuration, adjustment approval and rejection (stock and pool alignment), complimentary pending / rejected / approved-not-issued / issued once / concurrent issue / approver restriction, wastage & breakage (movement types, idempotency, immutability, audit, drink-based, reports separate them), shifts (one per bartender, expected derivation, blind count, close once, concurrent close, other bartender refused, correction with preserved original and audit), reports vs ledger, TBC configuration reporting.
* **Not run / limits:** the UI was verified by a successful **production build** (`cd client && npm run build`) but **not exercised in a real browser** (no browser available here); there are no client unit tests in the project. Multi-document transactions are not used (standalone MongoDB): safety comes from single-document atomic operations and idempotent keys, tested with parallel requests but **not with simulated process crashes**. Not load-tested.
* Upgrade path verified: a database seeded by the original Phase 7 code gained 16 permissions + 56 default-role grants + demo bar data; running the upgrade a second time changed nothing; existing items/users untouched.
* One pre-existing Phase 7 test was made independent of the calendar date (`phase7.test.js`, the chef-performance date window was hard-coded to 25 Oct – 3 Nov 2026 and failed on the unmodified Phase 7 code as soon as the clock passed 3 Nov). No assertion was weakened.

### Known limitations (Phase 8)
* Opened liquor is pooled **per item**, not tracked bottle-by-bottle (a bottle-opening record says which bottles were opened; the remaining ml per physical bottle is not tracked). Peg variance is therefore per item.
* The sealed / opened split exists only in the bar layer. A manual Phase 4 *Stock out* of Bar liquor reduces sealed stock; if it ever exceeds it the inventory screen flags the item (**Check**) and the opened pool is clamped to the total in calculations.
* A served order cannot be edited or cancelled (stock is already used): correct it with a stock adjustment (approval). Complimentary issues cannot be reversed either.
* A stock count snapshots expected stock when it is **recorded**; drinks served while counting is in progress are not reconciled — count when service is paused or use the shift close.
* Bar items use the same IST time zone as the rest of the application; happy-hour prices are decided when the order is saved.
* Tax: none is applied to bar sales (taxes are TBC, Q14). No PDF/WhatsApp export (Phase 15). Alerts are in-app only (channel TBC, Q42).
* Nothing stops a requester who also holds approval rights from approving their own complimentary request (the PDF defines no segregation rule).
* Bartenders can **issue** an approved complimentary drink by default (`bar.comp.issue`); remove it from the role if the hotel wants the Bar Manager to issue.
* Phase 4 liquor items stored in bottles must be re-created (or converted) in ml to use peg tracking.

### Outstanding hotel decisions (all configurable, none invented)
1. **Happy-hour timings and rules** (Q29) — no happy hour is active until configured.
2. **How bar sales are billed** — separate bill, room bill or both (Q28) — nothing is billed or posted; the integration is deliberately not built.
3. **Who receives stock-variance alerts** (Q29) — provisional: everyone with `bar.variance.view` until recipient roles are set.
4. **Stock-variance tolerance** (Q29) — provisional: every difference is reported until a tolerance is set.
5. **Shift definitions and any other operational rules** not in the PDF (number/timing of shifts, whether orders require an open shift, who may issue complimentary drinks, who counts stock, wastage/breakage reason lists, approval value thresholds) — settings / role permissions, defaults are editable demo values.
Also still open from earlier phases and affecting the bar: whether kitchen-style ingredient deduction applies to bar items and mixers (Q28 — mixers are only deducted where you configure them).

## Phase 9 — Purchase & Vendor Management

Department **Purchasing** · roles: Purchase Manager, Store Manager, department managers (requesters), General Manager, Owner · depends on Phases 1 & 4 · enables Phase 4 stock-in and Phase 12 vendor payments. All four PDF modules are implemented (`/purchase/*`). Phases 1–8 are unchanged except for the small additive edits listed under *Existing files touched*.

### What was added
| PDF module | What you get |
|---|---|
| **9.1 Purchase request & approval** | Multi-line requests (catalogue items **or** controlled non-catalogue lines — nothing is ever added to the catalogue automatically), draft → submit → approved / rejected, withdraw, cancel, version history, approval history. Approval uses the **Phase 1 approval framework** (type `Purchase`) — there is no separate approval system. Department budgets (configurable) with an overview. |
| **9.2 Quotation & comparison** | Vendor directory (never deleted, only deactivated), vendor quotations with frozen snapshots, side-by-side comparison screen (differences flagged, lowest price shown **for information only**), selection with mandatory reason and immutable selection history, supplier history with item price history. |
| **9.3 Purchase orders & goods receipt** | PO from an approved request (+ selected quotation), issue / controlled amendment / cancel / short-close, status derived from real quantities; goods receipt with ordered / received / accepted / rejected / previously-received / remaining quantities, batch & expiry, actual price; **accepted goods enter Phase 4 stock only through the stock engine**; rejected-goods register; purchase returns (accepted stock → Phase 4 Stock Out; rejected goods → record only, no stock movement). |
| **9.4 Vendor invoices & payments** | Invoices (duplicate vendor-invoice protection, server-computed totals, optional verification step, dispute, void with reason), reconciliation of order ↔ receipt ↔ invoice (never alters either), immutable payment ledger with reversals, overpayment impossible, balances derived from persisted records. |
| Reports | 14 reports (requests, approvals, budgets, quotations, comparison & selection, orders, pending deliveries, goods received, rejected goods, returns, invoices, outstanding vendor balances, payment tracking, vendor history) with filters, totals and CSV. The PDF lists no purchase reports (Q43), so they are provisional. |

### Request → stock → payment flow (PDF §9.6)
`Purchase request → approval → (quotations compared → selection) → purchase order → goods received → Stock-in (Phase 4) → [rejected → purchase return] → vendor invoice → payment tracking`.

### Integration design (read this)
* **Approvals.** Submitting a request claims it atomically (Draft → Pending Approval) and creates one approval via `approvals.createRequest`. The approval is tied to the request **version**. Any *material* change after submission (department, items, quantities, units, estimated prices) withdraws the pending approval or invalidates the approved one, keeps the submitted version in `versions[]`, bumps the version and returns the request to Draft: it must be re-submitted and re-approved. Notes-only changes never touch an approval. Rejected requests keep their reason and history. Once orders exist, items cannot change.
* **Stock.** `services/purchase/receipts.js` and `returns.js` never touch `StockBalance`/`StockLedger`. They call `stock.postMovement` with stable keys `grn:<receiptId>:stock-in` and `prt:<returnId>:stock-out`. Unit conversion, lots/expiry, FEFO and purchase-price history are the existing Phase 4 behaviour (price history records the **actual** receipt price, ex-tax; taxes/charges are not allocated into item cost).
* **Exactly-once without transactions** (the app must run on a standalone MongoDB). Receipt row inserted first (unique idempotency key) → **one conditional atomic update on the order** (every line must still have enough outstanding quantity *and* the receipt's marker must be absent; it writes the quantities and the marker together) → Stock-in with the stable key → receipt flips to Posted once. A failed stock-in leaves the receipt **Stock-in Failed** with the quantities reserved (nobody can receive them twice) and the order status unchanged; *Retry*, re-sending the same request, or the start-up / 2-minute sweeper resumes it without duplicating stock. A failed receipt can be voided only while no stock was added (quantities go back). Returns and payments use the same pattern (guard + marker on the receipt / invoice).
* **Over-receipt is not supported**: a receipt can never exceed the order's outstanding quantity. Rejected quantity stays outstanding (vendor replacement arrives as a new receipt) until the order is closed (explicit, reasoned *short-close*).
* **Money** is integer paise (`*Minor`), computed on the server with the Phase 6 money utility (`BigInt` for quantity × price); the API also returns rupee twins. Client-sent totals are ignored.
* **Payments / Phase 12 boundary.** `VendorPayment` rows are immutable (`Payment` | `Reversal`, positive `amountMinor`); a mistake is corrected by a reversal (reason + `purchase.payment.reverse`). Phase 12 should *read* `GET /api/purchase/finance/payables`, `GET /api/purchase/finance/payments`, the `VendorPayment`/`VendorInvoice` collections, or subscribe to the in-process events `vendor.payment.recorded` / `vendor.payment.reversed`. No bank accounts, revenue, GST, P&L or reconciliation were built.
* **Budgets.** `totalCommitment = approved-but-not-yet-ordered + purchase-order commitments + invoices that have no order`. Requested (pending), received, invoiced and paid are shown separately ("of which") and are never added, so one purchase is never counted twice. A budget's figures are attributed by the date of each stage record (request date, PO date, receipt date, invoice date, payment date) and by department.
* **Where goods are received.** Default receiving store is `settings.purchase.order.defaultDeliverTo` (**Stores**) unless the order names another stock department (e.g. **Bar** — bar stock stays ordinary Phase 4 stock; there are no purchase- or bar-specific balances). The Store Manager can choose a department per receipt line.
* **Department scoping.** Users with only `purchase.view` (department managers) see and edit **their own department's** requests and budget; vendors, quotations, orders, receipts, invoices and payments need `purchase.viewAll`. Enforced in the services, not only in the UI.
* **Documents.** PDF/JPEG/PNG/WebP/GIF attachments on vendors, requests, quotations, orders, receipts, returns, invoices and payments (identified by content, 8 MB, append-only, served through the existing authenticated `/api/files/:id`).

### Decisions the PDF leaves open — all configuration, none invented (Purchase → Settings, `purchase.configure` = General Manager / Owner)
| Open item (PDF) | What the system does |
|---|---|
| Purchase approval process, thresholds, exact hierarchy (Q32, Q41) | Approval is **always required** (PDF §8). Until configured, **any one of Purchase Manager / General Manager / Owner** can decide, for any value; the setting shows *"Provisional — not configured"*. Optional value-based levels (`approvalRules.Purchase.thresholds`, edited in Settings) pick the approver roles by request value; none exist by default. One decision per request — a multi-step chain was not invented. While levels exist an estimated price is required on every line. |
| Requester approving their own request | Allowed by default (the PDF gives no rule); switchable in Settings. |
| Department budgets: periods, owners, amounts, enforcement (Q32) | No budget exists until someone creates one (department, name, amount, start/end dates, free "period" label). With no budget the screens say **"Budget not configured"** and nothing is blocked. Enforcement: `off` (default) / `warn` / `block`, checked when a request is submitted and when an order is issued, only where a budget covers the date. |
| Number of quotations / lowest-price rule | None. A direct order (no quotation) is allowed unless Settings requires a selected quotation. |
| Payment terms, credit periods, payment methods, tax rules | Optional vendor information only. Payment methods default to the property-wide list (itself a demo default); override in Settings. Tax appears only where a vendor/quotation/invoice states it. |
| Invoice approval / verification | Off by default; when on, an invoice must be verified before it can be paid. Price tolerance: none (every difference is flagged). |
| Approval for vendor payments | Not applied (not listed in PDF §8). Phase 12 decides. |

### New API (`/api/purchase`, all authenticated; permission in brackets)
Overview/settings: `GET overview`, `GET|PUT settings [view|configure]`, `GET items`, `GET departments` [view]. Requests: `GET|POST requests`, `GET|PUT requests/:id`, `POST requests/:id/{submit,withdraw,cancel}` [request.create], `GET requests/:id/comparison`, `POST requests/:id/select-quotation` [quote.manage]. Budgets: `GET budgets[/overview]`, `POST|PUT budgets[/:id]` [budget.manage]. Vendors: `GET|POST vendors`, `GET|PUT vendors/:id`, `POST vendors/:id/active`, `GET vendors/:id/history`. Quotations: `GET|POST quotations`, `GET|PUT quotations/:id`, `POST quotations/:id/withdraw`. Orders: `GET|POST orders` (**Idempotency-Key required**), `GET orders/:id`, `POST orders/:id/{issue,amend,cancel,close}`, `GET orders/:id/invoice-draft`. Receipts: `GET|POST receipts` (**key required**), `GET receipts/:id`, `POST receipts/:id/{retry,void}`, `GET rejected-goods`. Returns: `GET|POST returns` (**key required**), `POST returns/:id/{retry,void}`. Invoices: `GET|POST invoices`, `GET|PUT|PATCH invoices/:id`, `POST invoices/:id/{record,verify,dispute,resolve-dispute,void,reconcile}`, `GET invoices/:id/reconciliation`. Payments: `GET|POST payments` (**key required**), `POST payments/:id/reverse` (**key required**). Phase 12 read models: `GET finance/payables`, `GET finance/payments`. Reports: `GET reports`, `GET reports/:key[?format=csv]`. Documents: `GET|POST files/:type/:id`.

### New permissions (`purchase.*`, editable per role; defaults follow the PDF "applicable roles")
`view`, `viewAll`, `request.create`, `budget.manage`, `vendor.manage`, `quote.manage`, `order.manage`, `receive`, `return`, `invoice.manage`, `payment.record`, `payment.reverse`, `reports`, `configure`. Defaults: department managers (Front Office, Housekeeping, Restaurant, Kitchen, Bar, Store, Purchase) → `view` + `request.create`; **Purchase Manager** → quotations, orders, returns, invoices, payment tracking, reports **and** `approvals.approve/reject` (a named purchase approver); **Store Manager** → `viewAll`, `receive`, `return`; **Accounts Manager** → `viewAll`, invoices, payments + reversal, reports; General Manager / Owner → everything. The migration is additive and one-time per default role: custom roles and edited roles are never overwritten, and an approval rule the hotel already configured is left alone.

### New database models
`Vendor`, `PurchaseBudget`, `PurchaseRequest`, `VendorQuotation`, `QuotationComparison`, `PurchaseOrder`, `GoodsReceipt`, `PurchaseReturn`, `VendorInvoice`, `VendorPayment` (`server/models/purchase.js`). `Attachment.entityType` gained the purchase types; `Property.settings.purchase` holds the settings. No stock collections were added.

### Existing files touched (all additive)
`config/permissions.js` (14 permissions, role bundles, `purchase` module mapping, Purchase approval default = required + the 3 named approvers), `models/{index,Attachment,Property}.js`, `services/settings.js`, `services/storage.js` (`validateDocument`: PDF + images), `app.js` (accept `application/pdf` bodies), `routes/index.js`, `controllers/housekeepingController.js` (`/files/:id` also serves purchase documents with purchase access rules), `migrations/index.js`, `server.js` (sweeper), `seed/*` (+`seedPhase9.js`, 2 clearly-labelled **demo vendors**, no budgets/thresholds/terms), client `App.jsx`, `AppLayout.jsx` (Purchase nav group), `Approvals.jsx` (link to the request).

### Upgrading an existing Phase 8 database
`npm run seed:phase9` (or just start the server — migrations run on boot): registers the permissions, grants them to the default roles once, and switches the Purchase approval rule to *required* with the three named approvers **only if it still holds the untouched Phase 1 default**.

### Phase 9 tests and verification (what was actually run)
* **Server:** `cd server && npm test` → **182 tests, 182 pass, 0 fail, 0 skipped** (137 Phases 1–8 regression + **45 new** in `tests/phase9a.test.js`, `tests/phase9b.test.js`), against a **real standalone MongoDB 8.3.7** (conda-forge build; Phases 1–8 were previously verified on 7.0). Includes **real concurrency tests**: 8 parallel retries of one receipt, 8 parallel receipts of the same outstanding quantity (exactly 1 succeeds, 7 voided), 8 parallel returns, 8 parallel payments (overpayment impossible), and simulated interruptions of stock-in / stock-out / payment with retry, resume and sweeper. They cover every bullet of the brief's test list: requests (multi-line, validation, scoping, submission, approval/rejection history, stale-approval invalidation, conversion), approval (three approver roles, unauthorised refused, configurable tiers, unconfigured never auto-approves), budgets (none configured, calculations, **no double counting across request→order→receipt→invoice→payment**, enforcement off/warn/block, history), vendors/quotations (duplicates, deactivation, multi-quote, comparison, snapshots, history), orders (from approved only, price snapshot, duplicate protection, status from quantities, partial receipt, amendment/cancel), receipts/inventory (accepted/rejected/mixed, unit conversion, price history, batch/expiry, duplicate receipt/stock-in, interrupted retry, Bar), returns (eligibility, rejected-without-stock-out, duplicates), invoices/payments (duplicate reference, reconciliation, partial/full/over payment, reversal, verification, Phase 12 read model), reports, documents, migration.
* **Client:** `vite build` succeeds. The 29 purchase screens were rendered in jsdom against the **real running API with seeded data** (29/29 show real content, no React warnings), and three form flows were driven end to end (raise + submit a request; receive goods incl. rejection-reason rule; reject an overpayment then pay) and verified through the API (3/3). That harness is not part of the repo (it needs a live server). **Not done:** no real browser, no visual / mobile-layout review, no screen-reader pass — please review the screens on a phone and tablet.

### Known limitations (Phase 9)
* **Order amendments are not crash-safe against the request's remaining quantity.** The order update is guarded and versioned, but the matching reserve/release on the purchase request is a separate guarded update; a process crash exactly between the two could leave the request's remaining quantity off by the amended amount (order creation/cancellation use exactly-once markers and are safe). Rare, visible, and correctable by cancelling/re-creating the order.
* The "Posting" sweeper runs at start-up and every 2 minutes; until then an interrupted receipt shows as pending (the Retry button does it immediately).
* Returns are made against a **completed** (Posted) receipt only. A returned *accepted* quantity does not re-open the order's outstanding quantity (net received is shown; ask for a replacement via a new order or amendment).
* Quotation selection is per request (one whole quotation), not per line; a request can still be split across several orders.
* Budget enforcement is evaluated when a request is submitted and when an order is issued (not on every later change). Pending requests count toward *exposure* for enforcement but not toward the *commitment*.
* No hard delete anywhere; mistakes are voided/reversed with a reason. No e-mail/WhatsApp sending of purchase orders (not requested). No PDF print layout for purchase orders (CSV only for reports).
* Per-role create/edit/delete rights are not defined in the PDF; the defaults above are editable demo defaults.

### Outstanding hotel decisions (PDF Q32, Q41, Q43 — all configurable, none invented)
Who approves at which value and what happens if an approver is unavailable · how department budgets are set, their periods and owners · whether a minimum number of quotations is wanted · payment terms / credit periods / payment methods / tax rules · whether invoices need verification · whether vendor payments need approval · which purchase reports are actually needed.


## Phase 10 — Maintenance

Adds the four modules of PDF Phase 10 on top of the approved Phase 1–9 baseline. Nothing was rewritten: maintenance **uses** the existing room-status service, the Phase 4 stock engine, the Phase 1 notification / audit / permission systems and the existing photo storage.

### What is implemented
| PDF module | Implemented |
|---|---|
| **10.1 Issue reporting & categories** | Issues with unique reference `MNT-0001`, title, description, the ten PDF categories (fixed list), **priority** and a **separate urgent flag**, department, location, optional room, optional equipment (not required), reporter taken from the login, attachments/photos, notes, status history. Urgent issues create an **immediate in-app notification**, exactly once per marking (atomic claim; retries and double clicks cannot notify twice); the notification event is recorded on the issue and audited. Retried submissions are de-duplicated by `Idempotency-Key` (the web form sends one). |
| **10.2 Technician assignment & repair** | Assign / reassign (full assignment history), technician sees only issues assigned to them, lifecycle **Reported → Assigned → In Progress → Awaiting Verification → Verified** plus **Reopened** / **Cancelled**. *Technician completion never verifies*: a different, authorised manager verifies (or sends back with a reason). Before / after / fault photos (existing upload validation, 8 MB limit, real image type checked, access limited to people who can see the issue). **Spare parts** are Phase 4 `Consumption` movements of **Maintenance** stock only (never a direct balance write; idempotent; no negative stock; unit conversions through the existing engine; pick list shows what is on the shelf). **Repair cost** in integer paise with history and audit. |
| **10.3 Room impact & history** | A manager with `maintenance.roomStatus.manage` can put the room **Out of Order** or **Maintenance Required** from the issue (changes go through `roomStatus.setRoomStatus`, so Phase 2 history, availability and reservation protections apply). Release happens only on manager verification, cancellation, or an explicit audited manual release. The room's drawer shows **Maintenance history** (issue, category, priority, dates, technician, status, parts, cost, verification, before/after photos, hold/restore events), kept after closure. |
| **10.4 Preventive maintenance** | Equipment register (hotel's own data - nothing pre-filled), schedules with configurable frequency (day / week / month / year × N), first and next due date, optional usual technician, active / inactive, occurrence history, **upcoming / due today / overdue** board, manager-triggered generation of a work item from a due schedule (idempotent: `(schedule, due date)` is unique), completion recorded on manager verification, next due date calculated, optional auto-generation (off by default). |

### Room-status rules (enforced in `services/maintenance/roomImpact.js`)
* A technician marking work complete does **not** touch the room. Only manager verification (or explicit manual release) lets it go.
* The room is restored only when **no other** maintenance issue still holds it.
* A room that was Blocked / Out of Order for an **unrelated reason** (or that someone changed by hand afterwards) is never released by closing a maintenance issue - such an issue only *shares* the hold.
* Restoring uses `roomStatus.releaseToSafeStatus`: a room that was dirty / being cleaned goes **back into the housekeeping cycle** (a cleaning task is re-created; supervisor inspection still decides when it is ready), never straight to ready. Check-in and availability keep refusing Out of Order / Maintenance Required rooms.
* The generic `PATCH /rooms/:id/status` refuses to release a room that an unresolved maintenance issue holds (409 naming the issue). With no maintenance issue the Phase 2 behaviour is unchanged.
* Occupied rooms cannot be taken out of service through maintenance. Future reservations are **not** cancelled (the API returns them as `affectedReservations`).

### API (`/api/maintenance`)
`GET meta · overview · technicians · parts/pick · repair-costs · settings` · `PUT settings` · `GET rooms/:roomId/history`
`GET|POST issues` · `GET|PATCH issues/:id` · `POST issues/:id/{urgent,notes,assign,start,complete,verify,reject,reopen,cancel,photos?kind=fault|before|after,parts}` · `GET issues/:id/parts` · `PUT issues/:id/cost` · `POST issues/:id/room/{apply,release,sync}`
`GET|POST equipment` · `GET|PUT equipment/:id` · `POST equipment/:id/{deactivate,activate}`
`GET|POST schedules` · `GET schedules/due` · `POST schedules/generate-due` · `GET|PUT schedules/:id` · `POST schedules/:id/{deactivate,activate,generate,skip}`
Photos are read through the existing `GET /api/files/:id` (now also authorising maintenance photos by issue visibility). `POST issues` accepts an optional `housekeepingReport` id (**explicit** link of a damage report to an issue, once per report); damage reports never create issues automatically.

### Permissions (16, `maintenance.*`)
`issue.view` (own department / own reports / assigned to me) · `issue.viewAll` · `issue.create` · `issue.edit` · `issue.urgent` · `issue.assign` · `issue.updateStatus` (cancel / reopen) · `repair.update` (technician work on **assigned** issues; also what makes a user assignable) · `repair.verify` · `equipment.view` · `equipment.manage` · `schedule.view` · `schedule.manage` · `roomStatus.manage` · `reports.view` (dashboard, repair-cost listing) · `configure`.
Holders of `viewAll / assign / verify / updateStatus / reports.view / configure` see every issue; everyone else sees only issues assigned to or reported by them, plus (with `issue.view`) their own department's. Other departments' issues answer 404.
**Demo defaults (editable under Roles - the PDF gives roles but not rights):** department managers (Front Office, Housekeeping, Restaurant, Kitchen, Bar, Accounts, Store, Purchase, Sales, Banquet) get `issue.view/create/urgent`; Front Office Manager also `issue.viewAll` and `roomStatus.manage`; **Technician** gets `issue.view`, `repair.update`, `equipment.view`, `schedule.view`; General Manager and Owner hold everything (assign, verify, cancel/reopen, schedules, equipment, settings). **No Maintenance Manager role is created.**

### Configuration - everything the PDF marks "to be confirmed" (Settings → Maintenance settings, `Property.settings.maintenance`)
* **What counts as urgent (Q33):** *nothing is automatic by default.* An authorised user marks an issue urgent. Optional rules (priorities / categories) can be switched on; they are empty and off until the hotel decides.
* **Who is notified (Q33):** configurable roles and/or people (in-app only; no WhatsApp / SMS / email). **Until configured**, the alert goes to everyone holding the fallback permission `maintenance.issue.assign` (General Manager and Owner by default) - a permission, not a hard-coded person.
* **Who verifies (Q33):** the `maintenance.repair.verify` permission (General Manager / Owner by default); optional `eligibleRoles` narrows it; by default the technician who completed a repair cannot verify it.
* **Technicians are system users (Q33):** assignment only accepts active users whose role holds `maintenance.repair.update` (the Technician role). There is no password workaround; create real technicians under Settings → Users with the Technician role (`npm run seed:phase10` adds two *demo* technician logins).
* **Repair cost → expenses (Q33):** **not** posted anywhere. `GET /maintenance/repair-costs` is a read-only listing (integer paise, `issueId` as stable key) and the event `maintenance.repair.verified` is published for a future Phase 12; no finance record or ledger exists.
* **Equipment list & frequencies (Q34):** none pre-filled or assumed; a schedule without a valid frequency and due date is saved but never generates work. Equipment category uses the ten PDF categories.
* Priority labels (Low / Medium / High / Critical) are provisional and editable; **no SLA or response time** is attached.

### Using it
1. *Equipment (optional):* Maintenance → Equipment → Register equipment. 2. *Report:* Maintenance → Report an issue (room and/or equipment optional; on a phone the form is one column with large controls). 3. *Assign:* General Manager (or anyone with `issue.assign`) opens the issue → Assign technician. 4. *Repair:* the technician opens **My repairs**, Start work, adds before photo(s), records spare parts and cost, adds after photo(s), Mark repair complete. 5. *Verify:* a manager opens the issue → Verify repair (or Send back). 6. *Room:* put the room on hold from the issue; it returns automatically on verification, through housekeeping. 7. *Preventive:* Maintenance → Preventive → New schedule; then **Create work** when it falls due.

### Upgrading an existing Phase 9 database
`npm run seed:phase10` (or simply start the server - migrations run on boot): registers the 16 permissions, grants them **once** to the default roles that carry them (additive; hand-edited roles and users are never reset), creates the indexes. Safe to run repeatedly (verified). It does not change rooms, stock, users, audit history, or create equipment / schedules / urgency rules. **Do not run the demo seed (`npm run seed`) against a real database.** New environment variables: none. Optional preventive auto-generation is a setting (off by default); the server timer only runs the same idempotent code.

### Phase 10 tests and verification (what was actually run)
* **Server:** `cd server && MONGO_URI=mongodb://127.0.0.1:27017/awadh_test npm test` → **212 tests, 212 pass, 0 fail, 0 skipped** = the **182 existing Phase 1–9 tests, unchanged** + **30 new** in `tests/phase10.test.js`, against a **real standalone MongoDB 8.3.7** (conda-forge build), so the concurrency tests ran for real (parallel identical urgent reports, parallel verification, parallel part use with one key, parallel schedule generation). Baseline before any change: 182/182.
* The 30 tests cover: room / equipment / general issues, all ten categories, priority, urgent flag, invalid references, forged-field rejection, department visibility; urgent notification once-only, configurable recipients and criteria; assignment / reassignment / history / visibility; invalid transitions, completion ≠ verification, unauthorised verification, rejection, configurable verifier list, self-verification block; photo validation (type, content, size) and access control; spare parts (stock, ledger row, box→pcs conversion, replay, shortage, other-department stock, non-maintenance items, concurrency); cost in paise with history and audit; room out-of-order → reservations blocked → manual release refused → technician cannot restore → verified restore; housekeeping return-to-cycle; unrelated Blocked / Out-of-Order preserved; several issues on one room; manual release, cancellation, occupied room; room-record history; explicit damage-report link; equipment register; schedules (inert when incomplete, validation, idempotent and parallel generation, completion, next due date, skip, regenerate after cancel, month-end arithmetic, inactive schedules / equipment); dashboard figures; migration idempotency (no Maintenance Manager role, nothing reset); settings; audit coverage; Phase 2 / 4 / 5 regression guards.
* **Client:** `cd client && npm run build` succeeds (Vite + PWA). JavaScript syntax of every server file was checked with `node --check`. `npm run seed:phase10` was run twice against the test database: 2 demo technicians created once, 0 equipment, 0 schedules.
* **Not run:** no browser / device testing of the new screens (they compile and use the same components as earlier phases, but no one has clicked through them); no FerretDB run for Phase 10; no load test.

### Known limitations and outstanding TBC (Phase 10)
* Maintenance screens have **not been exercised in a browser** (see above); photo capture on real phones is untested.
* Spare parts cannot be un-used from the maintenance screen (a wrong entry is corrected in Inventory with an adjustment / return); photos and notes are append-only.
* If the server crashes between "issue verified" and "room restored", the room stays on hold until someone presses **Sync room status** on the issue or another issue on that room is verified/cancelled (there is no background room sweeper); the verify response and the issue page say so.
* Preventive completion is recorded on manager verification; reopening a verified preventive item does not undo the schedule's completion. Missed intervals are not back-filled; the next date is the first one after both the due and completion dates (or completion + interval if the schedule counts from completion).
* The Housekeeping damage-report screen has no "Create maintenance issue" button yet; the link works through the API and `/maintenance/issues/new?report=<id>&room=<id>`. Automatic creation stays off (PDF: TBC).
* The Owner Dashboard "Maintenance issues" tile and PDF / WhatsApp maintenance reports belong to Phase 15 and are not built; the PDF lists no maintenance reports.
* Priority labels, urgency rules, notification recipients, verifying roles, equipment list, frequencies, and whether repair cost becomes an expense remain **to be confirmed by the hotel** (Q33, Q34).

## Phase 11 — Employee & Staff Management

Adds the five modules of PDF Phase 11 (pages 29–30) as a **native department of the existing app**, not a separate HR application. It reuses the Phase 1 `User` / `Role` / permission middleware, `audit()`, `notify()`, the `Attachment` + `storage.js` file layer, the `Counter` sequence, the `Property.settings` configuration pattern and the `once()` migration pattern. Nothing from Phases 1–10 was rewritten; the shared files that were touched are listed below and every change is additive.

### What is implemented

**11.1 Employee records** — directory with search, department / role / status / login filters and pagination · create / edit · employee code (`EMP-0001`…) · profile photo · contact, address, emergency contact, designation, date of joining, employment status, free-text employment type, notes · **per-record change history** · protected documents (upload with type + name, preview / download through the authenticated API, archive with a reason, audited) · employee ↔ Phase 1 login linkage: an employee may exist **without** a login; a login can be created together with the employee (needs `users.create`, obeys the "cannot grant permissions you do not hold" rule) or an existing login linked (needs `users.edit`). Changing the department or role of an employee who has a login changes the **login** through the same Phase 1 rules (needs `users.edit`, same grant rule, never your own login) and writes a `Users` audit entry. Employment status changes (Active / Inactive / Left) **never touch the login** unless the caller also ticks "deactivate login" and holds `users.delete`.

**11.2 Shifts & attendance**
* **Shifts** — the six PDF types: Morning, Evening, Night, Split, Custom, Rotating. **No timing is defaulted**: the hotel enters start / end times. Overnight shifts (end earlier than start) and split shifts (several intervals) are supported; a rotating shift is a cycle of other shifts and "off" steps counted from a chosen start date (no pattern is assumed). Assignments to one employee, several, or a whole department, are checked for overlaps (including an overnight shift spilling into the next day's shift) and are **all-or-nothing**. Daily / weekly / monthly / per-employee / per-department schedules; a conflicts view (overlapping shifts, a shift on a weekly-off day, a shift during approved leave).
* **Attendance** — manual marking (Present, Half Day, Absent, On Leave, Weekly Off) with check-in / check-out, "now" punches (IN / OUT / toggle), multiple sessions per day, missing check-in / check-out flags, **one record per employee per day** (unique index → no duplicates), corrections that need a reason and keep before / after + who + when, daily register, history with filters, monthly summary. Late / early are flagged **only if a grace period is configured** (blank = not configured = nobody flagged). An overnight shift belongs to the date it starts on; durations are exact instants (fixed hotel offset UTC+05:30, no DST).
* **Biometric** — see *Biometric integration boundary* below. **No device is connected.**
* **Leave** — request (own, or on behalf by a manager), type, dates, reason, Pending → Approved / Rejected / Cancelled, approver + timestamp + note, history, department overview, calendar with overlapping-leave highlighting, idempotent submit. **No entitlement, quota, paid / unpaid or carry-forward rule exists.** Decisions are held by the permission `staff.leave.decide` (department-scoped); nobody can decide their own request. They are deliberately *not* routed through the §8 `ApprovalRequest` list, whose approvers are fixed to General Manager / Owner and which does not contain leave — doing so would have invented an approval hierarchy.
* **Weekly off** — per-employee days (any number, not "Sunday for everyone"), effective-dated history, calendar, clash with assigned shifts is refused unless explicitly forced.
* **Overtime** — created from an attendance day; the server computes scheduled / actual / overtime minutes (the client cannot send numbers). Approval only if switched on in settings. Recalculated if the attendance is corrected. **No pay rate, multiplier or salary link exists.**

**11.3 Salary information** — *record only*. Salary type, amount (integer paise), components, effective date, notes; every revision is its own record, edits keep before / after in the revision's history. Four permissions: `staff.salary.view / create / edit / history` (+ `staff.salary.report`). **Only Owner and General Manager** (who hold every permission) have them by default; Accounts Manager is TBC so it has none until you grant it in Settings → Roles. Nobody can create or edit **their own** salary record. Salary lives in its own collection and in no other API response (verified by test across employee, dashboard, report, attendance and self-service endpoints). **The audit log records what changed (field names, effective date) but never the amounts**, so `audit.view` alone cannot reveal salary. Not built, by design: payroll, payslips, disbursement, PF / ESI / TDS, deductions, overtime-to-pay.

**11.4 Performance · Warnings · Training · Resignation** — practical record keeping, no invented procedures.
* *Performance*: review date / period, reviewer, notes, strengths, improvements, goals (with done flag), status (Draft / Completed), history, department overview. An optional rating is **refused until the hotel configures a scale**.
* *Warnings*: category (configurable list), description, reason, issued by, attachments, acknowledgement (recorded by a manager or by the employee, with a response), withdrawal with a reason. The employee is notified and can read **only their own**.
* *Training*: title, category, trainer, dates, participants with per-person completion, certificates, upcoming list. Participants see only their own row.
* *Resignation*: submitted → acknowledged → accepted / declined / withdrawn → relieved. **Creating or accepting a resignation changes nothing about the employee or the login.** "Relieving" (marks the employee *Left*) is a separate step needing its own permission `staff.resignation.relieve` and an actual date; deactivating the login is a further explicit option needing `users.delete`. One live resignation per employee. No notice period, auto-acceptance or clearance workflow.

**11.5 Task assignment & completion proof** — a separate employee-task system (it does **not** replace Phase 5 housekeeping tasks or Phase 10 repairs, which are untouched; a task may only *point* at one). Only holders of `staff.task.assign` create / assign / edit / reassign / review / reopen / cancel. The assignee must belong to the task's department, be active, have a login, and that login's role must hold `staff.task.work`; nobody assigns to themselves. **Department reach**: a manager assigns inside their own department; `staff.task.assignAll` (General Manager / Owner) reaches everywhere; Settings → Staff settings → Tasks lets you grant a specific role extra departments (the PDF leaves "which managers may assign to which departments" TBC, so the default is *own department only*). Workflow: **Assigned → In Progress → Submitted → Completed**, with **Reopened** and **Cancelled**. Completion is an explicit **Submit**; opening a task never completes it. Proof = photo(s) and / or a note and / or a completed checklist (required by default, can be waived per task; manager review is the default and can be switched off per task). Every transition is a guarded atomic update, so double taps and races produce one transition and one notification; creating is idempotent. History, proof photos (stored privately), reassignment trail, due-soon and overdue reminders (once per task), board of pending / in-progress / overdue / completed / reopened by employee and department. The employee screen (`/staff/my-tasks`) is phone-first.

**Dashboard & reports** — `/staff` shows real counts only: employees by status and department, today's scheduled shifts, attendance summary, absent and on-leave lists, upcoming weekly offs, overtime, pending leave, tasks, upcoming training, recent activity; date and department filters (a department manager cannot widen scope with a filter). **Twelve reports** (employee directory, department-wise employees, attendance, shift schedules, leave, weekly offs, overtime, tasks, performance, training, warnings, resignations) with filters and **CSV export (formula-injection safe)**, plus a separately permission-protected **salary report**. PDF / WhatsApp sharing of reports belongs to Phase 15.

**Notifications** (in-app only; no WhatsApp / SMS / e-mail is invented): task assigned / reassigned / updated / cancelled / submitted / approved / reopened / due soon / overdue, leave submitted (to the department's approvers only) and decided, shift assigned / changed / cancelled, weekly-off updated, attendance corrected, overtime pending / decided, warning recorded, training scheduled. Notifications carry an optional `dedupeKey` (new, additive) so retries and repeated sweeps never notify twice.

### Biometric integration boundary — what exists, and what the hotel must supply
The PDF confirms biometric attendance but leaves **the device and how its data reaches the system TBC (Q35)**. Nothing here assumes a vendor, protocol or SDK, and **no live integration is operational**. What is built:
* an **adapter interface** (`services/staff/biometric.js → registerAdapter`) that turns a provider payload into normalised events; only a **generic JSON / CSV** adapter ships;
* a **secure push endpoint** `POST /api/staff/biometric/ingest` authenticated by a per-device key in `X-Device-Key` (shown once, stored only as a SHA-256 hash, rotatable, disable-able; a user JWT is not accepted);
* a **file import** (CSV `externalId,timestamp,direction` or JSON `{events:[…]}`) for `staff.attendance.import` holders;
* validation (timestamp with a time zone, not in the future, not older than 400 days, ≤ 1000 events per call), **duplicate prevention** (hash of device + id + time + direction), mapping of device IDs to employees (`biometricIds`, unique), applying punches to attendance (overnight / missing-punch aware), import history, per-row error reporting, and a **review queue** for unmatched or ignored events (assign + remember the ID, or dismiss with a note, re-match after mapping).

To go live the hotel must tell us: the device model / provider; how data can leave it (push to a URL, file export, vendor API); the identifier format it uses; and whether it records IN / OUT or only a time. A vendor adapter is then a small file.

### Routes (frontend)
`/staff` (dashboard) · `/staff/my` (my space) · `/staff/my-tasks` · `/staff/employees[/new|/:id|/:id/edit]` (profile tabs: overview, documents, shifts & weekly off, attendance, leave, salary, performance, warnings, training, resignation, tasks, record history) · `/staff/shifts` (schedule, shift types, assignments, conflicts) · `/staff/attendance` (register, history, monthly) · `/staff/leave` · `/staff/weekly-off` · `/staff/overtime` · `/staff/tasks[/:id]` · `/staff/performance` · `/staff/warnings` · `/staff/training` · `/staff/resignations` · `/staff/salary` · `/staff/biometric` · `/staff/reports` · `/staff/settings`. Employees whose only access is self-service land on `/staff/my-tasks` (or `/staff/my`).

### API (`/api/staff`, all authenticated except the device-push endpoint; 114 routes)
Bodies are validated with strict schemas (unknown fields are rejected — no mass assignment). Out-of-scope records answer **404**, not 403, so existence is not revealed.

**/api/staff/biometric**

| Method | Path | Permission (any of) |
|---|---|---|
| POST | `/api/staff/biometric/ingest` | none (device key) |
| GET | `/api/staff/biometric/info` | staff.attendance.import / staff.biometric.manage |
| GET | `/api/staff/biometric/devices` | staff.biometric.manage / staff.attendance.import |
| POST | `/api/staff/biometric/devices` | staff.biometric.manage |
| POST | `/api/staff/biometric/devices/:id/rotate-key` | staff.biometric.manage |
| POST | `/api/staff/biometric/devices/:id/deactivate` | staff.biometric.manage |
| POST | `/api/staff/biometric/devices/:id/activate` | staff.biometric.manage |
| POST | `/api/staff/biometric/import` | staff.attendance.import |
| GET | `/api/staff/biometric/imports` | staff.attendance.import |
| GET | `/api/staff/biometric/events` | staff.attendance.import |
| POST | `/api/staff/biometric/events/:id/resolve` | staff.attendance.import |
| POST | `/api/staff/biometric/reprocess` | staff.attendance.import |

**/api/staff/meta**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/meta` | staff.self.view / staff.employee.view / staff.dashboard.view / staff.task.work / staff.leave.request / staff.task.assign / staff.configure |

**/api/staff/dashboard**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/dashboard` | staff.dashboard.view |

**/api/staff/me**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/me` | staff.self.view |

**/api/staff/settings**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/settings` | staff.configure / staff.employee.view / staff.leave.request / staff.task.assign / staff.self.view |
| PUT | `/api/staff/settings` | staff.configure |

**/api/staff/employees**

| Method | Path | Permission (any of) |
|---|---|---|
| POST | `/api/staff/employees/backfill` | staff.employee.create **and** staff.employee.viewAll |
| GET | `/api/staff/employees/summary` | staff.employee.view |
| GET | `/api/staff/employees/unlinked-users` | staff.employee.create / staff.employee.edit |
| GET | `/api/staff/employees` | staff.employee.view |
| POST | `/api/staff/employees` | staff.employee.create |
| GET | `/api/staff/employees/:id` | staff.employee.view / staff.self.view |
| PUT | `/api/staff/employees/:id` | staff.employee.edit |
| POST | `/api/staff/employees/:id/status` | staff.employee.status |
| GET | `/api/staff/employees/:id/operational` | staff.employee.view / staff.self.view |
| POST | `/api/staff/employees/:id/photo` | staff.employee.edit |
| GET | `/api/staff/employees/:id/documents` | staff.document.view |
| POST | `/api/staff/employees/:id/documents` | staff.document.manage |
| POST | `/api/staff/employees/:id/documents/:docId/archive` | staff.document.manage |
| GET | `/api/staff/employees/:id/salary` | staff.salary.view |
| POST | `/api/staff/employees/:id/salary` | staff.salary.create |

**/api/staff/salary**

| Method | Path | Permission (any of) |
|---|---|---|
| PUT | `/api/staff/salary/:id` | staff.salary.edit |
| GET | `/api/staff/salary` | staff.salary.view |

**/api/staff/shifts**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/shifts/templates` | staff.shift.view / staff.shift.manage |
| POST | `/api/staff/shifts/templates` | staff.shift.manage |
| PUT | `/api/staff/shifts/templates/:id` | staff.shift.manage |
| POST | `/api/staff/shifts/templates/:id/deactivate` | staff.shift.manage |
| POST | `/api/staff/shifts/templates/:id/activate` | staff.shift.manage |
| GET | `/api/staff/shifts/assignments` | staff.shift.view / staff.self.view |
| POST | `/api/staff/shifts/assignments` | staff.shift.manage |
| PUT | `/api/staff/shifts/assignments/:id` | staff.shift.manage |
| POST | `/api/staff/shifts/assignments/:id/cancel` | staff.shift.manage |
| GET | `/api/staff/shifts/schedule` | staff.shift.view / staff.self.view |
| GET | `/api/staff/shifts/conflicts` | staff.shift.view |

**/api/staff/weekly-off**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/weekly-off` | staff.weeklyoff.view / staff.self.view |
| GET | `/api/staff/weekly-off/calendar` | staff.weeklyoff.view / staff.self.view |
| POST | `/api/staff/weekly-off` | staff.weeklyoff.manage |

**/api/staff/attendance**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/attendance/register` | staff.attendance.view |
| GET | `/api/staff/attendance/history` | staff.attendance.view / staff.self.view |
| GET | `/api/staff/attendance/monthly` | staff.attendance.view / staff.self.view |
| POST | `/api/staff/attendance/punch` | staff.attendance.mark |
| GET | `/api/staff/attendance/:id` | staff.attendance.view / staff.self.view |
| POST | `/api/staff/attendance` | staff.attendance.mark |
| PUT | `/api/staff/attendance/:id` | staff.attendance.correct |

**/api/staff/leave**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/leave/calendar` | staff.leave.view / staff.self.view |
| GET | `/api/staff/leave/overview` | staff.leave.view |
| GET | `/api/staff/leave` | staff.leave.view / staff.self.view |
| POST | `/api/staff/leave` | staff.leave.request / staff.leave.decide |
| POST | `/api/staff/leave/:id/approve` | staff.leave.decide |
| POST | `/api/staff/leave/:id/reject` | staff.leave.decide |
| POST | `/api/staff/leave/:id/cancel` | staff.leave.request / staff.leave.decide |

**/api/staff/overtime**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/overtime/candidates` | staff.overtime.record |
| GET | `/api/staff/overtime` | staff.overtime.view / staff.self.view |
| POST | `/api/staff/overtime` | staff.overtime.record |
| PUT | `/api/staff/overtime/:id` | staff.overtime.record |
| POST | `/api/staff/overtime/:id/approve` | staff.overtime.approve |
| POST | `/api/staff/overtime/:id/reject` | staff.overtime.approve |

**/api/staff/performance**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/performance/overview` | staff.performance.view |
| GET | `/api/staff/performance` | staff.performance.view |
| POST | `/api/staff/performance` | staff.performance.manage |
| PUT | `/api/staff/performance/:id` | staff.performance.manage |

**/api/staff/warnings**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/warnings` | staff.warning.view / staff.self.view |
| POST | `/api/staff/warnings` | staff.warning.manage |
| GET | `/api/staff/warnings/:id` | staff.warning.view / staff.self.view |
| PUT | `/api/staff/warnings/:id` | staff.warning.manage |
| POST | `/api/staff/warnings/:id/withdraw` | staff.warning.manage |
| POST | `/api/staff/warnings/:id/acknowledge` | staff.warning.manage / staff.self.view |
| POST | `/api/staff/warnings/:id/files` | staff.warning.manage |

**/api/staff/training**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/training` | staff.training.view / staff.self.view |
| POST | `/api/staff/training` | staff.training.manage |
| GET | `/api/staff/training/:id` | staff.training.view / staff.self.view |
| PUT | `/api/staff/training/:id` | staff.training.manage |
| PUT | `/api/staff/training/:id/participants/:empId` | staff.training.manage |
| POST | `/api/staff/training/:id/files` | staff.training.manage |

**/api/staff/resignations**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/resignations` | staff.resignation.view / staff.self.view |
| POST | `/api/staff/resignations` | staff.resignation.manage |
| GET | `/api/staff/resignations/:id` | staff.resignation.view / staff.self.view |
| POST | `/api/staff/resignations/:id/acknowledge` | staff.resignation.manage |
| POST | `/api/staff/resignations/:id/accept` | staff.resignation.manage |
| POST | `/api/staff/resignations/:id/decline` | staff.resignation.manage |
| POST | `/api/staff/resignations/:id/withdraw` | staff.resignation.manage |
| POST | `/api/staff/resignations/:id/relieve` | staff.resignation.relieve |
| POST | `/api/staff/resignations/:id/files` | staff.resignation.manage |

**/api/staff/tasks**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/tasks/assignees` | staff.task.assign |
| GET | `/api/staff/tasks/board` | staff.task.view / staff.task.assign |
| GET | `/api/staff/tasks/mine` | staff.task.work |
| GET | `/api/staff/tasks` | staff.task.view / staff.task.assign / staff.task.work |
| POST | `/api/staff/tasks` | staff.task.assign |
| GET | `/api/staff/tasks/:id` | staff.task.view / staff.task.assign / staff.task.work |
| PUT | `/api/staff/tasks/:id` | staff.task.assign |
| POST | `/api/staff/tasks/:id/reassign` | staff.task.assign |
| POST | `/api/staff/tasks/:id/cancel` | staff.task.assign |
| POST | `/api/staff/tasks/:id/approve` | staff.task.assign |
| POST | `/api/staff/tasks/:id/reopen` | staff.task.assign |
| POST | `/api/staff/tasks/:id/files` | staff.task.assign |
| POST | `/api/staff/tasks/:id/start` | staff.task.work |
| POST | `/api/staff/tasks/:id/progress` | staff.task.work |
| PUT | `/api/staff/tasks/:id/checklist/:itemId` | staff.task.work |
| POST | `/api/staff/tasks/:id/photos` | staff.task.work |
| DELETE | `/api/staff/tasks/:id/photos/:attId` | staff.task.work |
| POST | `/api/staff/tasks/:id/submit` | staff.task.work |

**/api/staff/reports**

| Method | Path | Permission (any of) |
|---|---|---|
| GET | `/api/staff/reports` | staff.reports.view / staff.salary.report |
| GET | `/api/staff/reports/:type` | staff.reports.view / staff.salary.report |

Files are read through the existing `GET /api/files/:id`, which now has a Phase 11 branch deciding per entity type (employee document, photo, warning / resignation / training attachment, task proof) — knowing a URL grants nothing, staff files are sent `Cache-Control: private, no-store`.

### Permissions (44, `staff.*`, assignable per role; defaults are editable)
`dashboard.view · reports.view · self.view · configure · employee.{view,viewAll,create,edit,status} · document.{view,manage} · shift.{view,manage} · attendance.{view,mark,correct,import} · biometric.manage · leave.{view,request,decide} · weeklyoff.{view,manage} · overtime.{view,record,approve} · salary.{view,create,edit,history,report} · performance.{view,manage} · warning.{view,manage} · training.{view,manage} · resignation.{view,manage,relieve} · task.{view,assign,assignAll,work}`.

**Scope rule** (`services/staff/core.js`): `staff.employee.viewAll` = every department; otherwise a holder works only on employees of their **own department**; anyone with `staff.self.view` may read their **own** record, shifts, attendance, leave, weekly off, warnings and training. Enforced in the API, not only the UI.

**Defaults** (editable; PDF §10 lists Phase 11 as "TBC" for every role): Owner and General Manager — everything (so they hold salary); **department managers** (Front Office, Housekeeping, Restaurant, Kitchen, Bar, Accounts, Store, Purchase, Banquet, Sales) — own-department employees, shifts, attendance (view + mark, **not** correct), leave decisions, weekly off, overtime recording, performance, warnings, training, resignation records (**not** relieving), tasks (view + assign), reports; **no salary, documents, cross-department reach or `assignAll`**; **Director** — view-only on all employees (the PDF lists the Director but defines no HR responsibility); **every role** — `self.view`, `leave.request`, `task.work`. No HR Manager or Task Manager role was invented.

### Configuration — everything the PDF leaves TBC (Staff → Staff settings, `Property.settings.staff`, permission `staff.configure`)
Leave types (labels only) · late / early grace (blank = off) · overtime approval + cut-off · optional rating scale (off) · warning / training / document / salary type lists · task defaults (proof required, review by default, due-soon minutes) · **cross-department task grants per role**. Shift timings are entered on the shifts themselves.

### New database models (`server/models/staff.js`)
`Employee` (+ embedded history) · `ShiftTemplate` · `ShiftAssignment` · `WeeklyOff` · `Attendance` (sessions, shift snapshot, history; unique employee + date) · `LeaveRequest` · `OvertimeRecord` (unique employee + date) · `SalaryRecord` · `PerformanceReview` · `EmployeeWarning` · `TrainingRecord` · `ResignationRecord` (partial-unique live resignation) · `EmployeeTask` · `BiometricDevice` · `BiometricEvent` (unique event key) · `BiometricImport`. Services live in `server/services/staff/` (`core, employees, files, roster, shifts, weeklyoff, attendance, overtime, leave, salary, hr, tasks, biometric, reports`); the pure time engine (IST instants, overnight / split / rotating resolution, overlap, late / early, overtime) is `server/utils/staffTime.js`.

### Existing files touched (all additive / backward compatible)
`config/permissions.js` (44 permissions + default-role bundles) · `models/Attachment.js` (5 new entity types, optional `employee`, archive fields) · `models/Notification.js` + `services/notify.js` (optional `dedupeKey`) · `models/Property.js` (declares `settings.staff` — undeclared settings paths are silently dropped by Mongoose) · `models/index.js` · `services/settings.js` (`STAFF_DEFAULTS`) · `controllers/housekeepingController.js` (the `/files/:id` Phase 11 branch) · `routes/index.js` · `migrations/index.js` · `server.js` (task-reminder sweep) · `seed/seed.js` · `tests/helpers.js` (+`raw()` helper). Client: `App.jsx`, `layouts/AppLayout.jsx`, `utils/constants.js`; both `package.json` files (a `seed:phase11` script and the description). A diff against the Phase 1–10 archive shows 19 existing files changed with **15 lines altered in total and the rest purely added**; no dependency was added (`package-lock.json` is unchanged) and no existing test file was modified except the `tests/helpers.js` addition.

### Upgrading an existing Phase 10 database (no reseed needed)
`npm start` runs the idempotent migration: registers the 44 permissions, grants the Phase 11 defaults to the **default** roles once each (`once('phase11-role:<key>')` — additive only; custom roles, your edits and later removals are never touched or re-added), creates the new collections / indexes, and **creates an employee record for every login that lacks one** (create-only, never edits or deletes; also available as *Employees → Sync from logins*). Existing users, roles and data are preserved. `npm run seed:phase11` (inside `server/`) does the same plus two clearly-labelled **demo** employees without logins; it creates **no** shifts, salary, leave policy or biometric device.

### Phase 11 tests and verification (what was actually run)
Environment: **real MongoDB 8.3.7** (conda-forge build), because FerretDB cannot create the `partialFilterExpression` indexes this app already uses.
* **Server — full suite `cd server && npm test`: 265 tests, 265 pass, 0 fail, 0 skipped** = the 212 Phase 1–10 tests (unchanged, none removed or weakened; 212/212 before Phase 11 was added) + **53 new**: `staff-time.test.js` 9 (no-DB maths: overnight, split, rotating, overlap, late / early, overtime), `phase11a.test.js` 23 (employees, documents, shifts, assignments, schedules, weekly off, attendance, corrections, leave, overtime, biometric) and `phase11b.test.js` 21 (salary, performance, warnings, training, resignation, tasks incl. a real concurrency test, reminders, audit, migration, dashboard, reports). The suite takes ≈ 2.5–3.5 min.
* **Client:** `node --test client/src/utils/*.test.js` → **13 / 13** (7 existing + 6 new for the hotel-time helpers). `npm run build` → **succeeds**.
* **Browser end-to-end (headless Chromium against the real API + MongoDB, 1366 px desktop and 390 px phone):** 59 checks — every Phase 11 page and tab, the create-shift and new-task dialogs, creating an employee through the form, an employee completing a task on a phone (start → tick checklist → add a photo → note → submit) and a manager approving it from the proof; an employee being kept out of manager pages — with **0 console errors, 0 page errors, 0 failed API calls**. This script is a developer check and is not part of the repository.
* **What the checks found and fixed during the work:** a Mongoose nested key named `type` that turned the attendance shift snapshot into a string; a partial correction wiping the check-in; `undefined` inside `$set` not clearing `completedAt` on reopen; a CSV export that skipped the formula-injection guard for values containing quotes; an undeclared `settings.staff` path being dropped; employee records only being created once; checklist boxes snapping back until the server answered.
* **Pre-existing flaky test (not caused by Phase 11):** `phase9b.test.js` "re-sending the same request after a failure resumes it…" failed once in one of four full runs and passes alone (3 / 3). It calls `resumeStuck(0)`, which compares `updatedAt < now − 0` strictly, so it only passes if ≥ 1 ms has elapsed. The code and the test were left unchanged.
* **Not executed:** FerretDB; any real biometric device; WhatsApp / SMS / e-mail delivery (none exists); multi-instance deployment.

### Known limitations (Phase 11)
* No live biometric integration (see above). Mobile self check-in is not built (the PDF marks mobile attendance TBC); attendance is marked by a manager or arrives by device / file.
* Leave has no balances or policy; overtime has no pay; salary has no payroll — all deliberately (not confirmed in the PDF).
* The employee-edit form cannot *clear* an optional field once set (empty values are ignored by the API); edit it to a new value instead.
* A task's assignee must have a login. Employees without a login cannot receive tasks.
* Task reminders run on a 60-second in-process timer (`server.js`); with several server instances each would run it (the per-task flags and `dedupeKey` keep notifications single).
* The application has **no rate limiting at all** (this is true of login too, from Phase 1). The device-push endpoint is protected by a 192-bit random key, but if it is exposed to the internet put it behind your reverse proxy's limits.
* Shift templates are edited in place and apply to existing assignments from then on (past attendance keeps its own snapshot); the audit log records the change and how many assignments it affects.
* Staff reports are on screen and CSV only; PDF / WhatsApp sharing is Phase 15.

### Outstanding hotel decisions (PDF Q35–Q37, §10 — all configurable, none invented)
Biometric device and data path (Q35) · whether salary is a record only (Q36; built as record only) and whether Accounts Manager may see it · which managers may assign tasks to which departments (Q37; default own department, grantable per role) · the Director's HR responsibilities (Q08) · who approves leave and any leave quota / paid-unpaid / carry-forward rules · overtime approval and any rates · shift timings and rotation patterns · rating scale, warning procedure, mandatory training, notice period and exit clearance · whether the Housekeeping Manager may also assign housekeeping rooms (Q20, Phase 5).

## Phase 12 — Accounts & Finance
Detailed documents: [`docs/PHASE12_API.md`](docs/PHASE12_API.md) (every endpoint, permission, CSV format, Phase 13 boundary) · [`docs/PHASE12_FINANCE_MODEL.md`](docs/PHASE12_FINANCE_MODEL.md) (sources of truth, projection, rules) · [`docs/PHASE12_CONFIGURATION.md`](docs/PHASE12_CONFIGURATION.md) (TBC decisions, roles, migration).

**What it is.** A finance layer that *reads* the existing Phase 3 / 6 / 8 / 9 records and adds only what Phase 12 truly owns: refunds, expenses, cash counters & shifts, receivable links, bank statements & matches, and a rebuildable read model (`FinanceTxn`, one row per source transaction with a unique `sourceRef`). No second payment ledger, vendor ledger, folio or budget system exists.

**Modules.** 12.1 revenue / payments / pending / refunds · 12.2 expenses, vendor payables (read model of Phase 9), budget utilisation · 12.3 cash counters, cashier shifts & closing · 12.4 corporate & travel-agent receivables · 12.5 bank reconciliation, GST (internal), profit & loss · **12.6 accounting-software integration is future / optional and is not implemented** (no screens, no vendor chosen).

**Pages** (sidebar group *Finance*, each guarded by its own permission): `/finance` dashboard · `/finance/revenue` · `/finance/payments` (receipts + pending) · `/finance/refunds` · `/finance/expenses` (incl. receipts; approval in `/approvals`) · `/finance/vendors` · `/finance/budgets` · `/finance/cash` (shifts, closing & mismatch reports, counters) · `/finance/receivables` (corporate / travel agents) · `/finance/bank` (accounts, statement matching, reconciliation) · `/finance/gst` · `/finance/pnl` · `/finance/settings`.

**Permissions** (`finance.*`): `overview.view, revenue.view, payments.view, refund.{view,request,approve,execute}, expense.{view,create,approve,pay}, vendor.view, budget.{view,manage}, cash.counter.manage, cash.shift.{open,close,manage}, cash.adjust.{request,approve}, cash.report.view, receivables.{view,manage}, bank.{view,account.manage,reconcile}, gst.view, pnl.view, settings.manage`. Owner / General Manager: all. Accounts Manager: all except the two approval permissions. Cashier: open / close own shift and request adjustments only. Sales Manager: **none** (access is TBC; grantable). Nobody gains salary visibility.

**Approvals.** Refunds and expenses use the Phase 1 framework (rule types `Refund`, `Expense`; General Manager / Owner). The decision handler also requires `finance.refund.approve` / `finance.expense.approve`. No thresholds, sequences or self-approval rules are invented.

**Revenue rules.** Revenue = money received (guest folio payments + restaurant payments) less refunds actually paid out (cash basis, provisional). Charges raised and outstanding amounts are separate. A room-service folio posting is a charge, not a receipt, and the restaurant bill posted to a room is not counted again. Bar sales are not revenue (billing destination undecided).

**Refund rules.** Request → approval → *separate* "record payout" step. Approved is not paid. The original payment is never touched; the refundable amount is reserved by an atomic conditional update, so duplicates, retries and concurrent requests cannot over-refund.

**Expense rules.** Requested → Approved (recorded, unpaid) → Paid. Only Paid reaches cash closing and P&L. Optional settings: receipt required, approval marks paid.

**Cashier closing.** `Expected = Opening + Cash in − Cash out ± approved adjustments` (server-side); `Difference = Counted − Expected`. Cash is attributed by recorder + time within the shift (the source records hold no counter / shift) and unattributed cash is reported, never guessed. A closed shift keeps an immutable snapshot; corrections are post-close adjustments shown beside it.

**Receivables.** No company / agent master exists in Phase 3; the party is the name on the guest profile. A folio is explicitly billed to a party; the party's payment is recorded as a normal Phase 3 payment. Credit days unset ⇒ no due date.

**Bank.** Accounts you add (last 4 digits only), CSV import with all-or-nothing validation and duplicate protection, manual exact-sum matching, explicit exclusion of internal transfers, locked reconciliation snapshots. No bank connection.

**GST.** Internal report from tax snapshots already stored on finalised restaurant bills; the configured catalogue only labels / validates; nothing is recalculated or invented; room charges are "no tax data". Not a return.

**Profit & loss.** One stated basis; purchases by payments *or* invoices (never both); Paid expenses; transfers, salaries, commitments and unpaid items excluded; every line traceable.

**Phase 13 boundary.** Read-only: `GET /api/finance/phase13/:date`, `/phase13/:date/payments`, `/finance/cash/closing-status/:date`, `/finance/cash/mismatch/:date` (IST business date). Phase 12 does not close the day, post nightly charges, or touch the Phase 6 / 8 closings.

**Migration.** `npm --prefix server run migrate` (also automatic at start-up): additive and idempotent — registers permissions, grants them once to the default roles (custom roles untouched), switches the `Expense` approval rule to required if still default, creates counters `REC` / `COM`, builds indexes. Works on a fresh database and on an existing Phase 1–11 database (covered by a test). No backfill: older payments have no counter / shift and show as unattributed cash.

**Environment variables.** None new.

**Fixed along the way.** A pre-existing flaky Phase 6 test (`concurrency: parallel duplicate submits…`, failed ~2 of 3 runs on the untouched code) had a real cause: a parallel duplicate lost the table claim before the winner had inserted its order and received 409 instead of the same order. `services/restaurant/orders.js` now retries the replay lookup briefly; the test passed 5 / 5 afterwards.

**Phase 12 tests and verification (actually run).** MongoDB 8.3.7 (conda-forge) on localhost.
- Server, per file with `node --test tests/<file>.test.js` (the same files `npm test` runs; run file-by-file because of a 300 s tool limit): acceptance 12/12 · phase4 11/11 · phase5 12/12 · phase6 29/29 · phase7 31/31 · phase8 30/30 · phase9a 15/15 · phase9b 30/30 · phase10 30/30 · phase11a 23/23 · phase11b 21/21 · restaurant-calc 9/9 · staff-time 9/9 · units 3/3 → **265 / 265 existing, unchanged** · **new: phase12a 16/16, phase12b 20/20 (36)** → **301 / 301**.
- Client: `node --test src/pages/finance/money.test.js src/utils/*.test.js` → 16 / 16 (13 existing + 3 new).
- Production build: `npm --prefix client run build` → OK (existing chunk-size warning only).
- Browser (headless Firefox 1280 px and narrow mobile via Selenium, `e2e/`): **88 / 88** checks — every Phase 12 page renders, no horizontal overflow, no console errors or failed API requests, role-restricted sidebar, plus the expense, refund and cashier-closing workflows through the UI. The run found and fixed two real defects (cashier could not close from the UI; two pages overflowed on mobile).
- Migration: tested as idempotent and as an upgrade from a simulated Phase 11 database; fresh install is exercised by every test file (each re-seeds).
- Not covered: no real multi-user load test, no real bank or payment device, and no human review of the PDF export of reports (PDF / WhatsApp sharing is Phase 15; Phase 12 offers CSV).

**Known limitations.** Cash attribution is by recorder and time (no counter on Phase 3 / 6 payments) · refunds do not alter Phase 3 folio balances (a guest-folio refund is a finance record; the folio is not reopened) · folio receipts cannot be split by department · bank statement format is CSV only · GST for room charges is "no data" until the hotel confirms room tax · P&L is not double-entry · the e2e script is environment-specific.

**Outstanding hotel decisions.** Payment methods and their cash / bank classes · bar billing destination · approval thresholds · budget periods / owners · what the common counter covers, number of cashiers / shifts · bank accounts and statement format · tax rates and report formats · credit terms / billing cycle · Sales Manager access to receivables · whether repair cost flows to expenses · accounting software (12.6).

## Permissions added
(Phase 11 `staff.*` permissions are listed in the Phase 11 section. Phase 8 `bar.*`, Phase 9 `purchase.*` and Phase 10 `maintenance.*` permissions are listed in their sections above.) `inventory.{view,create,edit,delete,move,adjust,stocktake,prices,reports,alerts}`, `housekeeping.{view,work,assign,inspect,stock,reports,performance,configure}` and (Phase 6) `restaurant.{view,tables,reservations,menu,availability,orders,kitchen,billing,payment,void,close,configure}`. New default role: **Supervisor** (view + inspect). Housekeeping Staff = `housekeeping.work` only. Hotel Owner always holds everything. Roles can be edited in Settings → Roles.

## Phase 13 — Night Audit & Daily Closing

Department **Night audit** · roles: Receptionist (performs the audit), Accounts Manager (TBC), Front Office Manager, General Manager · depends on Phases 2, 3, 6, 8, 12 (and 1). Night Audit **coordinates and verifies** existing records. It owns only the audit workflow, its posting guard, verification snapshots, findings and reports. It does **not** create another billing, payment, cashier-closing, restaurant-closing or bar-closing system.

### What is implemented
* **13.1 Night Audit** — dashboard for a selected hotel business date; nightly room-charge application; occupancy verification; cashier-closing verification; payment verification; resumable workflow with a stored history; completion with a server-computed status; persisted daily report.
* **13.2 Daily Closing links** — one unified view of the **restaurant daily closing (6.5)**, **bartender shift closings (8.5)** and **cashier shift closings (12.3)**, each read from its owning module (`services/restaurant/closing.statusFor`, `BarShift`, `services/finance/cash.closingStatus`). A missing record is shown as **"Not recorded"**; it is never reported as completed.

### How it relates to Phases 1–12
| Phase | Used for | Boundary |
|---|---|---|
| 1 | login, permissions (`nightaudit.*`), audit log (`services/audit`) | every consequential operation is audit-logged; no new role was invented |
| 2 | room records / the ten statuses, `SELLABLE_STATUSES` | read-only: room status is never changed by the audit |
| 3 | `Reservation` pricing (`rateBreakdown`, `nightlyRate`, `extraBedAmount`, `taxAmount`), `Folio.charges[]`, `Payment`, `Folio.recalc` | room charges are posted **onto the existing folio**; no second billing system |
| 6 / 8 | `RestaurantClosing`, `BarShift` | read-only |
| 12 | `closingStatus`, `CashierShift`, `CashAdjustment`, `FinanceTxn`, `Refund`, `RefundLedger`, projection | read-only; expected cash is **Phase 12's own figure**, never recomputed; the audit creates no payment and no finance transaction |

### IMPORTANT: Phase 3 already posts the whole stay at check-in
Inspecting the code showed that `reservations.checkIn` posts **every night of the stay (plus one tax line) to the folio at check-in** (source `check-in`). A night audit that simply posted "tonight's room charge" would therefore **bill guests twice**. Phase 13 handles this explicitly:
* **Default (nothing changes for existing hotels):** the audit finds the night already on the folio and records it as **"Already on folio"** (with a reference to the existing charge). It is not charged again.
* **Opt-in setting `deferRoomChargesToAudit`** (Night Audit → Settings, default **off**): check-in no longer pre-posts the stay and the audit posts each night. It affects only check-ins made afterwards; it is the only change made to Phase 3 code (one guarded line in `services/reservations.js`). Whether the hotel wants nightly posting is a pending confirmation.

### Nightly room-charge calculation (no new pricing formula)
For a reservation and business date `D` (the night that starts on `D`):
* eligible: status **Checked In**, or **Checked Out** on a later business date than `D`; the guest checked in on or before `D`; `D` is inside the booked stay. **Not** charged: Cancelled, Confirmed/Pending (not checked in), already checked out before the night, the check-out date itself, nights before arrival.
* room charge = the reservation's own `rateBreakdown` rate for `D` (or `nightlyRate` when it has no breakdown, exactly as check-in does) — rate plans / agreed prices were already applied by Phase 2/3.
* extra bed = `extraBedAmount` spread over the nights; **tax** = the reservation's `taxAmount` spread over the nights in proportion to each night's subtotal. Both use whole-paise allocation (`restaurant/money.allocate`), so the nights add back to the reservation totals **exactly**. The audit does not re-derive tax rates.
* anything that cannot be determined (no rate for that night, an overstay beyond the booked check-out, no folio, a settled folio) is shown as **"Cannot be priced"** with the reason and raised as a discrepancy. A price is never guessed.

### Idempotency (no duplicate charge for reservation + business date)
1. `NightAuditRoomCharge` has a **unique index (reservation, businessDate)** (and unique `chargeRef`) — one guard row per night however many requests race.
2. The row is **claimed** with an atomic conditional update (`Pending/Failed → Posting`, with a lease that expires after a crash).
3. The three folio lines (room / extra bed / tax) are written with **one atomic conditional update** `{ _id: folio, 'charges.sourceRef': { $ne: 'na:<reservation>:<date>:room' } }` — all-or-nothing and never twice. No multi-document transaction is needed, so a standalone MongoDB works.
4. If the process dies after the push but before the row says *Posted*, the retry sees the `sourceRef` on the folio and marks it Posted **without posting again** (history entry `recovered`).
5. Audit-level operations additionally hold a short **lease** (`NightAudit.lock`, 2 min, self-expiring) so two users cannot run conflicting operations at once; a second request gets `409`.
Folio totals are recomputed with the existing `Folio.recalc`. Phase 12 reads folio charges through its existing mechanism; Phase 13 inserts no financial transactions.

### Business date and timezone
* A **business date** is a `YYYY-MM-DD` string interpreted in the **property timezone**; instants (payment times, check-in times) are stored as UTC and converted with `Intl` (DST-safe window = `windowOf(date, tz)`).
* Setting `nightAudit.timezone` (default `Asia/Kolkata`, flagged "not yet confirmed" until saved) is **per property and configurable**. The rest of the application (`utils/dates.js`, Phase 12 `businessDate`) still assumes IST; Phase 6/12 closings carry their own source `businessDate` — so changing the timezone is **not recommended until the whole application is aligned** (known limitation).
* The business date is **never advanced by viewing a screen**. `nightAudit.businessDate` is null until someone presses **Advance business date** (permission `nightaudit.businessdate.advance`), which requires the audit of the current date to be completed, moves exactly one day, and is audit-logged. Until set, the property-timezone calendar date is only *suggested*.
* A future date cannot be audited. Midnight / a fixed audit time is **not assumed**; `auditTime` is informational only.

### Workflow
`Not Started → In Progress → Completed | Completed with Discrepancies`. Start (idempotent — two users starting at once get the same audit) → apply room charges → run/store verifications → review/acknowledge findings → (preview reports) → complete. The audit is **resumable**: leaving halfway loses nothing and completed operations are never repeated.
Completion is decided **by the server**: room charges must have been applied and none may be Pending/Posting/Failed; it re-runs all four verifications and stores them as the final snapshots; configurable blockers are checked (below); then the final report is stored and the status set (`Completed with Discrepancies` when any warning/critical finding existed). A refused completion leaves the audit open. A completed audit and its report are **immutable** (no further posting, verifications or acknowledgements; corrections to source records later never rewrite it).

### Verifications (all read-only)
* **Occupancy** — rooms vs reservations: occupied room without a checked-in reservation; checked-in reservation whose room is not Occupied; checked-out reservation whose room is still Occupied; checked-in without a room / in an inactive room; folio/reservation room mismatch; several checked-in reservations in one room; room shown available/clean although blocked or out of order; stay beyond the booked check-out. Nothing is modified; links open the reservation/room.
* **Cashier** — Phase 12 closing status per shift: opening, expected, declared, shortage/excess, open shifts, pending and post-close adjustments, cash outside any shift. Declarations are never altered.
* **Payments** — guest payments for the business date traced to their folio and to the Phase 12 `FinanceTxn` (`gp:<id>`); amount mismatches; finance receipts that cannot be traced to a source payment; refund status/ledger consistency; folio totals vs charges and payments (reported, **not repaired**); outstanding balances of open folios.
* **Department closings** — see 13.2 above.
Findings are persisted per audit (`NightAuditDiscrepancy`, unique per audit + fingerprint). A finding no longer present is marked **Cleared** (kept), never deleted. **Acknowledge** records who reviewed it and a note — it changes no source record.

### Daily report
Built **only from persisted records** (stored verifications, posting records, findings, history) and saved as `NightAuditReport` (versioned previews while in progress; the final version is created at completion and never changes). Sections (occupancy, room charges, payments, outstanding balances, cashier, restaurant, bar, discrepancies, history) can be switched on/off in Settings. The layout is **not** an approved hotel format and says so. Output: on-screen + **Print / Save as PDF** (browser print stylesheet — the application has no server-side PDF generator). Sections a user may not see (payments, cashier, closings) are stripped from the report by the backend.

### Permissions (`nightaudit.*`; defaults are editable demo defaults — the PDF defines no per-action rights)
`view`, `execute`, `charges.apply`, `payments.view`, `cashier.view`, `closings.view`, `report.generate`, `history.view`, `businessdate.advance`, `configure`. Defaults: **Receptionist** view/execute/charges.apply/payments.view/cashier.view/closings.view/report.generate; **Accounts Manager** and **Front Office Manager** view + payments/cashier/closings view + report.generate + history.view (no execute); **General Manager** all; **Owner** all. Enforced in the routes and again in the controller; overview / report / closings responses omit sections the caller may not see. Department restriction: module `nightaudit` belongs to Front Office, with Accounts as an additional department.

### API (`/api/night-audit`, all authenticated; permission in brackets)
`GET settings [view]` · `PUT settings [configure]` · `GET overview?date [view]` · `GET room-charges?date&status&search&includeIneligible [view]` · `GET occupancy?date [view]` · `GET cashier?date [cashier.view]` · `GET payments?date [payments.view]` · `GET closings?date [closings.view]` · `GET audits?status&from&to&page [history.view]` · `POST audits {businessDate} [execute]` · `GET audits/:date [view; completed audits need history.view]` · `POST audits/:date/room-charges {reservationId?} [charges.apply]` · `POST audits/:date/verify/:kind (occupancy|cashier|payments|closings) [execute + that kind's view permission]` · `POST audits/:date/complete [execute]` · `POST audits/:date/report [report.generate]` · `GET audits/:date/report[/:version] [view + report.generate or history.view]` · `POST discrepancies/:id/acknowledge [execute]` · `POST business-date/advance [businessdate.advance]`.
Frontend routes: `/night-audit /night-audit/room-charges /night-audit/occupancy /night-audit/cashier /night-audit/payments /night-audit/closings /night-audit/report /night-audit/history /night-audit/settings` (the selected date travels in `?date=`).

### New database models (`models/nightAudit.js`)
`NightAudit` (unique `businessDate`, steps, lease, history), `NightAuditRoomCharge` (unique reservation+businessDate), `NightAuditVerification` (append-only snapshots), `NightAuditDiscrepancy`, `NightAuditReport` (unique audit+version). Settings live at `Property.settings.nightAudit` (`timezone`, `timezoneConfigured`, `businessDate`, `auditTime`, `requireCashierClosing`, `requireRestaurantClosing`, `requireBarClosing`, `requireDiscrepancyAcknowledgement`, `deferRoomChargesToAudit`, `reportSections`) with safe defaults when absent.

### Existing files touched
`config/permissions.js` (permissions, role bundles, department mapping), `models/Property.js` (declares `settings.nightAudit`), `models/index.js`, `routes/index.js`, `migrations/index.js`, `services/reservations.js` (the single opt-in `deferRoomChargesToAudit` guard), client `App.jsx` and `layouts/AppLayout.jsx` (routes + navigation). No existing model was replaced and no existing API contract changed.

### Migration / upgrading an existing database
`npm run migrate` (or simply start the server — it runs the same idempotent migrations). Phase 13 adds permissions to the default roles **additively and once** (`phase13-role:<key>` markers; custom roles and edits are never touched; the Owner receives all), and initialises the new collections' unique indexes. No existing data is changed and **no fresh database or demo seed is required**. New settings need no migration (defaults apply while absent). Verified by a migration test that simulates a Phase 12 database.

### Running the Phase 13 tests
`cd server && MONGO_URI=mongodb://127.0.0.1:27017/awadh_test node --test tests/phase13.test.js` (the database name must contain `test`; it is wiped). Whole suite: `cd server && npm test`. Real MongoDB is required for the concurrency test (it is skipped on FerretDB).

### Known limitations (Phase 13)
* Room charges are posted per **night** from the reservation's stored pricing; if a stay is amended after check-in, Phase 3 does not re-post the folio, so a night may differ from the amended price until the reservation is corrected (the audit exposes unpriceable nights; it does not re-price).
* Nights of a stay that Phase 3 prepaid at check-in are never "re-charged" even if their price was later changed.
* Concurrent audits of **different** dates posting to the same folio recompute its derived totals independently (`Folio.recalc` derives them from the charges and payments, so a later recalculation by any normal bill operation corrects a stale value); posting itself is atomic and exactly-once.
* Timezone: see "Business date and timezone" — other phases still assume IST.
* The daily report prints through the browser; there is no server-generated PDF.
* The Night Audit UI was **not** exercised in a real browser during development (see "Phase 13 verification" below).

### Phase 13 — Pending Hotel Confirmations
None of the following is established hotel policy; each is a setting or is shown neutrally:
1. **Night audit timing** — when it is run, whether it runs after midnight (`auditTime` is informational only).
2. **Treatment of discrepancies** — who resolves them, whether they block completion (`requireDiscrepancyAcknowledgement`, default off), any approval thresholds or hierarchy.
3. Whether the **restaurant daily closing** must be verified (`requireRestaurantClosing`, default off).
4. Whether **bartender shift closing** must be verified (`requireBarClosing`, default off).
5. Whether every **cashier shift must be closed** before completion (`requireCashierClosing`, default off).
6. **Exact contents / layout** of the daily report (sections are modular).
7. The **exact end-of-day sequence** (order of audit, closings and the business-date change).
8. **Hotel timezone** (currently the application default Asia/Kolkata).
9. **Taxes on room charges** (Property tax is whatever the reservation already carries; PDF Q14) and the **invoice format**.
10. Whether **nightly posting replaces the check-in posting** (`deferRoomChargesToAudit`, default off).
11. Which **roles** may execute, apply charges, view history or advance the business date (the Accounts Manager's role in the audit is itself "TBC" in the PDF).

### Phase 13 verification (what was actually run)
See the final implementation report for the exact figures. Backend: `phase13.test.js` against a real MongoDB 25/25, and all pre-existing backend files re-run (301 tests). Frontend: production build and the two existing client unit-test files; **no browser/E2E run of the Night Audit UI**.

## Configuration (all TBC items are settings, not hard-coded)
`Property.settings.purchase` (Phase 9): budget enforcement (off/warn/block), quotation requirement, default receiving store, invoice verification & price tolerance, payment methods, requester self-approval; purchase approval levels live in `Property.settings.approvalRules.Purchase`. `Property.settings.inventory`: stock departments, all-access departments, expiry warning days (30), expiry notifications (off). `Property.settings.housekeeping`: checkout / stay-over checklist contents, target minutes (60 / 30 / 60), require full checklist, require photos (off), inspector must differ from cleaner, stay-over needs inspection (off), priority when arrival today. Editable in the app (Units & categories → Rules; Housekeeping settings).

## Photo storage
Photos are never stored in MongoDB. `UPLOAD_DIR` (default `server/uploads`, git-ignored) holds the files and an `Attachment` document holds the metadata. For production use a persistent volume, or add an object-storage driver in `server/services/storage.js` (credentials would live in server environment variables only). Phone photos are shrunk to ~1600 px in the browser first. Uploads need a connection (offline queuing is not built).

## Tests and verification (what was actually run)
**Current status (Phases 1–12): server 301 / 301 on real MongoDB, client 16 / 16, production build OK, browser 88 / 88 — see "Phase 12 tests and verification" above. The paragraphs below are the historical Phase 6 record.**
`npm run test:server` — **76 tests: 73 passed, 0 failed, 3 skipped** (the 38 Phase 1–5 tests are unchanged and still pass; Phase 6 adds 38: `restaurant-calc.test.js` 9 no-database tests of the money/tax/discount/allocation maths, and `phase6.test.js` 29 API/integration tests). `node --test client/src/utils/restaurantMath.test.js` — 4 passed (the client's cart estimate matches the server's rounding). `npm run build` — client production build + PWA service worker succeeds.
Phase 6 tests cover: permissions and unauthenticated access; table/reservation validation, overlap, capacity, hold window; menu validation, availability, price snapshots; all four order types, idempotent create/send, state-machine rejections, instructions, ticket creation, cancel, void-item, transfer; tax-configurable totals; discount/complimentary approval (pending / rejected / approved-once / self-approval / stale); split-bill reconciliation to the paisa; payments (overpay, duplicate key, partial, completion, table release); room-service validation, posting once, failed-posting recovery, reversal on void, folio/room/stay untouched; daily-closing reconciliation, exceptions, snapshot, duplicate/replay, closed-day rules; crafted payloads (status/price/total fields) ignored.
**Browser check:** a real Chromium run against the real API/UI completed order → kitchen → serve → bill → discount held pending → GM approval → payment → receipt, room service posted to a folio, split bill, reservation, tax settings and the closing screen, plus a 390 px mobile POS and a no-access role, with **no console errors and no failed API calls**. This was a scripted smoke test, not a full UI test suite — the client has no component-test framework (none existed and none was added).
**Honest limits:** no real `mongod` could be installed in the build environment, so everything ran against **FerretDB 1.24 (SQLite)**, a MongoDB-compatible server. FerretDB does not make concurrent conditional updates atomic, so the concurrency tests (the 2 from earlier phases + 1 new Phase 6 test: duplicate parallel orders/sends/payments) are **skipped there and not proven here**; run them against real MongoDB (`MONGO_URI=… npm run test:server`). FerretDB also lacks `$pull` on sub-document arrays, which the code avoids. Nothing was run against a replica set / transactions.

### Defects found in earlier phases and fixed in Phase 6
- **Module settings were never saved.** `Property.settings.inventory` and `.housekeeping` were not declared in the schema, so Mongoose silently dropped them: the inventory/housekeeping *Settings* screens appeared to save but did not persist. They (and `.restaurant`) are now declared; regression test `module settings persist`. Existing databases need no migration (the previous values were never stored).
- **`btn-danger` / `btn-ghost` rendered unstyled** (Tailwind purged the dynamically-built classes). Safelisted in `tailwind.config.js`.

## Limitations / TBC
Phase 6: no kitchen display / stations / recipes (Phase 7) · equal-amount split (only item-based splits) · refunds and voiding paid bills (Phase 12) · delivery dispatch / driver tracking · no reopening of a closed restaurant day · bar billing (Phase 8) · restaurant payments are not yet part of dashboard revenue · 
Supervisor role (who inspects) · checklist contents · target cleaning times · whether expiry raises alerts · supplier/purchase receipts (Phase 7 will call the same stock engine) · maintenance request from damage (Phase 10) · billing of damaged/missing items to guests (not built; no automatic charge) · barcode scanning · photo upload offline queue · push/WhatsApp notifications (in-app only) · mixed-unit stock (everything is kept in the item's base unit).

## TBC items left configurable (not invented)
Phase 11: biometric device / data path · salary access for Accounts Manager · which managers assign tasks to which departments · Director's HR role · leave policy and approver · overtime approval / rates · shift timings and rotations · rating scale · warning, training, resignation procedures (all in `Property.settings.staff`, on the shifts themselves, or as permissions).
Phase 10: urgency criteria · urgent-notification recipients · verifying roles · priority labels · equipment register · preventive frequencies · repair cost → expenses (not posted) - all in `Property.settings.maintenance` / user data. 
Approval value thresholds and approver hierarchy · exact role/permission matrix (demo defaults, editable) · identity-document types · payment methods (restaurant: configurable list) · tax rate (0 until set; restaurant taxes: none until set) · cancellation / late-checkout / early check-in rules · repeat-guest matching rule (default: phone) · complaint categories and workflow · booking sources · advance-payment rules · rate factor priority (demo: first matching rule wins) · whether promotional messages are sent (only consent/contact data stored; no WhatsApp/SMS/email integration).

## Notes
- "Revenue" on dashboards = payments received (cash basis) until accounting rules are confirmed. Nightly room charges are posted at check-in; Night Audit is a later phase.
- A confirmed booking marks the room **Reserved** only when arrival is today or earlier, so a future booking does not make the room unsellable today; the calendar reads reservations directly.
- The per-room booking lock is in-process. For multi-instance deployment use a MongoDB replica set with transactions.
- JWT is stored in `localStorage`; fine for an internal tool, but consider httpOnly cookies before exposing publicly.

## Phase 14 (partial): Banquet venues and bookings
Route `/banquet`; API `/api/banquet/{venues,bookings}`; permissions `banquet.view`, `banquet.manage` (Owner, GM, Banquet Manager).
Double-booking is blocked by a unique index on 30-minute venue slots. Default setup/teardown buffer: 60 minutes per venue (a technical default, not hotel policy).
Existing installs: run `npm run migrate` in `server/`. Test: `node --test tests/phase14-banquet.test.js`.
Also built: Visitor Entry (route `/visitors`, API `/api/visitors`; approval categories configurable; default Guest visitor, Contractor, Interview).
Not built: the rest of banquet, Events, Laundry, Security, Lost-and-Found extension, Transport, Corporate Sales, Travel Agents.

## Phase 14 status and reference (work in progress)

**This is not a finished Phase 14.** Each module below has a working core with backend rules and tests. Gaps are listed at the end.

| Module | Frontend route | API | Permissions |
|---|---|---|---|
| Banquet (venues, enquiries, quotations, bookings, payments, refunds, event order, tasks, calendar, report) | `/banquet`, `/banquet/enquiries`, `/banquet/calendar`, `/banquet/bookings/:id` | `/api/banquet` | `banquet.view`, `banquet.manage` |
| Events | `/events` | `/api/events` | `event.view`, `event.manage` |
| Laundry (guest + hotel linen) | `/laundry` | `/api/laundry` | `laundry.view/manage/configure` |
| Security | `/security` | `/api/security` | `security.view/record/manage` |
| Visitor Entry | `/visitors` | `/api/visitors` | `visitor.view/manage/approve/configure` |
| Lost & Found (extends Phase 5 records) | `/lost-found` | `/api/lost-found` | `lostfound.report/manage/approve` |
| Airport Transport | `/transport` | `/api/transport` | `transport.view/manage` |
| Corporate Sales and Travel Agents | `/sales/corporate`, `/sales/agents` | `/api/sales` | `sales.view/manage/approve` |
| Operations reports and alerts | `/operations-reports` | `/api/operations-reports` | per module |

**Models:** `Venue`, `BanquetBooking` (embeds payments, charges, event orders), `VenueSlot`, `BanquetEnquiry`, `BanquetPackage`, `LaundryService`, `LaundryOrder`, `LinenBatch`, `SecurityIncident`/`SecurityLog`/`SecurityHandover`/`SecurityKey`/`PatrolRoute`, `Visitor`, `Vehicle`, `Driver`, `Trip`, `TripSlot`, `HotelEvent`, `SalesAccount`. Lost & Found reuses `HousekeepingReport`.

**How double-booking is prevented without a replica set:** venues, vehicles and drivers use one row per half hour or quarter hour with a unique index, so a clash fails at the database.

**Integrations:** banquet payments project into Phase 12 finance (`banquet-receipt`) and refunds use the Phase 12 refund process. Guest laundry and transport fares post once to the Phase 3 folio. Linen damage or loss goes through the Phase 4 stock engine. Event and banquet department tasks use the Phase 11 task system. Event vendors can link to Phase 9 vendors. Discounts, paid-booking cancellations and laundry credits use the Phase 1 approval engine.

**Defaults you can change (technical defaults, not hotel policy):** 60-minute banquet setup/teardown per venue; banquet tax 0% until set; visitor approval needed for Guest visitor, Contractor and Interview; Lost & Found retention 90 days; reminders every 5 minutes; alert recipients are users whose role holds the module's manage permission.

**Migrations:** run `npm run migrate` in `server/`. They add permissions and the Security Supervisor and Security Staff roles without removing anything.

**Tests:** `node --test tests/phase14-*.test.js` (needs MongoDB).

**Known gaps (read before go-live):**
- Laundry has no tax; the rate is a property decision still to be made.
- Third-party transport provider costs are recorded on the trip but are not paid through Phase 9.
- Alert recipients are users whose role holds the module's manage permission; there is no separate recipient settings screen.
- Commission is calculated and approved but cannot be adjusted after approval, and it is not paid from this module.
- Patrol checkpoints have no per-visit photo, and uploaded files cannot be deleted.
- Security keys, laundry requests and visitors cannot be edited after creation.
- Agreements limit client rates by date but do not create rate rules in the Phase 2 pricing engine.
- Two people saving a free-text event location at exactly the same moment could both succeed.
- No browser walk-through and no end-to-end tests have been run; the backend suite (all phases) passes, and the frontend builds.
