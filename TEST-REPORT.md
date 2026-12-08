# Cups & Pups — test report (CRM, Billing & POS, Kitchen, guest QR)

**Run date:** 3 December 2026 · **Browser:** Google Chrome 158.0.8127.89 (headless, fresh temporary profile) on Windows 11 ·
**Server:** `python -m http.server` on `127.0.0.1:8765` · **Runner:** Node 24 (built-in WebSocket/fetch; no npm packages)

| Suite | Command | Result |
|---|---|---|
| Unit / acceptance (in-browser, `cups_pups_test` DB) | `node tests/tools/run-unit.mjs http://127.0.0.1:8765` | **65 / 65 passed** (41 CRM + 24 Billing), no console errors |
| Browser UI checks — CRM | `node tests/tools/run-ui.mjs http://127.0.0.1:8765 <shots>` | **30 / 30 passed** |
| Browser UI checks — Billing, Kitchen, guest QR | `node tests/tools/run-billing-ui.mjs http://127.0.0.1:8765 <shots>` | **39 / 39 passed** |
| **Real offline test** (server killed) | `node tests/tools/run-offline.mjs 8791` | **17 / 17 passed** |
| QR encoder vs reference implementation | scratch scripts (see §3) | **160 / 160 matrices identical** |
| QR decode by an independent decoder (OpenCV) | scratch scripts (see §3) | 13 / 15 decoded; both misses are decoder limits; the rendered pass QR decodes |

These are the actual results of the final run after all fixes, with all four suites re-run together after the last code change. Earlier runs failed and were fixed; see §4 (CRM) and §9 (Billing).

## 1. CRM unit / acceptance tests (`tests/crm.test.js`) — 41/41

Each test starts from a deleted and re-seeded `cups_pups_test` database.

**Database & seed**: creates all 29 stores with `id` keyPath · seeds once and never overwrites on reload · a failed transaction writes nothing (atomic rollback) · money is stored as integer paise.

**Roles & login**: demo login works and a wrong password is rejected · role permissions restrict navigation.

**Customers**: validation catches bad input · create, edit, archive and restore · duplicate detection on normalised phone/email, never silently merging · profile aggregates pets, appointments, passes, gaming, café, events and messages.

**Leads**: a new lead queues a simulated welcome · dedupe against open leads and customers · pipeline moves, with *converted* only via conversion · conversion to a new customer refuses duplicates, and to an existing one links the profile · the conversion report computes rates by source and campaign.

**Instagram import**: requires a connection; dedupes against customers and leads.

**WhatsApp automation**: templates render variables and unknown variables are rejected · consent respected, dedupe enforced, disabled rules do nothing · queue processing sends, invalid numbers fail, retry works · the scheduled scan queues reminders, expiries and registrations once.

**Memberships & scanning**: unique code, 1-year default expiry, billing handoff · scan parsing accepts wedge, URL and compact forms · lookup handles valid, invalid, unknown, expired, suspended and insufficient balance · renew extends from expiry, a suspended pass can't renew, stamps and reward · suspend is blocked while a session is open; reactivate works.

**Gaming sessions**: no overlapping sessions per member or per station · rejects insufficient balance, expired and suspended passes · the timer survives a refresh; pause/resume; exact deduction; no double charge · an exhausted session auto-stops, capped at the balance and flagged, with a low-balance message · concurrent end calls deduct once · a top-up goes to billing and hours are credited once on payment.

**Grooming**: prevents groomer overlaps and pet double-booking · confirm → in progress → complete queues WhatsApp and a billing handoff · reschedule checks conflicts; cancel and re-open.

**Events, dashboard & billing**: dashboard metrics come from IndexedDB records · cancelled handoffs cannot be paid.

**Data tools & cross-tab**: export → validate → import round trip · import validation rejects malformed files without changing data · reset restores seed data · committed writes are broadcast on BroadcastChannel · normalisation helpers.

## 2. CRM browser UI checks (`tests/tools/run-ui.mjs`) — 30/30

- **Login & shell (4)**: one demo button per role (5) · no overflow at 375 px · the first Tab stop is the skip link · one-tap login opens the dashboard.
- **Roles (13)**: for each of the 5 roles, the sidebar shows exactly the areas in `CRM_PERMISSIONS`, every permitted route renders with no error state and no console errors, and a direct link to a forbidden area shows the role notice (4 roles; the owner has none).
- **Responsive (4)**: **no horizontal page overflow at 320, 375, 430, 768, 1024 and 1440 px on 16 pages** (12 routes plus a customer profile, a pass detail, and the leads list/report). The check also asserts the layout viewport did not silently widen. No console errors; the mobile drawer opens, and Escape closes it.
- **Layout (2)**: grooming groomer columns sit side by side · the pass gets its type's accent colour.
- **Live behaviour (3)**: gaming clocks tick on screen · **a customer added in a second tab appears in the first without a reload** · the second tab has no console errors.
- **Pass page & launcher (4)**: the pass renders with an SVG QR · an unknown code shows a friendly not-found state · the launcher renders · no console errors.

