/**
 * Browser-level checks for Billing & POS, the Kitchen display and the guest QR page,
 * in headless Chrome/Edge (no npm packages). Usage: start a static server at the project root, then
 *   node tests/tools/run-billing-ui.mjs http://127.0.0.1:8765 [screenshotDir]
 *
 * Checks: login + role separation; per-role navigation matches BILLING_PERMISSIONS; every
 * route renders without console errors; no horizontal overflow at 320/375/430/768/1024/1440 px;
 * POS: add items → charge cash → receipt (and print media shows only the receipt); hold →
 * resume; table → start order → send to kitchen; guest QR order (other tab) → kitchen →
 * ready → table state; mobile cart sheet. A fresh temporary browser profile is used.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765';
const shotDir = process.argv[3] || null;
if (shotDir) mkdirSync(shotDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `\n        ${detail}` : ''}`); };
const ROUTES = ['dashboard', 'pos', 'tables', 'orders', 'receipts', 'menu', 'inventory', 'reports', 'customers', 'settings', 'sync'];
const WIDTHS = [320, 375, 430, 768, 1024, 1440];
const PERMS = {
  owner: ROUTES,
  cashier: ['dashboard', 'pos', 'tables', 'orders', 'receipts', 'menu', 'inventory', 'customers', 'sync'],
  inventory: ['dashboard', 'menu', 'inventory', 'reports', 'sync'],
  kitchen: ['dashboard', 'orders']
};
const shot = async (page, name, full = false) => { if (shotDir) await page.screenshot(join(shotDir, name), full); };

async function showRoute(page, route) {
  await page.eval(`(() => { window.__prev = document.querySelector('#main')?.firstElementChild || null; location.hash = '#/${route}'; return true; })()`);
  await page.waitFor(`(() => { const m = document.querySelector('#main'); const f = m && m.firstElementChild; return f && f !== window.__prev && !m.querySelector(':scope > .loading'); })()`, 15000)
    .catch(async () => { await sleep(400); });
  await sleep(200);
}

async function billingLogin(page, email) {
  await page.goto(`${base}/billing/`);
  await page.waitFor('document.querySelector(".login, .b-shell")', 30000);
  await page.eval(`import('/billing/js/services/auth.js').then(async ({ auth }) => { await auth.logout(); await auth.login(${JSON.stringify(email)}, 'demo123'); return true; })`);
  await page.eval(`(location.hash = '#/dashboard', location.reload(), true)`);
  await sleep(300);
  await page.waitFor('document.readyState === "complete" && document.querySelector(".b-shell #main .page")', 20000);
}

const overflow = (page) => page.eval(`(() => {
  const w = document.documentElement.clientWidth;
  const offenders = [];
  if (document.documentElement.scrollWidth > w + 1) {
    for (const el of document.querySelectorAll('#main *, .b-top *, .bottom-bar *')) {
      const r = el.getBoundingClientRect();
      if (r.right > w + 1 && r.width > 0 && !el.closest('.table-wrap, .segmented, .tabs, .cat-chips, .chip-row')) offenders.push((el.className && String(el.className).slice(0, 40)) || el.tagName);
      if (offenders.length > 4) break;
    }
  }
  return { scroll: document.documentElement.scrollWidth, width: w, offenders };
})()`);

const idb = (page, expr) => page.eval(`import('/shared/db.js').then(async (db) => (${expr}))`);
const clickText = (page, sel, text) => page.eval(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(text)}) && !x.disabled); if (!b) return false; b.click(); return true; })()`);

const chrome = await launch({ port: 9351 });
let exitCode = 1;
try {
  const page = await chrome.newPage();
  await page.viewport(1366, 900);

  console.log('\nLogin & roles');
  await page.goto(`${base}/billing/`);
  await page.waitFor('document.querySelector(".login")', 30000);
  const demoRoles = await page.eval('[...document.querySelectorAll(".demo-account strong")].map((e) => e.textContent)');
  check('Billing login lists only Billing roles (no CRM/grooming/gaming)', demoRoles.length >= 4 && !demoRoles.some((r) => /CRM|Groom|Gaming/i.test(r)), demoRoles.join(', '));
  await shot(page, 'billing-login-1366.png');
  const forbidden = await page.eval(`import('/billing/js/services/auth.js').then(({ auth }) => auth.login('crm@cupsandpups.demo', 'demo123').then(() => 'allowed', (e) => e.code))`);
  check('CRM staff account is refused by Billing', forbidden === 'forbidden', forbidden);

  for (const [role, allowed] of Object.entries(PERMS)) {
    await billingLogin(page, `${role}@cupsandpups.demo`);
    const nav = await page.eval('[...new Set([...document.querySelectorAll(".rail .rail-list [data-route]")].map((a) => a.dataset.route))]');
    check(`${role}: navigation matches permissions`, JSON.stringify([...nav].sort()) === JSON.stringify([...allowed].sort()), `got ${nav.join(',')}`);
    const deny = ROUTES.find((r) => !allowed.includes(r));
    if (deny) {
      await showRoute(page, deny);
      check(`${role}: direct link to "${deny}" shows the role notice`, await page.eval('document.querySelector("#main h1")?.textContent.includes("Not part of your role")'));
    }
    const errsBefore = page.errors.length;
    let bad = [];
    for (const r of allowed) {
      await showRoute(page, r);
      if (await page.eval('Boolean(document.querySelector("#main .empty-error"))')) bad.push(r);
    }
    check(`${role}: every permitted route rendered without error state or console errors`, !bad.length && page.errors.length === errsBefore, `${bad.join(',')} ${page.errors.slice(errsBefore).join(' | ')}`);
  }

  console.log('\nResponsive (owner, every route)');
  await billingLogin(page, 'owner@cupsandpups.demo');
  const over = [];
  const errsBefore = page.errors.length;
  for (const w of WIDTHS) {
    await page.viewport(w, w < 768 ? 812 : 900, w < 768);
    for (const r of ROUTES) {
      await showRoute(page, r);
      const o = await overflow(page);
      if (o.scroll > o.width + 1) over.push(`${r}@${w}: ${o.scroll}>${o.width} ${o.offenders.join(',')}`);
      if (shotDir && ['pos', 'tables', 'dashboard', 'reports'].includes(r) && [375, 768, 1440].includes(w)) await shot(page, `billing-${r}-${w}.png`);
    }
  }
  check(`no horizontal overflow across ${WIDTHS.length} widths × ${ROUTES.length} routes`, !over.length, over.slice(0, 6).join(' | '));
  check('no console errors during responsive sweep', page.errors.length === errsBefore, page.errors.slice(errsBefore).join(' | '));
  await page.viewport(375, 812, true);
  await showRoute(page, 'dashboard');
  const bottom = await page.eval('(() => { const b = document.querySelector(".bottom-bar"); return b && getComputedStyle(b).display !== "none" && b.getBoundingClientRect().bottom <= innerHeight + 1; })()');
  check('bottom navigation shows on phones', bottom);
  await clickText(page, '.bottom-bar button', 'More');
  await sleep(300);
  check('"More" opens the full route list', await page.eval('Boolean(document.querySelector("dialog[open].more-modal a[href=\'#/reports\']"))'));
  await page.eval('document.querySelector("dialog[open]")?.close(); true');

  console.log('\nPOS · cash sale (cashier)');
  await page.viewport(1366, 900);
  await billingLogin(page, 'cashier@cupsandpups.demo');
  await showRoute(page, 'pos');
  const before = await idb(page, `(await db.getAll('invoices')).length`);
  await page.eval(`import('/shared/db.js').then(async (db) => { window.__menu = (await db.getAll('menuItems')).filter((m) => m.available !== false && !m.archived && !(m.modifierGroupIds||[]).length).slice(0, 2).map((m) => m.id); return true; })`);
  const added = await page.eval(`(() => { let n = 0; for (const id of window.__menu) { const t = document.querySelector('.pos-grid .tile[data-id="' + id + '"]'); if (t && !t.disabled) { t.click(); n++; } } return n; })()`);
  await sleep(500);
  // Items with modifier groups open a dialog; plain items add straight away.
  if (await page.eval('Boolean(document.querySelector("dialog[open]"))')) { await page.eval('document.querySelector("dialog[open] form button[type=submit], dialog[open] .modal-actions .btn-primary")?.click(); true'); await sleep(300); }
  const lines = await page.eval('document.querySelectorAll(".pos-cart .cart-line").length');
  check('tapping product tiles adds cart lines', added >= 1 && lines >= 1, `added ${added}, lines ${lines}`);
  await shot(page, 'pos-cart-1366.png');
  await page.eval('document.querySelector(".pos-cart .charge-btn").click(); true');
  await page.waitFor('document.querySelector("dialog[open].charge-modal")', 5000);
  await page.eval('[...document.querySelectorAll("dialog[open] .cash-quick .chip")][0].click(); true');
  await sleep(150);
  await shot(page, 'pos-charge-1366.png');
  await page.eval('document.querySelector("dialog[open] .charge-commit").click(); true');
  const receiptShown = await page.waitFor('document.querySelector("dialog[open].receipt-modal")', 8000).then(() => true, () => false);
  check('Charge → cash (exact) → receipt dialog', receiptShown);
  await shot(page, 'pos-receipt-1366.png');
  const after = await idb(page, `(await db.getAll('invoices')).length`);
  check('exactly one invoice written', after === before + 1, `${before} → ${after}`);
  const last = await idb(page, `(async () => { const inv = (await db.getAll('invoices')).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; const pays = (await db.getAll('payments')).filter((p) => p.invoiceId === inv.id); const q = (await db.getAll('syncQueue')).filter((e) => e.entityId === inv.id); return { total: inv.totalPaise, paid: pays.reduce((s, p) => s + p.amountPaise, 0), method: pays[0]?.method, queued: q.length, status: q[0]?.status }; })()`);
  check('invoice paid in full in cash; queued for sync as pending', last.total === last.paid && last.method === 'cash' && last.queued >= 1 && last.status === 'pending', JSON.stringify(last));

  // Print: emulate print media and confirm only the 80 mm receipt is visible.
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  await page.eval(`window.print = () => { const root = document.getElementById('cp-print-root'); const shell = document.querySelector('.b-shell'); window.__printCalls = (window.__printCalls || 0) + 1; window.__print = { calls: window.__printCalls, page: root?.dataset.page, rootShown: Boolean(root) && getComputedStyle(root).display !== 'none', shellHidden: !shell || getComputedStyle(shell).display === 'none', hasInvoice: /INV-/.test(root?.textContent || '') }; }; true`);
  await clickText(page, 'dialog[open].receipt-modal button', 'Print');
  await page.waitFor('window.__print', 5000).catch(() => {});
  const pr = (await page.eval('window.__print || null')) || { calls: 0 };
  check('print: receipt is the only visible content (80 mm), app hidden', pr.calls === 1 && pr.page === '80mm' && pr.rootShown && pr.shellHidden && pr.hasInvoice, JSON.stringify(pr));
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await sleep(600);
  await clickText(page, 'dialog[open].receipt-modal button', 'New sale');
  await sleep(300);
  check('cart is empty after the sale', await page.eval('document.querySelectorAll(".pos-cart .cart-line").length') === 0);

  console.log('\nPOS · hold & resume');
  await page.eval(`(() => { const t = document.querySelector('.pos-grid .tile[data-id="' + window.__menu[0] + '"]'); t.click(); return true; })()`);
  await sleep(300);
  await clickText(page, '.pos-cart .cart-actions button', 'Hold');
  await page.waitFor('document.querySelector("dialog[open] input")', 5000);
  await page.eval('(() => { const i = document.querySelector("dialog[open] input"); i.value = "UI test hold"; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("dialog[open] form button[type=submit], dialog[open] .modal-actions .btn-primary").click(); return true; })()');
  await sleep(700);
  const heldOrders = await idb(page, `(await db.getAll('orders')).filter((o) => o.held && o.heldLabel === 'UI test hold' && o.status === 'open').map((o) => o.id)`);
  const heldInDb = heldOrders.length;
  check('Hold saves a held order and clears the till', heldInDb === 1 && await page.eval('document.querySelectorAll(".pos-cart .cart-line").length') === 0, `held ${heldInDb}`);
  await page.eval('location.reload(); true');
  await page.waitFor('document.querySelector(".b-shell .pos")', 20000);
  await sleep(400);
  await clickText(page, '.pos-cart button', 'Held (');
  await page.waitFor('document.querySelector("dialog[open] .pick-list")', 5000);
  await clickText(page, 'dialog[open] .pick-list button', 'UI test hold');
  await sleep(600);
  check('after a reload, the held sale resumes into the till', await page.eval('document.querySelectorAll(".pos-cart .cart-line").length') === 1 && await page.eval('/O-\\d+/.test(document.querySelector(".pos-cart .cart-title h2").textContent)'));
  await page.eval('document.querySelector(".pos-cart .charge-btn").click(); true');
  await page.waitFor('document.querySelector("dialog[open].charge-modal")', 5000);
  await page.eval('[...document.querySelectorAll("dialog[open] .cash-quick .chip")][0].click(); document.querySelector("dialog[open] .charge-commit").click(); true');
  await page.waitFor('document.querySelector("dialog[open].receipt-modal")', 8000);
  const heldPaid = await idb(page, `(async () => { const o = await db.get('orders', ${JSON.stringify(heldOrders[0])}); const inv = (await db.getAll('invoices')).filter((i) => i.orderId === o.id); return { status: o.status, held: o.held, invoices: inv.length }; })()`);
  check('resumed held order is charged once (same order, one invoice, no longer held)', heldPaid.status === 'paid' && heldPaid.invoices === 1 && !heldPaid.held, JSON.stringify(heldPaid));
  await clickText(page, 'dialog[open].receipt-modal button', 'New sale');
  await sleep(300);

  console.log('\nTables → kitchen');
  await showRoute(page, 'tables');
  const freeCard = await page.eval(`(() => { const c = [...document.querySelectorAll('.table-card.st-available')][0]; if (!c) return null; const name = c.getAttribute('aria-label').split(',')[0]; c.click(); return name; })()`);
  await page.waitFor('document.querySelector("dialog[open].table-modal")', 5000);
  await clickText(page, 'dialog[open].table-modal button', 'Start');
  await page.waitFor('document.querySelector(".b-shell .pos")', 8000);
  await sleep(500);
  const tableSel = await page.eval('document.querySelector(".pos-cart .table-pick")?.selectedOptions[0]?.textContent || ""');
  check('Start order from a free table opens the till as dine-in for that table', freeCard && tableSel.startsWith(freeCard), `${freeCard} / ${tableSel}`);
  const kitchenId = await idb(page, `(await db.getAll('menuItems')).find((m) => m.kitchen && m.available !== false && !m.archived && !(m.modifierGroupIds||[]).length)?.id`);
  await page.eval(`document.querySelector('.pos-grid .tile[data-id="${kitchenId}"]')?.click(); true`);
  await sleep(300);
  await clickText(page, '.pos-cart .cart-actions button', 'Send to kitchen');
  await sleep(900);
  const kt = await idb(page, `(await db.getAll('kitchenTickets')).filter((k) => k.tableName === ${JSON.stringify(freeCard)} && k.status === 'new').length`);
  check('Send to kitchen creates a KOT for that table', kt === 1, `tickets ${kt}`);
  await showRoute(page, 'tables');
  const st = await page.eval(`[...document.querySelectorAll('.table-card')].find((c) => c.getAttribute('aria-label').startsWith(${JSON.stringify(freeCard)}))?.className`);
  check('table card now shows "order pending"', /st-order_pending/.test(st || ''), st);

  console.log('\nGuest QR → kitchen → tables (three tabs)');
  const kitchen = await chrome.newPage();
  await kitchen.viewport(1280, 900);
  await kitchen.goto(`${base}/kitchen/`);
  await kitchen.waitFor('document.querySelector(".login, .k-shell")', 30000);
  await kitchen.eval(`(() => { const b = [...document.querySelectorAll('.demo-account')].find((x) => x.textContent.includes('Kitchen')); (b || document.querySelector('.demo-account')).click(); return true; })()`);
  await kitchen.waitFor('document.querySelector(".k-board")', 10000);
  const guest = await chrome.newPage();
  await guest.viewport(390, 844, true);
  const freeCode = await idb(page, `(async () => { const { tableStates } = await import('/shared/orders.js'); const s = await db.snapshot(['tables', 'orders', 'kitchenTickets']); const st = tableStates(s.tables, s.orders, s.kitchenTickets); return s.tables.find((t) => t.active !== false && st.get(t.id).status === 'available')?.code; })()`);
  await guest.goto(`${base}/website/order.html?table=${freeCode}`);
  await guest.waitFor("document.querySelector('.o-item')", 20000);
  await guest.eval(`(() => { const li = [...document.querySelectorAll('.o-item')].find((x) => !x.querySelector('button')?.disabled); li.querySelector('button').click(); return true; })()`);
  await sleep(400);
  if (await guest.eval("Boolean(document.querySelector('dialog[open]'))")) { await guest.eval("document.querySelector('dialog[open] form button[type=submit]').click(); true"); await sleep(300); }
  await guest.eval("document.querySelector('#bar button').click(); true"); await sleep(400);
  await guest.eval("(() => { const i = document.querySelector('#o-guest'); if (i) i.value = 'UI guest'; return true; })()");
  await guest.eval("document.querySelector('dialog[open] form button[type=submit]').click(); true");
  await guest.waitFor("document.querySelector('.o-status')", 8000).catch(() => {});
  check('guest places a QR order from a phone-sized page', await guest.eval("Boolean(document.querySelector('.o-status')) && /order=/.test(location.search)"));
  await shot(guest, 'qr-status-390.png');
  const tableName = await idb(page, `(await db.getAll('tables')).find((t) => t.code === ${JSON.stringify(freeCode)}).name`);
  const arrived = await kitchen.waitFor(`[...document.querySelectorAll('.k-col-new .kt')].some((k) => k.querySelector('.kt-table').textContent === ${JSON.stringify(tableName)})`, 8000).then(() => true, () => false);
  check('the ticket appears live on the kitchen display (other tab)', arrived);
  const ticketStatus = () => kitchen.eval(`(() => { const k = [...document.querySelectorAll('.kt')].find((x) => x.querySelector('.kt-table').textContent === ${JSON.stringify(tableName)}); return k ? [...k.classList].find((c) => c.startsWith('st-')) : null; })()`);
  const steps = [];
  for (let i = 0; i < 5; i++) {
    const cur = await ticketStatus();
    steps.push(cur);
    if (cur === 'st-ready') break;
    await kitchen.eval(`(() => { const k = [...document.querySelectorAll('.kt')].find((x) => x.querySelector('.kt-table').textContent === ${JSON.stringify(tableName)}); k.querySelector('.kt-go').click(); return true; })()`);
    await kitchen.waitFor(`(() => { const k = [...document.querySelectorAll('.kt')].find((x) => x.querySelector('.kt-table').textContent === ${JSON.stringify(tableName)}); return k && !k.classList.contains(${JSON.stringify(cur)}); })()`, 5000).catch(() => {});
  }
  console.log('        kitchen steps:', steps.join(' → '));
  check('kitchen moves the ticket to Ready', await kitchen.eval(`[...document.querySelectorAll('.k-col-ready .kt')].some((k) => k.querySelector('.kt-table').textContent === ${JSON.stringify(tableName)})`));
  await shot(kitchen, 'kitchen-1280.png');
  await sleep(800);
  const st2 = await page.eval(`[...document.querySelectorAll('.table-card')].find((c) => c.getAttribute('aria-label').startsWith(${JSON.stringify(tableName)}))?.className`);
  check('Billing tables tab shows that table as Ready without a reload', /st-ready/.test(st2 || ''), st2);
  const gstatus = await guest.waitFor("/ready/i.test(document.querySelector('.o-status')?.textContent || '')", 6000).then(() => true, () => false);
  check('guest status page updates to ready', gstatus);
  check('no console errors in kitchen or guest tabs', !kitchen.errors.length && !guest.errors.length, [...kitchen.errors, ...guest.errors].join(' | '));

  console.log('\nKitchen responsive');
  const kover = [];
  for (const w of WIDTHS) {
    await kitchen.viewport(w, 900, w < 768);
    await sleep(200);
    const o = await kitchen.eval('({ s: document.documentElement.scrollWidth, w: document.documentElement.clientWidth })');
    if (o.s > o.w + 1) kover.push(`${w}: ${o.s}>${o.w}`);
    if (w === 375) await shot(kitchen, 'kitchen-375.png');
  }
  check('kitchen display: no horizontal overflow at 6 widths', !kover.length, kover.join(' | '));

  console.log('\nMobile POS');
  await page.viewport(375, 812, true);
  await showRoute(page, 'pos');
  await page.eval(`document.querySelector('.pos-grid .tile[data-id="${kitchenId}"]')?.click(); true`);
  await sleep(300);
  const bar = await page.eval('(() => { const b = document.querySelector(".pos-cartbar"); return b && getComputedStyle(b).display !== "none"; })()');
  await page.eval('document.querySelector(".pos-cartbar button")?.click(); true');
  await sleep(400);
  await sleep(400); // let the sheet's slide-in transition finish
  const sheet = await page.eval('(() => { const c = document.querySelector(".pos-cart").getBoundingClientRect(); const b = document.querySelector(".pos-cart .charge-btn").getBoundingClientRect(); return { top: Math.round(c.top), bottom: Math.round(c.bottom), chargeBottom: Math.round(b.bottom), ih: innerHeight, ok: c.top < innerHeight && c.width <= innerWidth + 1 && b.top >= 0 && b.bottom <= innerHeight }; })()');
  check('phone: cart bar opens the cart sheet with the Charge button fully on screen', bar && sheet.ok, JSON.stringify(sheet));
  await shot(page, 'pos-sheet-375.png');
  const o375 = await overflow(page);
  check('phone POS has no horizontal overflow with the sheet open', o375.scroll <= o375.width + 1, JSON.stringify(o375));

  check('no console errors in the Billing tab', !page.errors.length, page.errors.join(' | '));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} Billing UI checks passed`);
  exitCode = failed.length ? 1 : 0;
} catch (err) {
  console.error('Runner error:', err);
} finally {
  await chrome.close();
  process.exit(exitCode);
}
