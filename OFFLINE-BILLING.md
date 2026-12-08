# Cups & Pups — offline billing

What works without a network, how it works, what was actually tested, and the limits.

## 1. Short version

- Once Billing has been opened **online once** on a device, the till, kitchen display and guest-QR page **reload and work with no network**: sell, hold, send to kitchen, take **cash**, print receipts, manage stock, run reports.
- Every business record lives in **this browser's IndexedDB** (`cups_pups_demo`, v1). Nothing needs a server, so nothing is lost when the connection drops.
- UPI and card are **simulated** in this demo and are **blocked while offline** (a real provider would need the network). Cash, and "Other" for vouchers, still work.
- Records that a real deployment would send to a server are put in a local **sync queue** and stay `pending`. **There is no server and no real sync**; the Sync screen has a clearly labelled *simulation* only.

## 2. How it works

| Piece | What it does |
|---|---|
| `/sw.js` (root service worker, cache `cp-v3`) | Precaches the whole app shell: shared layer, every Billing view, Kitchen, `website/order.html`, CSS, icons. **Network-first** with a **4-second timeout**, then falls back to the cache, so a dead or hanging connection ("lie-fi") still opens the app. Navigations fall back to the module's own `index.html`. Tests are never served from cache. |
| IndexedDB | The source of truth for orders, invoices, payments, stock, tables, tickets and settings. Checkout is a single atomic transaction. |
| `navigator.onLine` | Only a **hint**: it drives the Online/Offline pill and blocks simulated UPI/card. A wrong hint can't lose data, because nothing depends on the network. |
| `syncQueue` store | Outbound entries `{ id, type: 'outbound', target: 'server', entityType, entityId, operation, payload, status: 'pending', retryCount, lastError, createdAt, updatedAt }` for orders, invoices, payments (including refund reversals), stock movements, kitchen tickets, menu items, inventory items, tables and billing settings. |
| Sync screen (`#/sync`) | Explains all this; shows the service-worker status and queue counts; **Simulate sync** with a 0 / 25 / 100 % failure rate (entries become `simulated` or `failed` with `retryCount` and `lastError: "Simulated: …"`); **Export JSON** of the queue for a future backend. |
| Cart persistence | The open cart is saved in IndexedDB (`settings/posCart:<userId>`) as you go and flushed on `pagehide`, so a reload, crash or battery swap mid-sale keeps the cart. |
| BroadcastChannel `cups_pups_updates` | Live updates between tabs on the same device (till ↔ kitchen ↔ guest page), with no network involved. |

## 3. What was actually tested offline

`tests/tools/run-offline.mjs` (headless Chrome, fresh profile) was **run on 2026-12-03: 17/17 passed.** It:

1. Starts its **own** static server, opens Billing and the Kitchen display, and waits for the service worker to control the page and precache 81 files (24 under `/billing/`, plus kitchen and `order.html`).
2. **Kills the server process.** Node then confirms connections are refused. It also switches the tab to DevTools offline, so `navigator.onLine === false`.
3. Reloads Billing → it boots from the cache, **still signed in**, and the POS renders. The pill says **Offline**.
4. Picks UPI → Charge is **disabled** with an explanation. Switches to cash, ₹2,000 received.
5. **Cash checkout completes** → receipt dialog with change to give. IndexedDB holds the invoice (`INV-5001`, ₹693), the cash payment, 4 recipe stock movements and 5 `pending` sync entries (order, invoice, payment, stockMovement, kitchenTicket).
6. **Print**: in print media, only the 80 mm receipt is visible and the app is hidden.
7. Reloads the **Kitchen display offline** → it boots from cache and shows the offline sale's ticket.
8. Restarts the server and goes back online → the sync entries are **still pending** (nothing pretends to have synced), and the pill reads "Online · 5 to sync".
9. No console errors in either tab.

Testing found and fixed a real bug. When the Kitchen tab was in front, the Billing tab's Charge dialog closed but the receipt never appeared. Chrome only fires a `<dialog>`'s `close` event during a rendering step, and background tabs don't render. `shared/ui.js → modal()` now resolves directly from `close()`.

## 4. Limits (honest list)

- **First visit must be online.** A device that has never opened Billing has nothing cached.
- **One device = one copy of the data.** IndexedDB is per browser profile and per origin. A second till, a phone or a private window has its own separate database. Use *Export / Import* (CRM → Data & settings) to move data by hand.
- **No real sync, no conflict resolution between devices.** The queue format is ready for a backend; the backend is not part of this demo.
- **Simulated payments only.** No UPI collect, no card terminal, no settlement. Offline, use cash.
- **Updates:** after a new version is deployed, a till that stays offline keeps running the cached version until it next loads online. Bumping `CACHE_VERSION` removes old caches on activate.
- **Storage eviction:** browsers may evict storage under pressure for sites that aren't "persisted". Export regularly in a real trial.
- **Printing** uses the browser's print dialog. Thermal printers work if the OS has a driver and 80 mm paper is selected. There is no ESC/POS or direct USB/Bluetooth printing.

## 5. Same-origin / same-profile limitation (guest QR)

The guest page `/website/order.html?table=TBL-004` writes straight into **this browser's** IndexedDB. In the demo it works when it is opened **in the same browser profile on the same address** as the till, for example in another tab. A customer's own phone has its own empty database: the order would never reach the till. A production rollout needs a small server API between the guest page and the till. The page and `placeWebsiteOrder()` already validate everything server-side-style (prices from the database, idempotent `clientKey`, table and availability checks), so they map directly onto such an API.

## 6. Manual offline check (two minutes)

1. Serve the project (`python -m http.server 8765`), open `http://localhost:8765/billing/`, sign in as Cashier, and wait a few seconds.
2. Stop the server (or DevTools → Network → Offline).
3. Reload. The till opens and the pill says Offline.
4. Add items → Charge → Cash → Record. The receipt shows; Print opens the print dialog.
5. *Sync* lists the new entries as **pending**. Restart the server: they stay pending until you run the labelled simulation.