Screenshots at 375 px and 1440 px of every page were captured. The key screens (login, dashboard, gaming, grooming, pass detail, pass page, scan, customer profile, WhatsApp, leads) were reviewed by eye, which found the grooming-calendar, money-format and pass-layout bugs listed in §4.

## 3. QR code verification

`shared/qr.js` is a from-scratch encoder (byte mode, Reed–Solomon over GF(256)/0x11D, all 8 masks with penalty scoring, versions 1–40, ECC L/M/Q/H).

- **Bit-exact comparison** against the Python `qrcode` library (forced to byte mode, same version, ECC and mask): **160/160 identical matrices** (4 ECC levels × versions 1–40).
- **Independent decode** with OpenCV's `QRCodeDetector` on 15 sample codes: **13/15 decoded correctly**. The two misses (v13-L, v18-H, both long payloads) are bit-identical to the reference library's output, so they are limits of OpenCV's detector, not encoder bugs. Membership codes such as `CP-7KQ2-M9XA` encode at version 1–2.
- **End to end:** OpenCV decoded the QR from a screenshot of the rendered `/website/pass.html?code=CP-7KQ2-M9XA` page as `CP-7KQ2-M9XA`.

## 4. Defects found by testing and fixed

| Found by | Defect | Fix |
|---|---|---|
| Unit | Membership expiry reminder was not queued while still more than 1 day from its send time | The scan queues expiry messages for future delivery within the 30-day warning window |
| Unit | Suspending a pass read `gamingSessions` outside the transaction scope | Store added to the transaction scope |
| UI (responsive) | **Leads board at ≤ 430 px widened the whole page to 1352 px.** An absolutely positioned visually-hidden label escaped the board's scroll clip (on a real phone the page would zoom out) | Horizontal scrollers (`.board`, `.tabs`, `.cal-day`, `.segmented`, `.table-wrap`) are now containing blocks |
| UI (responsive) | Instagram controls overflowed at 320 px; stacked tables poked out of panels | Filters and buttons wrap; removed `width: 100%` + margins on table wrappers |
| UI (keyboard) | Escape did not close the mobile drawer or the notifications panel | Global Escape handler that returns focus to the opener |
| Visual review | **Grooming day view stacked the columns vertically**: the DOM helper used `Object.assign(el.style, …)`, which silently ignores CSS custom properties (`--cal-cols`, `--pass-accent`) | `h()` now uses `style.setProperty` for `--*` keys; regression checks added |
| Visual review | Money showed "₹3,000.9" | Whole rupees print without decimals (₹999); otherwise always two places (₹3,000.90) |
| Visual review | Pass member ID wrapped mid-code; the 10th stamp wrapped; expiry repeated the date | Pass layout tightened; expiry reads "17 May 2027 · in 165 days" |

## 5. CRM feature status

