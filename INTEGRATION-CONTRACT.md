# Cups & Pups — integration contract (shared layer)

For the CRM, Billing/Kitchen and Website developers. The CRM developer owns most of `/shared/`; the Billing developer owns `shared/orders.js`, `shared/identity.js` and `shared/print.js` (see §11). Everyone keeps shared files backwards compatible.
**Do not fork shared files.** Propose changes (new stores, indexes, enums) so the schema version can be bumped once for everyone.

## 1. Runtime model

- One origin, one browser profile, one IndexedDB database: **`cups_pups_demo`, version 1** (`shared/config.js`). No server.
- Pages load shared code as ES modules, e.g. `import * as db from '../shared/db.js'`.
- Call `await db.init()` before anything else. It opens the database, creates stores and **seeds fictional data once**. It never re-seeds over existing data.
- Tests set `globalThis.CP_DB_NAME_OVERRIDE = 'cups_pups_test'` **before** importing shared modules, so they never touch demo data.
- `/sw.js` is shared. Add your module's files to `PRECACHE` and bump `CACHE_VERSION` (coordinate the edit). Currently `cp-v3`, network-first with a 4 s timeout, then cache; navigations fall back to the module's own `index.html`.
- **Same-origin, same-profile only.** Every page that shares data must be served from the same origin and opened in the same browser profile. A different device has its own database (see `OFFLINE-BILLING.md` §5).

## 2. `shared/db.js` API

| Function | Notes |
|---|---|
| `init()` | Opens and seeds. Safe to call many times (memoised). |
| `get(store, id)` / `getAll(store)` | Read helpers (each is its own readonly transaction). |
| `getAllByIndex(store, index, value)` / `getOneByIndex(...)` / `count(store)` | Index reads. |
| `add(store, rec)` / `put(store, rec)` / `remove(store, id)` | Single-record writes; broadcast after commit. |
| `transaction(storeNames, mode, async (tx) => …, { source })` | Multi-store atomic work. `tx` exposes `get, getAll, getAllByIndex, getOneByIndex, count, add, put, delete, clear, raw`. **Only await `tx.*` calls inside the callback** (awaiting `fetch`/timers lets IndexedDB auto-commit). Throwing aborts and rolls everything back. |
| `snapshot(storeNames)` | Consistent multi-store read. |
| `subscribe(cb)` | `cb({ stores, source, remote })` after any committed change in this tab or another tab; `stores` may be `['*']` (focus refresh, reset, import). |
| `resetDemoData()` / `replaceAllData(data)` | Owner tools; atomic; broadcast with `source: 'reset' / 'import'`. |

**Cross-tab events:** `BroadcastChannel('cups_pups_updates')` carries `{ type: 'change', stores, source, detail, tabId, at }`. Pages also refresh on window focus and visibility change as a fallback. Re-read from IndexedDB on notification; never trust message payloads as data.

## 3. Record conventions (all stores)

- `keyPath: 'id'`. IDs are **strings** from `uid(prefix)` (`crypto.randomUUID()` based), e.g. `cus_…`, `ord_…`. Seed records use readable ids (`cus_01`).
- `createdAt` and `updatedAt` are ISO-8601 strings. Use `nowISO()` from `shared/utils.js`.
- **Money is integer paise** (`totalPaise: 129900` = ₹1,299). Never store floats or rupees. Format with `formatMoney(paise)`.
- Durations are integer **seconds**.
- Phones are stored as entered plus `phoneNormalized` (10 digits, `normalizePhone`); emails plus `emailNormalized`.
- Untrusted text must be rendered with `textContent` (the `h()` helper does this).

## 4. Stores and ownership (29)

The master prompt names 28 stores but says 29; the 29th is **`gamingStations`** (CRM-owned), added so stations are data rather than hard-coded.
"Owner" means the only module that creates and edits records there. Other modules read, or write **only through the shared functions in §6**.

| Store | Owner | Indexes (u = unique) |
|---|---|---|
| settings | shared | — (well-known ids: `brand`, `seedInfo`, `session`, `membershipTypes`, `instagram`, `automation`, `gaming`, `counters`, `notif:<userId>`) |
| users | shared | email (u), role |
| customers | CRM | phoneNormalized, emailNormalized, createdAt |
| leads | CRM | status, phoneNormalized, emailNormalized, assigneeId, externalRef, campaignId |
| activities | shared (append-only) | customerId, entityId, createdAt, type |
| memberships | CRM | code (u), customerId |
| gamingPackages | CRM | — |
| gamingStations | CRM | — |
| gamingSessions | CRM | membershipId, stationId, status, customerId |
| pets | CRM | ownerId |
| groomingServices | CRM | — |
| appointments | CRM | customerId, petId, groomerId, startAt, status |
| automationRules | CRM | trigger |
| messages | CRM | status, customerId, dedupeKey (u) |
| campaigns | CRM | platform |
| menuItems | Billing | category |
| inventoryItems | Billing | sku |
| stockMovements | Billing | itemId |
| tables | Billing | — |
| orders | Billing (CRM creates handoffs via §6) | customerId, status, idempotencyKey (u), createdAt |
| kitchenTickets | Billing/Kitchen | orderId, status |
| invoices | Billing | orderId, customerId, idempotencyKey (u) |
| payments | Billing | invoiceId, customerId, paidAt |
| events | Website | startAt, status |
| eventRegistrations | Website | eventId, customerId |
| websiteContent | Website | section |
| media | Website | — (blobs; exported as data URLs) |
| syncQueue | shared (CRM `billing_handoff` rows; Billing `outbound` rows, §11.6) | status, target |
| auditLogs | shared (append-only) | at, store |

