# Cups & Pups — Billing, POS, Inventory & Kitchen: features

Module owner: Developer 2 (FR-8 POS & billing, FR-9 inventory, FR-10 kitchen).
Folders: `/billing/` (counter app), `/kitchen/` (kitchen display), shared order core `shared/orders.js`, and the guest page `/website/order.html` (coordinated with the Website developer).

Status words used here: **Working** (runs in this browser), **Simulated** (labelled on screen; nothing leaves the browser), **Not supported** (says so on screen).

## 1. Sign-in and roles

Billing and the Kitchen display have **their own sessions** (`settings/session:billing`, `settings/session:kitchen`), separate from the CRM (`settings/session`). Signing out of one doesn't sign you out of the others. Demo sign-in only — not secure.

| Role | Billing screens | Kitchen display |
|---|---|---|
| Owner | All, including tax & receipt settings and refunds | Yes |
| Manager | All; settings read-only; refunds | Yes |
| Cashier | Today, Sell, Tables, Orders, Receipts (view/reprint), Menu (read), Stock (read), Guests, Sync (read) | Yes |
| Inventory | Today, Menu (read), Stock, Reports (read), Sync (read) | — |
| Kitchen | Today, Orders (read) | Yes |
| CRM / grooming / gaming staff | No access ("has no access to Billing") | — |

Forbidden screens show "Not part of your role" even when opened by direct link.

## 2. Sell (the POS)

- **Layout:** categories → product grid → cart. Three columns at 1024 px and wider, two columns from 768 to 1023 px, and on phones the cart is a bottom sheet opened from a sticky cart bar.
- **Sources:** Café menu, Grooming services, Gaming packages, and Passes (new or renewal).
- **Search:** `/` focuses the search; Enter adds the first match. Sold-out and archived items can't be added.
- **Lines:** tap a tile to add; plain lines merge. The line dialog edits quantity (1–99), modifiers (e.g. oat milk +₹40, extra shot; optional stock item per modifier) and a kitchen note. Lines already sent to the kitchen are locked below their sent quantity.
- **Discount:** percent (0–100, max 2 dp) or amount (≤ subtotal); **a reason is required**. Tax is charged on the discounted amount.
- **Tax & rounding:** GST 5% (provisional demo value, owner-configurable); total rounded to the nearest rupee (₹0.50 rounds up), shown as a round-off line. All maths in integer paise.
- **Order types:** Takeaway or Dine-in (dine-in needs a free table; busy tables are disabled in the picker). Guest-QR orders are tagged.
- **Customer:** search by name, phone or email; quick-add a walk-in. Duplicates (same phone/email) are shown, never silently merged. Attaching a customer with exactly one active pass attaches the pass too.
- **Pass:** scan or type a pass code (`CP-XXXX-XXXX`). Valid, expired and suspended passes are shown clearly. Expired passes can only be attached for renewal.
- **Hold:** park a sale with a label. Held sales survive reloads and appear under "Held (n)" and on the Orders screen.
- **Send to kitchen:** creates a KOT for **unsent quantities only**. Adding more items later creates an "Add-on" ticket.
- **Charge:** see §3.
- **Cart persistence:** the current cart is saved to IndexedDB (`settings/posCart:<userId>`) as you work and flushed when the page hides, so a reload or crash doesn't lose it.
- **Conflict safety:** if another tab or the kitchen changes the same order while you edit, a banner offers "Load latest". Saving stale edits is refused.
- **Cancel order:** needs a reason; open kitchen tickets are cancelled too. Paid orders can't be cancelled; use a refund.

## 3. Payments (Charge dialog)

| Method | Status |
|---|---|
| Cash | **Working.** Quick amounts (exact, then the next round ₹50 / ₹100 / ₹200 / ₹500 / ₹2,000); live change; shortfall blocks the charge. |
| UPI / Card | **Simulated** — clearly labelled. No bank, UPI app or terminal is contacted. Blocked while the browser reports offline. |
| Other (voucher etc.) | **Simulated** with a reference field. |
| Split | Any mix of the above; "Rest" fills the remainder; only cash can give change. |

- Checkout is **one IndexedDB transaction**: save order → validate tenders → check and deduct recipe stock → invoice → payments → entitlements (gaming hours, pass issue/renewal, café stamp) → KOT for unsent items → table release if everything is served → sync-queue entries.
- **Double-tap / two tabs:** the cart key is the order's idempotency key (`pos:<key>`), and the invoice key is `invoice:<orderId>`. A second Charge returns the existing receipt ("already paid — nothing was charged twice").
- **Insufficient stock** blocks the sale and lists what is short; stock never goes negative.
- After a sale: a big "Give change ₹…" line, the receipt preview, Print and New sale.

## 4. Receipts and refunds