| Status | Features |
|---|---|
| **Working** | Login and role gating · dashboard · customers (CRUD, duplicates, archive, profile) · leads (board with keyboard alternative, list, conversion, report) · passes (issue, renew, stamps, suspend, expiry) · QR generation · USB-wedge and manual scanning · gaming sessions and balances · grooming pets, services, calendar, conflicts and workflow · billing handoffs · read-only events · export/import/reset · cross-tab live updates · offline shell via the service worker |
| **Simulated** | WhatsApp sending · Instagram lead ads · the CRM's "Simulate payment" stand-in (now runs Billing's real `checkout()` with a simulated UPI tender) · PC/console unlocking (none) |
| **Depends on the browser** | Camera scanning (`BarcodeDetector`: Chrome/Edge on Android, ChromeOS and macOS; not Firefox or desktop Safari) |
| **Pending (other developers)** | Public website and events admin (`/website/admin.html` link on the Events page won't resolve until delivered). Billing and Kitchen are now delivered; see §7–§10. |
| **Unsupported in a static browser app** | Signed Apple/Google Wallet passes · real WhatsApp/Meta APIs · secure authentication · multi-device sync |

## 6. CRM — not covered by automated tests

- Real hardware: USB barcode scanners were exercised as keyboard input in unit tests (`parseScanInput`), not with a physical device. The camera path wasn't exercised (headless Chrome has no camera).
- Browsers other than Chrome 158 were not run in this session. The code uses only standard APIs (IndexedDB, ES modules, `<dialog>`, BroadcastChannel, `crypto.randomUUID`), all supported in current Edge, Firefox and Safari.
- Screen readers were not tested with assistive technology. Semantics were checked in code review (landmarks, labels, `aria-live`, `aria-current`, dialog focus).
- CRM offline mode was not separately automated; the shared service worker and offline reload are covered by the Billing offline test (§8).

---

## 7. Billing unit / acceptance tests (`tests/billing.test.js`) — 24/24

Same harness and fresh `cups_pups_test` database per test.

**Money, tax & tenders (4)**: bill maths (percent discount → tax on the discounted amount → rupee round-off, integer paise) · modifiers add to the unit price; invalid quantities refused · discount validation (percent 0–100 with 2 dp, amount ≤ subtotal) · tenders: cash change, split, non-cash over-payment and short payment refused.

**Checkout (6)**: cash checkout writes order, invoice, payment, recipe stock movements and sync entries atomically (₹510 + 5% = ₹535.50 → ₹536; ₹600 tendered → ₹64 change; beans −36 g, milk −300 ml) · **a double-tapped Charge (two concurrent calls, same cart) bills exactly once** · an invalid payment writes nothing · insufficient stock blocks checkout, leaves stock unchanged and never goes negative · a held cart survives a refresh, and the held order resumes and is charged once · stale edits refused (conflict), paid orders can't be cancelled, cancelling needs a reason.

**Tables & kitchen (4)**: dine-in order → KOT, and extra items create a new ticket only for new quantities; sent lines are locked; a busy table is refused · kitchen flow, invalid transitions, cancel reason and derived table states · moving an unpaid order to a free table (tickets follow), a busy target refused, release after payment · guest QR order: prices from the database, idempotent resubmit, add-on ticket, invalid table and sold-out item refused.

**Menu, stock & refunds (3)**: menu CRUD with validation; archive hides from sale; settings and tables save · stock inward, wastage (reason required), adjustment difference; ledger balances match item quantities · refund = reversal (negative payments, optional restock, idempotent, owner/manager only).

**CRM handoffs & entitlements (3)**: gaming hours sold at the POS credit the pass once, and a refund reverses unused hours · a new pass sold at the POS creates one membership for the chosen customer · a CRM grooming handoff is charged at the till and its handoff row marked processed; the CRM's `settleOrder` stand-in stays idempotent.

**Reports, sync & roles (4)**: no double counting (departments sum to net; payments net to collected; events counted from website registrations) · CSV escapes quotes and commas and neutralises formula cells · sync entries stay pending when the connection returns; the labelled simulation works; JSON export has the documented fields · Billing, Kitchen and CRM sign-ins are separate and permissions are enforced.

## 8. Billing browser checks

### 8.1 `tests/tools/run-billing-ui.mjs` — 39/39

Headless Chrome, fresh profile, three tabs where noted.

- **Login & roles (13)**: the Billing login lists only Billing roles · the CRM staff account is refused · for owner, cashier, inventory and kitchen, the rail shows exactly `BILLING_PERMISSIONS`, a direct link to a forbidden screen shows the role notice, and every permitted route renders with no error state and no console errors.
- **Responsive (4)**: **no horizontal overflow on all 11 Billing routes at 320, 375, 430, 768, 1024 and 1440 px** · no console errors · the phone bottom bar shows · "More" opens the full route list.
- **POS cash sale (6)**: tiles add lines · Charge → Cash (exact) → receipt dialog · exactly one invoice · paid in full in cash and queued for sync as `pending` · **print media shows only the 80 mm receipt, with the app hidden** · the cart is empty afterwards.
- **Hold & resume (3)**: Hold saves a held order and clears the till · **after a page reload** the held sale resumes · it is charged once (same order, one invoice, no longer held).
- **Tables → kitchen (3)**: *Start order* on a free table opens the till as dine-in for that table · *Send to kitchen* creates the KOT · the table card shows "Order pending".
- **Guest QR → kitchen → tables, three tabs (6)**: a guest places an order from a 390 px phone page · the ticket appears live on the kitchen display in another tab · the kitchen moves it New → Accepted → Preparing → Ready · **the Billing tab's table turns "Ready" without a reload** · the guest's status page updates to ready · no console errors.
- **Kitchen responsive (1)**: no overflow at all six widths.
- **Mobile POS (3)**: the cart bar opens the cart sheet with the Charge button fully on screen · no overflow with the sheet open · no console errors in the Billing tab.

### 8.2 `tests/tools/run-offline.mjs` — 17/17 (real offline)

The runner starts its own server, installs the service worker (cache `cp-v3`, 81 files), then **kills the server process** (Node confirms connections are refused) and sets DevTools offline. Results:

- Billing reloads from the cache, still signed in; the POS renders; the pill says Offline.
- UPI (simulated) is blocked offline, with an explanation.
- **Cash checkout completes** and the receipt shows the change. IndexedDB has the invoice, the cash payment, 4 recipe stock movements and 5 `pending` sync entries.
- The receipt prints (80 mm; print media shows only the receipt).
- The Kitchen display reloads offline and shows the sale's ticket.
- After restarting the server, sync entries are **still pending** (no fake sync); the pill reads "Online · 5 to sync".
- No console errors.

Details: [`OFFLINE-BILLING.md`](OFFLINE-BILLING.md).

### 8.3 Visual review

Screenshots of the POS (1366 and 375 px, cart sheet), charge and receipt dialogs, tables (768 px), dashboard, reports, kitchen board (1280 and 375 px) and the guest status page (390 px) were reviewed by eye.

## 9. Billing defects found by testing and fixed

| Found by | Defect | Fix |
|---|---|---|
| Unit | **Every table that had ever had a seeded sale looked permanently occupied.** Historical paid seed orders kept `tableId` with no `tableReleasedAt`, so `ordersOnTable` treated them as still seated and dine-in orders were refused with "Table 01 already has an open order" | Seed sets `tableReleasedAt` on historical sales; `ordersOnTable` ignores `seed:order:*` sales so already-seeded databases are fixed too |
| Offline test | **Receipt never appeared after charging when another tab (the kitchen) was in front.** Chrome only fires a `<dialog>`'s `close` event during a rendering step, and background tabs don't render, so `modal()` never resolved. The sale was saved, but the cashier saw no receipt | `shared/ui.js → modal()` resolves and cleans up directly from `close()`; the `close` event (Esc) uses the same idempotent path. Affects every dialog in every module |
| Unit | Test expected ₹535.50; the till correctly rounds to ₹536 (round-off on by default) | Test corrected (₹536, change ₹64) |
| Smoke | `qrSvg()` returns an element; a tent preview used it as an HTML string | Appended as a node |
| Smoke | POS awaited pass/customer attachment before people data had loaded | `commit()` returns a promise that callers await |
| Smoke | The "sent to kitchen" toast read the order number after the cart was replaced | Number captured first |
| Smoke | Report print header was missing the brand (store not in the snapshot) | `settings` added to the report stores |
| Visual review | The kitchen's most important tap, **Ready**, used a pale wash and looked disabled | Solid sage button on the kitchen display |
| Runner | Several runner timing issues (mid-animation screenshots, throttled timers in background tabs, a selector that matched the wrapper) | Runner waits for state changes instead of fixed sleeps; the `print()` stub records state at call time |

## 10. Billing feature status

| Status | Features |
|---|---|
| **Working** | Billing login with its own session and role gating · POS (café, grooming, gaming, passes; modifiers, notes, discounts with reason, GST and round-off) · cash payment with change · hold/resume across reloads · cart autosave · conflict detection · send to kitchen (unsent quantities only, add-ons) · tables with derived status, move, bill request, pre-bill, release · QR tents (A6/A4 print) · guest QR ordering in the same browser · kitchen display (flow, timers, late warnings, cancel with reason, KOT print, optional beep) · receipts (80 mm print, reprint) · refunds as reversals · menu with photos and recipes · inventory ledger (inward, outward, wastage, adjustment, recipe deduction, low stock) · reports (ranges, departments, methods, top items, CSV, A4 print) · CRM handoffs charged at the till · entitlements applied once · offline till (tested) |
| **Simulated** (labelled) | UPI, card and "other" payments · server sync (labelled simulation with failure rates) |
| **Pending** | Partial (line-level) refunds; invoices containing a membership pass are refused at the till and must be reversed in the CRM · shift open/close and cash-drawer counts · supplier purchase orders |
| **Unsupported in a static browser app** | Real payment providers or terminals · multi-device sync (each browser has its own database) · **guest QR ordering from a customer's own phone** (needs a server; works only in the same browser profile) · direct ESC/POS / Bluetooth thermal printing |

## 11. Billing — not covered by automated tests

- Physical printers: printing was verified by emulating print media and checking what is visible, not on paper or a thermal printer.
- The optional kitchen beep (Web Audio) was not asserted (headless Chrome has no audio output).
- Browsers other than Chrome 158 were not run in this session; service workers, `<dialog>` and BroadcastChannel are standard in current Edge, Firefox and Safari.
- Real phones were not used; phone layouts were tested with device emulation at 320–430 px.