## 5. Enums (`shared/config.js → ENUMS`)

```
interests            cafe | grooming | gaming | events | membership
customerSources      instagram | whatsapp | website | walk_in | referral | manual   (leadSources: same)
contactPreferences   whatsapp | phone | email | none
leadStatuses         new | contacted | follow_up | booked | converted | lost
leadPriorities       low | medium | high
membershipStatuses   active | expired | suspended   (expiry is computed: effectiveMembershipStatus())
gamingSessionStatuses active | paused | ended
appointmentStatuses  pending | confirmed | in_progress | completed | cancelled
messageStatuses      scheduled | sent | failed | skipped | cancelled
orderStatuses        open | sent_to_kitchen | served | billed | paid | cancelled
orderChannels        dine_in | takeaway | qr | crm
invoiceStatuses      issued | paid | refunded | void
paymentMethods       cash | upi | card | other        (all but cash are simulated)
paymentStatuses      captured | refunded
lineTypes            menuItem | groomingService | gamingPackage | membership
menuCategories       coffee | tea | cold | snacks | sandwiches | desserts | meals | specials
tableStatuses        available | occupied | order_pending | preparing | ready | bill_pending   (derived, never stored)
kitchenStatuses      new | accepted | preparing | ready | served | cancelled
inventoryUnits       g | ml | pcs
stockReasons         opening | inward | outward | adjustment | wastage | sale | reversal
syncStatuses         pending | simulated | failed | processed | cancelled
registrationPayment  pending | paid | refunded
registrationAttendance registered | checked_in | no_show | cancelled
species              dog | cat | rabbit | other
```

Display labels come from `label(key)`. Add new values to `ENUMS` and `LABELS` together.

## 6. Shared transaction functions (`shared/transactions.js`)

### 6.1 CRM → Billing handoff

`createBillingHandoff({ kind, customerId, lines, idempotencyKey, meta, createdBy, note })`
(or `createBillingHandoffInTx(tx, …)` inside a larger transaction that includes `HANDOFF_STORES`).

Writes, atomically:

```js
// orders
{ id: 'ord_…', orderNumber: 'O-5001', kind: 'grooming' | 'gaming_topup' | 'membership',
  source: 'crm', channel: 'crm', customerId, tableId: null, status: 'open',
  lines: [{ itemType, refId, name, qty, unitPaise, totalPaise }],
  subtotalPaise, taxPaise, totalPaise,            // GST 5% (RULES.gstRate, provisional)
  idempotencyKey, invoiceId: null, note, meta, createdBy, createdAt, updatedAt }
// syncQueue
{ id: 'sq_…', type: 'billing_handoff', target: 'billing', status: 'pending', orderId, kind, createdAt, updatedAt }
// + activities and auditLogs entries
```

If an order with the same `idempotencyKey` exists, it is returned unchanged (`created: false`).

**Idempotency keys used by the CRM**

| Kind | Key | Meaning |
|---|---|---|
| grooming | `grooming:<appointmentId>` | one bill per completed appointment |
| membership | `membership:<membershipId>` | new pass fee |
| membership | `renewal:<membershipId>:<n>` | n-th renewal fee |
| gaming_topup | `topup:<membershipId>:<uuid>` | each top-up request is a new order; fulfilment is guarded separately (below) |

### 6.2 Billing settles an order

`settleOrder({ orderId, method, actorId })`: the CRM's labelled "Simulate payment" stand-in. **It now delegates to Billing's `checkout()` in `shared/orders.js`** (§11.3), so a handoff settled in either place follows exactly the same rules. At the till, cashiers charge CRM handoffs from *Orders → From CRM*.

