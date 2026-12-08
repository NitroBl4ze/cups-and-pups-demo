# Cups & Pups — CRM, Billing & POS, Kitchen (demo)

**Cups & Pups — Powered by Z3Connect.** A browser-only business system for a hybrid café, pet-grooming salon, gaming studio and events venue. It contains:

- **CRM** (`/crm/`, Developer 1): customers, leads, passes, gaming, grooming, messaging.
- **Billing & POS, inventory and reports** (`/billing/`, Developer 2), the **Kitchen display** (`/kitchen/`), and the **table-QR guest ordering page** (`/website/order.html`).
- The **shared layer** (`/shared/`) both build on.

> **Where the data lives — please read before a demo.**
> All data is stored in **this browser's IndexedDB** (database `cups_pups_demo`, version 1). Tabs in the **same browser profile on the same address** share the data and update live (till ↔ kitchen ↔ CRM ↔ guest page). **A different device, a different browser, or a private window has its own separate copy.** There is no server and no remote sync. Use *Data & settings → Export / Import* to move data between devices.

## Run it

No build step and no installs. Serve the project root from any static HTTP(S) server. ES modules and service workers don't run from `file://`.

```bash
# from the project root (or use any static web server / static host)
python -m http.server 8765
```

Then open:

| URL | What |
|---|---|
| `http://localhost:8765/` | Demo launcher |
| `http://localhost:8765/crm/` | CRM (staff) |
| `http://localhost:8765/billing/` | Billing & POS (counter) |
| `http://localhost:8765/kitchen/` | Kitchen display |
| `http://localhost:8765/website/order.html?table=TBL-004` | Guest table-QR ordering (phone layout) |
| `http://localhost:8765/website/pass.html?code=CP-7KQ2-M9XA` | Customer-facing pass page |
| `http://localhost:8765/tests/` | Unit/acceptance tests (uses a separate `cups_pups_test` database) |

### Demo logins

Use the one-tap buttons on the login screen. All passwords are `demo123`. **Demo sign-in is not secure:** roles are a client-side demonstration. CRM, Billing and Kitchen each keep **their own session**.

| Role | Email | Sees |
|---|---|---|
| Owner / Super Admin | `owner@cupsandpups.demo` | Everything; import, reset, branding |
| Manager | `manager@cupsandpups.demo` | Everything; data tools export-only; events read-only |
| CRM & Marketing | `crm@cupsandpups.demo` | Customers, leads, Instagram, WhatsApp, passes, scan |
| Grooming staff | `grooming@cupsandpups.demo` | Grooming calendar & pets, scan, customers (read) |
| Gaming staff | `gaming@cupsandpups.demo` | Gaming studio, scan, passes & customers (read) |
| Cashier | `cashier@cupsandpups.demo` | **Billing**: sell, tables, orders, receipts, guests; **Kitchen** |
| Kitchen staff | `kitchen@cupsandpups.demo` | **Kitchen display**; Billing today + orders (read) |
| Inventory | `inventory@cupsandpups.demo` | **Billing**: stock, menu (read), reports (read) |

Owner and Manager can also use Billing and the Kitchen display. CRM, grooming and gaming staff can't sign in to Billing.

### CRM demo script (≈10 minutes)

1. **Owner → Dashboard.** Today's work, the day in numbers, salon timeline, live studio clocks.
2. **Scan a pass.** Type `CP-7KQ2-M9XA` (valid), `CP-K5VA-9MFH` (expired), `CP-D3GY-8RKS` (suspended). Switch to *Gaming session* and try `CP-B7UL-2XTN` (no hours left).
3. **Gaming studio.** Start a session on a free station, refresh the page (the timer keeps going), pause, end. Exactly the played time is deducted once.
4. **Grooming.** Click an empty slot to book; overlapping bookings are refused. Confirm → Start → Complete queues a WhatsApp message and a billing handoff.
5. **Billing handoffs.** *Simulate payment* issues an invoice through the shared `settleOrder()` function. Top-up hours are credited exactly once.
6. **Leads.** Drag a card across the board, or use its *Move to* menu with the keyboard. Convert a lead; duplicates are flagged, never merged silently.
7. **Instagram → Sync now.** Imports fictional sample leads; matches to existing people are skipped and logged.
8. **WhatsApp.** See the queue, edit a template (unknown variables are rejected), retry the failed message.
9. **Open a second tab.** Change something in one tab and the other updates live.
10. **Data & settings.** Export JSON, then *Reset demo data* (type `RESET`) before the next demo.

### Billing & kitchen demo script (≈10 minutes)

1. **Cashier → Sell.** Tap Cappuccino twice and Masala fries; add oat milk on one cappuccino; give 10% off (a reason is required). **Charge → Cash → ₹2,000**: the receipt shows the change. *Print receipt* prints only the 80 mm receipt.
2. **Double-tap safety.** Tap *Charge* twice quickly, or charge the same held order in two tabs: one invoice is created.
3. **Hold.** Add an item → *Hold* with a label → reload → *Held (1)* → resume → charge.
4. **Tables.** Open *Tables* → a free table → *Start order* → add items → *Send to kitchen*. The card turns *Order pending*.
5. **Kitchen.** Open `/kitchen/` in a second tab (Kitchen staff). The ticket is there; *Accept → Start cooking → Ready*. The table in the first tab turns *Ready* live.
6. **Guest QR.** In a third tab open `/website/order.html?table=TBL-004` (or use *QR tent → Open preview*), order two items, and reload: it shows status, not a duplicate order. The kitchen gets the ticket tagged *Guest QR*.
7. **CRM handoff.** Complete a grooming appointment in the CRM, then go to Billing → *Orders → From CRM* → *Charge*.
8. **Stock.** *Stock* → see the recipe deductions from step 1 in the ledger; record wastage (reason required); *Low stock* tab.
9. **Reports.** *Today* / *7 days*: departments, payment methods, top items; export CSV; print the summary.
10. **Offline.** Stop the server (or DevTools → Offline), reload Billing, and ring up a cash sale. *Sync* shows it waiting, honestly. See [`OFFLINE-BILLING.md`](OFFLINE-BILLING.md).

