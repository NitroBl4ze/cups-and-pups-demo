# Cups & Pups CRM — feature guide

Scope: the CRM module (`/crm/`), covering FR-1 to FR-7 and FR-13 of the CRM master prompt. Each feature is marked
**Working** (fully functional in the browser), **Simulated** (behaves realistically but talks to no outside service),
**Pending** (depends on another developer's module) or **Unsupported** (not possible in a static browser app).

Every screen has loading, empty, error and success states. Writes are validated, protected against double submits
(buttons go busy), confirmed when destructive, and persisted in IndexedDB. All user-entered text is rendered with `textContent`.

---

## 1. Sign-in, roles and dashboard — Working

- **Login** with email/password or one-tap demo buttons (one per role). Wrong passwords are rejected. The session is kept in the `settings` store (not LocalStorage). *Demo-only; not secure.*
- **Five roles** (`shared/config.js → CRM_PERMISSIONS`): navigation, routes and write buttons follow the role. A direct link to a forbidden area shows a friendly "Not part of your role" page. Read-only areas show a **view** marker in the sidebar and a note on the page.
- **Dashboard** (all numbers come from IndexedDB, nothing is hard-coded):
  - greeting plus a one-sentence summary of the day;
  - quick actions (new customer, new lead, issue pass, scan, book grooming, start session), shown according to role;
  - **Today's work**: grooming to confirm or finish, overdue/due follow-ups, expiring passes, sessions stopped at zero balance, low balances, failed messages, pending billing handoffs;
  - **The day in numbers** ledger: grooming today, studio sessions, new leads (7 days), follow-ups, active and expiring passes, upcoming events, revenue today and this month (billing payments + paid event tickets), customers;
  - salon timeline, live studio floor with ticking clocks, 7-day revenue bars (with an accessible table) and department split, upcoming events, recent customer activity.
- **Notifications bell**: recent activity since you last looked, per user.
- **Live updates**: changes from other tabs arrive over `BroadcastChannel`, with a refresh on window focus as a fallback. Refreshes wait while a dialog is open or you're typing, and keep your scroll and focus.

## 2. Customers and leads — Working

**Customers**
- Searchable list (name, phone, email, notes), filters (interest, membership, source, archived), sort (newest / A–Z), "show more" paging; tables become stacked cards on phones.
- Create and edit with validation: Indian mobile (`6–9` + 9 digits; `+91`/`0` prefixes accepted), email, at least one interest, consent flags, contact preference.
- **Duplicate detection** on normalised phone and email. You see the matches and choose to open the existing profile or save anyway. **Records are never merged silently.**
- Archive and restore (confirmed).
- **Profile**: contact facts, notes, quick actions, and tabs for a unified timeline, pets, grooming, passes, gaming sessions, café purchases (from Billing's orders/invoices), events (from Website's registrations) and WhatsApp messages. Add timestamped notes.

**Leads**
- **Kanban board** (New → Contacted → Follow-up → Booked → Converted / Lost) with drag and drop, plus a **"Move to" select on every card as the keyboard alternative**. Moving to *Lost* asks for a reason; *Converted* happens only through conversion.
- List view with filters (source, assignee, priority, status, follow-up due) and a lead detail dialog (fields, notes, activity, stage buttons).
- New leads are deduplicated against open leads and customers, and queue a simulated WhatsApp welcome.
- **Conversion**: link to an existing customer, or create a new customer (duplicate-checked). The lead keeps a link to the customer.
- **Report**: pipeline funnel, overall conversion rate, conversion by source and by campaign.

## 3. Instagram and WhatsApp automation — Simulated

**Instagram lead ads (simulated)**
- Connect/disconnect a demo account (no credentials asked for or stored).
- *Sync now* / *Import 1* / *Bulk import 5* pull from a fixed pool of 15 fictional sample leads, optionally attributed to a campaign. Some samples deliberately match existing customers or leads: those are **skipped and logged** on the existing record. Every import is logged with counts.
- Campaign management (create, edit, pause/end) and per-campaign conversion.

**WhatsApp (simulated)**
- **Rules** for 8 triggers: enquiry welcome, grooming confirmation, grooming reminder (offset), grooming completed, low gaming balance, membership expiry (offset), event registration, event reminder (offset). Each can be switched on or off, and templates are edited with a live phone preview.
- Template variables: `{{customer}} {{pet}} {{appointment_date}} {{membership_id}} {{remaining_hours}} {{event_name}} {{event_date}} {{expiry_date}}`. Unknown variables are rejected on save.
- **Queue and history** with filters: scheduled, sent, failed, skipped, cancelled. Retry failed messages, cancel scheduled ones, fix the recipient number.
- **Rules enforced**: no consent means the message is *skipped* (logged, never sent); a unique `dedupeKey` per message means re-running a trigger never duplicates it; disabled rules do nothing; invalid numbers fail.
- An automation cycle runs every 15 s while the CRM is open (and on demand with *Run automation now*). It sends due messages and scans for upcoming reminders and expiries. An optional simulated failure rate is available for demos.
- *Nothing leaves the browser.* Real sending would need the WhatsApp Business API and a server.

## 4. Digital passes, QR and scanning — Working (wallet signing unsupported)

- **Four pass types** (provisional prices): Cozy Club, Gamer, Pup Pal, All Access. Each pass gets a unique code `CP-XXXX-XXXX` (no look-alike characters), a 12-month default expiry, stamps and studio hours. Issuing one creates a billing handoff for the fee.
- **Pass page** (`/website/pass.html?code=…`) and in-CRM preview: wallet-style card with a QR code generated locally by `shared/qr.js`, a print/PDF option and a copyable link. *Not a signed Apple/Google Wallet pass (Unsupported without a signing service).*
- Actions: add stamp, redeem reward at the stamp goal, renew (extends from expiry and bills the fee), change expiry, suspend/reactivate (suspension is blocked while a gaming session is open), top up studio time.
- **Scanner** with café-visit and gaming modes:
  - **USB/Bluetooth barcode scanners** (keyboard wedge) work out of the box: keep the box focused and the scanner's Enter submits;
  - **manual entry** accepts `cp 7kq2 m9xa`, `CP7KQ2M9XA` or a pasted pass URL;
  - **camera** via the native `BarcodeDetector` API, only after you click *Use camera*. Where the API is missing, the screen says so.
  - Results: valid, invalid format, not found, expired, suspended, insufficient studio time. Each result offers the next action (add stamp, start session, renew, top up).

## 5. Gaming studio — Working

- **Floor** view of 6 stations with live clocks (played / time left / progress meter), summary counts, and start/pause/resume/end controls.
- **Packages**: 1 h, 5 h, 10 h and custom hours (half-hour steps), all provisional prices. A top-up becomes a billing handoff, and **hours are credited once, only when Billing settles it**.
- **Timing model**: stored as seconds with persisted timestamps, `elapsed = accumulatedSeconds + (active ? now − lastResumedAt : 0)`, so **timers survive refreshes, tab closes and multiple tabs**.
- **Rules**: one open session per member and per station; a pass must be active with enough balance; the deduction happens **once**, atomically, when the session ends (concurrent end calls are safe); the balance never goes negative. If a member runs out mid-session, the session auto-stops capped at the balance and is flagged for review, and a low-balance WhatsApp message is queued when under 1 h remains.
- Members and balances list, session history with filters, and package/station setup (owner/manager/gaming).
- *Simulated boundary:* no PCs or consoles are actually locked or unlocked.

## 6. Grooming salon — Working

- **Pets** (name, species, breed, age, grooming preferences such as shampoo, cut style and handling notes) linked to owners.
- **Services**: 5 provisional services with durations and prices; editable.
- **Calendar**: a day view with one column per groomer (click an empty hour to book), a now-line and colour-coded statuses; a week view; date navigation.
- **Booking** checks business hours (09:00–20:00), **groomer overlaps and pet double-booking**, and suggests free slots.
- **Workflow**: pending → confirmed → in progress → completed (or cancelled / re-opened). Confirming or rescheduling queues a confirmation message; **completing queues a "ready for pickup" message and creates a billing handoff in the same transaction** (idempotency key `grooming:<appointmentId>`, so completing twice never bills twice).

## 7. Events, billing handoffs and data tools

- **Events — Working, read-only.** Upcoming and past events from the Website's `events` / `eventRegistrations` stores: capacity bar, paid/pending counts, takings, attendance, registrations. Editing belongs to the Website admin (*Pending*, owned by the Website developer).
- **Billing handoffs — Working, with a labelled stand-in.** Lists CRM-originated orders (grooming, gaming top-ups, pass fees). Until the Billing module's counter screen exists, owners and managers can *Simulate payment*, which calls the shared `settleOrder()` (invoice + simulated payment + fulfilment, idempotent), or cancel a handoff.
- **Data & settings — Working.**
  - **Export** every store (all modules) as one JSON file (`cups-pups-export` v1; blobs embedded as data URLs; login session excluded).
  - **Import** validates the format, version, store names, ids, duplicate ids and unique codes *before* anything changes, then asks you to type `IMPORT` to confirm. The replace is all-or-nothing.
  - **Reset** restores fresh seed data after you type `RESET`.
  - Owner-only branding (name, powered-by line, tagline), record counts per store, and the device-limitation notice.

## 8. Quality and accessibility

- Semantic landmarks, a skip link (first Tab stop), visible focus rings, labelled controls, `aria-live` toasts, native `<dialog>` modals (focus moves into the dialog and Escape closes it), and keyboard alternatives for drag and drop and calendar slots.
- Text colours use darker "ink" variants of the palette for contrast. Touch targets are at least 44 px for primary controls.
- Responsive from 320 px to 1440 px, with no horizontal page overflow (checked automatically at 320/375/430/768/1024/1440 on every page). The sidebar becomes a drawer below 1024 px (Escape closes it).
- Subtle animations (cup steam, paw-step loader, twinkling pixel stars, staggered lists) are switched off under `prefers-reduced-motion`.

## Known limitations

- Data is per browser profile (see README). There's no server, so there's no multi-device sync or real authentication.
- WhatsApp, Instagram, payments and wallet signing are simulations (see above).
- Camera scanning depends on browser support for `BarcodeDetector` (not available in Firefox or desktop Safari at the time of writing).
- Automation runs only while a CRM tab is open.