- Refuses `cancelled` orders. Already `paid` returns `{ alreadyPaid: true }` and charges nothing twice.
- Creates an invoice (`INV-5001…`, idempotency key `invoice:<orderId>`) and a payment `{ status: 'captured', simulated: true, method }`.
- **Fulfilment exactly once:** for `gaming_topup` it adds `meta.seconds` to `memberships[meta.membershipId].gamingSecondsPurchased` and stamps `order.meta.fulfilledAt`.
- Marks the order `paid`, links `invoiceId`, sets matching `syncQueue` rows to `processed`, and logs activity and audit.

`cancelHandoff({ orderId, reason, actorId })` cancels an `open` order and its queue rows.

Billing may move CRM orders through `sent_to_kitchen | served | billed` as needed, but must not change `lines` or `totalPaise` on a CRM handoff without creating a new order.

### 6.3 Other helpers

`computeTotals(lines)`, `effectiveMembershipStatus(m)`, `gamingBalance(m)` → `{ purchased, used, available }` (seconds), `defaultExpiry(from)`, `logActivity(tx, …)`, `audit(tx, …)`, `nextNumber(tx, counter, start)`, and `BusinessError(message, code)` for user-facing errors.

## 7. Website ↔ CRM

- **Events and registrations are Website-owned.** The CRM only reads them (events page, customer profile, dashboard revenue: paid registrations without a `paymentId` count as event revenue).
- Registration fields the CRM relies on: `eventId, customerId (nullable), name, phone, email, tickets, amountPaise, paymentStatus, attendance, paymentId?, createdAt`.
- When the Website creates a registration for someone new, it may create a **customer** with `source: 'website'` only after checking `findDuplicateCustomers` logic (normalised phone/email). **Never merge identities silently**; link `customerId` only on an exact match, or leave it null for staff to resolve.
- The CRM's automation scans registrations to queue `event_registration` and `event_reminder` messages (dedupe keys `event_registration:<registrationId>` and `event_reminder:<registrationId>:<startAt>`; likewise `grooming_reminder:<appointmentId>:<startAt>` and `membership_expiry:<membershipId>:<expiresAt>`, so rescheduling or renewing produces a fresh reminder).
- **Pass page contract:** `/website/pass.html?code=CP-XXXX-XXXX` is read-only and renders `shared/pass.js → renderPass({ membership, customer, type, brand })`. The CRM created a working version, which the Website developer may restyle but must keep this URL.

## 8. Activity log and audit

- `activities`: human-readable customer timeline `{ type, customerId, entityId, actorId, summary, meta, createdAt }`. Write one for anything a customer-facing person would want to see.
- `auditLogs`: `{ at, actorId, action, store, recordId, summary }` for every business write.

## 9. Export format

`{ format: 'cups-pups-export', formatVersion: 1, database, dbVersion, exportedAt, counts: { <store>: n }, stores: { <store>: [records…] } }`. Blobs become data URLs. `settings/session` is excluded. Import validates (format, versions, store names, ids, unique codes) before replacing everything atomically.

## 10. Change process

1. Open a note to the CRM developer with the store, index or enum you need.
2. The schema change lands in `shared/schema.js` with a `DB_VERSION` bump and an `onupgradeneeded` migration that never drops existing data.
3. Update this document and `tests/`.

## 11. Billing & Kitchen (Developer 2)

### 11.1 Roles and sessions

| Module | Session record | Allowed roles |
|---|---|---|
| CRM | `settings/session` | `CRM_PERMISSIONS` |
| Billing | `settings/session:billing` | `BILLING_PERMISSIONS` (owner, manager, cashier, inventory, kitchen) |
| Kitchen | `settings/session:kitchen` | `KITCHEN_ROLES` (owner, manager, kitchen, cashier) |

All three use `shared/auth.js → createAuth({ module, sessionId, permissions | allowedRoles, roleOrder })`. New demo users are `cashier@`, `kitchen@` and `inventory@cupsandpups.demo` (password `demo123`). `REFUND_ROLES = owner, manager`.

### 11.2 Seed addenda

`shared/seed-addenda.js` upgrades a database seeded by an earlier build **without** changing `DB_VERSION`. Each addendum runs once (it is recorded in `settings/seedInfo.addenda`) and only **adds** missing records. It replaces a legacy seed record only if it was never edited. Addendum `billing-v1` adds the Billing users, menu with recipes, inventory (g/ml/pcs), table codes, billing settings, and live table orders with tickets (skipped for any table that already has an open order). Historical seed sales (`idempotencyKey: seed:order:*`) never hold a table.

### 11.3 `shared/orders.js` API (every write is one atomic transaction)