## Project layout

```
/index.html          demo launcher
/sw.js               shared service worker (network-first, offline fallback)
/assets/             favicon
/shared/             config, schema, db, seed (+ seed-addenda), utils, events, icons, qr, pass, transactions,
                     ui (h()/modal/toasts), auth (per-module sessions), orders (order core: bill maths,
                     checkout, kitchen, tables, refunds), identity (customer/pass lookup), print,
                     theme.css, components.css, pass.css
/crm/                index.html, css/crm.css, js/app.js, js/ui.js, js/dialogs.js, js/services/*, js/views/*
/billing/            index.html, css/billing.css, js/app.js, charge.js, receipt.js, pos-bridge.js,
                     js/services/(auth, cart, catalog, inventory, reports, sync), js/views/* (11 screens)
/kitchen/            index.html, css/kitchen.css, js/app.js
/website/pass.html   customer pass page   /website/order.html   guest table-QR ordering
                     (coordinated files; the Website developer owns /website/)
/tests/              index.html + harness.js + crm.test.js + billing.test.js; tools/ has headless runners
```

## Technology

HTML5, CSS3, vanilla JavaScript (ES modules) and IndexedDB, nothing else: no frameworks, no npm packages, no CDNs, no external fonts, no backend. Icons and illustrations are inline SVG. The QR encoder in `shared/qr.js` is written from scratch and verified against a reference implementation (see `TEST-REPORT.md`). Business data never touches LocalStorage or SessionStorage.

## What is real vs simulated

| Area | Status |
|---|---|
| Customers, leads, passes, gaming timers, grooming calendar, persistence, cross-tab sync, export/import/reset | **Working** (in-browser) |
| QR generation, USB-scanner (keyboard wedge) and manual entry | **Working** |
| Camera scanning | **Working where the browser has `BarcodeDetector`** (Chrome/Edge on Android, ChromeOS, macOS); elsewhere the screen says camera scanning isn't supported and manual/USB entry still works |
| WhatsApp messages | **Simulated**: queued, "sent" and failed locally; nothing leaves the browser |
| Instagram lead ads | **Simulated**: a fixed pool of fictional sample leads; no Meta login, no scraping |
| POS, cash payments, receipts and printing, holds, tables, kitchen display, guest QR orders (same browser), menu, inventory and recipe deduction, refunds, reports and CSV | **Working** (in-browser) |
| Offline till (reload and cash sale with no network, after one online visit) | **Working**: tested by killing the server (`OFFLINE-BILLING.md`) |
| UPI / card / other payments | **Simulated** and labelled on screen and on receipts; no money moves; blocked while offline |
| Server sync | **Simulated**: entries are queued locally and stay pending; a labelled simulation can mark them; nothing is uploaded |
| Guest QR ordering from a customer's own phone | **Not supported without a server**: the page shares this browser's IndexedDB, so it works in the same browser profile only |
| Thermal printers | Browser print dialog on an 80 mm page; **no** ESC/POS or direct USB/Bluetooth printing |
| Wallet pass | **Visual preview** only; a signed Apple/Google Wallet pass needs a production signing service |
| Login/roles | **Demo only**, not secure |
| Public website & events admin | **Pending**: owned by the Website developer. The CRM and Billing read events/registrations. |

More detail: [`CRM-FEATURES.md`](CRM-FEATURES.md) · [`POS-FEATURES.md`](POS-FEATURES.md) · [`OFFLINE-BILLING.md`](OFFLINE-BILLING.md) · [`INTEGRATION-CONTRACT.md`](INTEGRATION-CONTRACT.md) · [`TEST-REPORT.md`](TEST-REPORT.md)

## Running the tests

In a browser, open `/tests/`. Headless, with Chrome or Edge installed and Node 22+ (it uses Node's built-in WebSocket; no packages):

```bash
python -m http.server 8765 --bind 127.0.0.1      # terminal 1, project root
node tests/tools/run-unit.mjs        http://127.0.0.1:8765   # 65 unit/acceptance tests (41 CRM + 24 Billing)
node tests/tools/run-ui.mjs          http://127.0.0.1:8765 [screenshotDir]   # 30 CRM browser UI checks
node tests/tools/run-billing-ui.mjs  http://127.0.0.1:8765 [screenshotDir]   # 39 Billing/Kitchen/QR UI checks
node tests/tools/run-offline.mjs     8791   # 17 checks; starts and KILLS its own server on that port
```

Set `CHROME_PATH` if Chrome/Edge is installed somewhere unusual.

## Notes for the demo

- All people, phone numbers (`90000 101xx`) and emails (`@example.com`) are fictional.
- Seed data is written **once**. Reloading never overwrites your changes; use *Reset demo data* to start over. Seed dates are relative to the day of the first load (or reset).
- Prices, package sizes, GST at 5% (with rupee round-off), the demo GSTIN and membership rules are **provisional demo values**.
- Order numbers made in the demo start at `O-5001` / `INV-5001` / `KOT-201`; seeded history uses lower numbers.
- Branding is configurable by the owner in *Data & settings*.