- 80 mm thermal layout: brand, GSTIN (demo), invoice and order numbers, table, cashier, customer, lines with modifiers and notes, discount, tax, round-off, payments (simulated ones are labelled), change, refunds, demo footer.
- **Print** uses the browser's print dialog (`shared/print.js`). Only the receipt is printed, on an 80 mm page. Reprints are marked "TAX INVOICE — REPRINT". A pre-bill ("BILL — NOT PAID") can be printed from a table.
- **Receipts screen:** filter by date range and search; view or reprint.
- **Refund (owner/manager):** full refund with a required reason, an optional restock and negative payment records. It is a **reversal, never a deletion**; gaming hours bought are reversed only if unused (otherwise refused). Invoices containing a membership pass are refused here — reverse passes in the CRM. Idempotent.

## 5. Tables and QR ordering

- **Floor:** a card per table with status derived from live orders and tickets (*Available, Occupied, Order pending, Preparing, Ready, Bill pending*), the open total and a running timer. The legend shows counts.
- **Table dialog:** start an order, add items, charge, request bill, print pre-bill, move to another free table (tickets follow), cancel, release, reprint the last receipt, history.
- A paid table stays held until every ticket is served or staff press **Release**.
- **QR tents:** each table has a permanent code (`TBL-001`…). The QR opens `/website/order.html?table=TBL-001`. Copy link, open a preview, print one tent (A6) or all tents (A4).
- **Guest page** (`/website/order.html`, phone-first): menu from IndexedDB (prices always come from the database, never the page), modifiers, basket, guest name and note, then **Place order**. A reload shows live status ("in the kitchen", "ready") instead of resubmitting. Invalid or inactive table codes and sold-out items get friendly messages. If the table already has an open order, the items are appended as an add-on ticket.
- **Limitation:** the guest page shares this browser's IndexedDB. On a real phone it would need a server — see `OFFLINE-BILLING.md` §5.

## 6. Kitchen display (`/kitchen/`)

- Columns **New → Cooking → Ready to serve**, with large type for across-the-pass reading. History view; search by table, KOT or item.
- Flow: New → Accept → Start cooking → Ready → Served. Invalid jumps are refused. Cancelling needs a reason.
- Live clocks per ticket: amber at 10 min, red at 20 min. Tags for *Guest QR*, *Add-on* and the guest name.
- New tickets raise a toast; an optional beep (Web Audio) can be switched on, and the preference is stored in IndexedDB.
- Print KOT (80 mm).
- Updates arrive live from other tabs (BroadcastChannel) — no reload.

## 7. Menu and settings

- **Menu:** add/edit/archive items with category, price, kitchen flag, availability switch, photo (resized to WebP/JPEG in the browser and stored as a Blob) and a **recipe** (ingredient + quantity per unit sold). Validation covers name, price, duplicates and recipe units.
- **Settings:** tax rate, label, GSTIN, receipt footer, round-off and recipe deduction (owner); modifiers CRUD; tables (add/edit, seats, area, active, permanent codes, QR).

## 8. Inventory

- Items in g / ml / pcs with reorder levels and unit cost.
- **Movements:** inward (supplier, cost), outward, **wastage (reason required)**, adjustment (enter the counted quantity; the difference is recorded). Each movement stores `balanceAfter`.
- Every sale deducts recipe quantities (plus modifier stock) in the same transaction; refunds can restock.
- Tabs: Items, Ledger, Low stock. Low-stock items show on the Billing dashboard.

## 9. Reports

- Presets (today, yesterday, 7 days, 30 days, this month) or a custom range.
- Ledger summary: bills, gross, discounts, tax, round-off, refunds, net, average bill, collected by method.
- Daily bar chart (inline SVG), department split (café / grooming / gaming / memberships / events from paid website registrations), categories, top items, stock movements, low stock.
- **CSV:** invoices and summary, with formula injection neutralised. **Print summary** on A4.
- No double counting: departments sum to net, and payments net to collected (tested).

## 10. Today (dashboard)

Quick actions (new bill, table order, kitchen, customer lookup, scan pass, stock inward, reprint last receipt); today's ledger (net sales, bills, active tables, kitchen queue, low stock, waiting to sync); panels for payments, departments, recent transactions, a mini floor map and items running low.

## 11. CRM integration

- **CRM handoffs** (grooming bills, gaming top-ups, new/renewed passes) appear on Orders → *From CRM* and are charged at the till. Their lines can't be edited at the till. Matching `billing_handoff` queue rows are marked processed.
- Gaming hours, new passes, renewals and café stamps are applied **once**, inside the checkout transaction.
- The CRM's "Simulate payment" stand-in calls the same `checkout()` through `settleOrder()`.

## 12. Accessibility and responsiveness

- Tested at 320, 375, 430, 768, 1024 and 1440 px with no horizontal overflow on any Billing route or the kitchen display.
- Rail navigation on tablet and desktop; bottom bar plus "More" on phones. Skip links, visible focus, labelled controls, `aria-live` for change due and toasts, native `<dialog>` with focus return, and status conveyed by text as well as colour.
- `prefers-reduced-motion` respected. Touch targets are at least 44 px; kitchen buttons are 52 px.