| Function | Purpose |
|---|---|
| `computeBill(lines, { discount, taxBps, roundOff })` | Pure bill maths in paise: subtotal → discount → tax on the discounted amount → rupee round-off. |
| `normalizeLine(raw)`, `validateDiscount(d, subtotal)`, `validateTenders(total, tenders)` | Validation used by the UI **and** re-run inside transactions. |
| `getBillingSettings(tx?)` | `settings/billing` merged over `DEFAULT_BILLING` (taxBps, taxLabel, gstin, roundOff, recipeDeduction, receipt footer, kitchenSound). |
| `saveOrder(cart, actor)` / `saveOrderInTx(tx, cart, actor, { source })` | Create or update an open order from a cart. Idempotent on `pos:<cart.key>`. Refuses stale edits (`conflict`), busy tables (`table_busy`) and edits to CRM lines. |
| `sendToKitchen({ cart \| orderId, actor })` | KOT for **unsent quantities only** (`line.sentQty`). Key `kot:<orderId>:<seq>`. |
| `placeWebsiteOrder({ tableCode, items:[{ menuItemId, qty, modifierIds, note }], guestName, note, clientKey })` | Guest QR order. Prices come from the database. Appends to the table's open order if there is one. Resubmits with the same `clientKey` return the existing order (`order.meta.qrKeys`). |
| `setTicketStatus({ ticketId, status, actor, reason })` | Follows `KITCHEN_FLOW`: new → accepted → preparing → ready → served; cancel (reason required) from any open state. |
| `moveOrderTable`, `setBillRequested`, `releaseTable`, `cancelOrder({ orderId, reason, actor })` | Table operations. Tickets follow a move. A paid order can't be cancelled. |
| `checkout({ orderId \| cart, tenders, actor, addStamp })` | Atomic: save → validate tenders → stock check and recipe deduction → invoice (`invoice:<orderId>`) → payments → entitlements (gaming hours, pass issue/renew, café stamp) → KOT for unsent items → table release → `outbound` sync rows. A second call returns `{ alreadyPaid: true }`. |
| `refundInvoice({ invoiceId, reason, actor, restock })` | Owner/manager only. Reversal records (negative payments, `reversal` stock moves); idempotent. |
| `tableStates(tables, orders, tickets)`, `ordersOnTable`, `tableByCode`, `isOpenOrder` | Derived table state; never stored. |
| `recordMovementInTx(tx, { itemId, delta, type, reason, refType, refId, actor })` | Stock ledger entry with `balanceAfter`. Refuses negative stock. |
| `invoiceDepartmentSplit(inv)`, `LINE_DEPARTMENT` | Revenue per department, summing exactly to the invoice total. |

`BusinessError.code` values UIs can rely on: `validation`, `payment`, `conflict`, `table_busy`, `invalid_table`, `unavailable`, `insufficient_stock`, `sent_locked`, `invalid_transition`, `already_paid`, `cancelled`, `closed`, `suspended`, `forbidden`, `not_found`, `invalid`, `consumed`, `unsupported`.

### 11.4 Idempotency keys (Billing)

| Record | Key |
|---|---|
| POS order | `pos:<cart.key>` (the cart's key, persisted with the cart, so a double-tap or reload maps to the same order) |
| Invoice | `invoice:<orderId>` |
| Kitchen ticket | `kot:<orderId>:<seq>` |
| Guest QR submission | `clientKey`, stored in `order.meta.qrKeys` |

### 11.5 Guest QR contract

- URL: **`/website/order.html?table=TBL-001`** (table codes are permanent: `tables.code`, `TBL-001`…). The QR tents in Billing encode the absolute URL of this page.
- The page validates the code with `tableByCode` and shows friendly states for unknown, inactive or empty tables. It reads the menu from IndexedDB and submits with `placeWebsiteOrder`. On success it adds `&order=<orderId>` to the URL with `history.replaceState`, so reloading shows live status instead of resubmitting.
- The Website developer may restyle the page but must keep this URL, the `table` parameter and the `placeWebsiteOrder` call.

### 11.6 Sync queue (outbound)

```js
{ id: 'sq_…', type: 'outbound', target: 'server', entityType, entityId, operation, payload,
  status: 'pending' | 'simulated' | 'failed', retryCount, lastError, createdAt, updatedAt }
```

entityType ∈ `order, invoice, payment, stockMovement, kitchenTicket, menuItem, inventoryItem, table, settings`. Rows stay `pending` until the labelled simulation on Billing → Sync runs; nothing is uploaded. CRM `billing_handoff` rows (§6.1) are separate (`type: 'billing_handoff'`) and become `processed` when the order is paid.

### 11.7 Printing

`shared/print.js → printNode(node, { page: '80mm' | 'a6' | 'a4' })` clones the node into `#cp-print-root`, hides everything else in print media and sets `@page`. Used for receipts and KOTs (80 mm), table tents (A6), and tent sheets and report summaries (A4).

### 11.8 Cross-module events

Billing writes with `source: 'billing'`, the kitchen with `source: 'kitchen'`, the guest page with `source: 'website'`, and cart autosaves with `source: 'cart'` (ignored by other screens). Re-read from IndexedDB on any notification.
