/**
 * Real offline test for Billing & Kitchen (no npm packages).
 *   node tests/tools/run-offline.mjs [port]
 *
 * 1. Starts its OWN static server (python -m http.server) on a spare port.
 * 2. Loads Billing, Kitchen and the guest QR page online so the service worker installs
 *    and precaches the app shell (cache "cp-v*").
 * 3. KILLS the server process — the origin is now genuinely unreachable — and also
 *    switches the tab to DevTools "offline" so navigator.onLine is false.
 * 4. Reloads Billing from the service-worker cache, signs in state survives, rings up a
 *    cash sale, prints the receipt (print media), and verifies the invoice, payment,
 *    stock movements and pending sync entries in IndexedDB.
 * 5. Reloads the Kitchen display offline and checks the new ticket is there.
 * 6. Restarts the server, goes online, and checks the sync entries are STILL pending
 *    (nothing pretends to have synced to a server).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const port = Number(process.argv[2] || 8791);
const base = `http://127.0.0.1:${port}`;
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `\n        ${detail}` : ''}`); };

function startServer() {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const proc = spawn(py, ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  return proc;
}
async function waitUp(up = true) {
  for (let i = 0; i < 60; i++) {
    const ok = await fetch(`${base}/index.html`, { cache: 'no-store' }).then((r) => r.ok, () => false);
    if (ok === up) return true;
    await sleep(250);
  }
  return false;
}
const idb = (page, expr) => page.eval(`import('/shared/db.js').then(async (db) => (${expr}))`);

let server = startServer();
const chrome = await launch({ port: 9371 });
let exitCode = 1;
try {
  if (!(await waitUp(true))) throw new Error('static server did not start');
  const page = await chrome.newPage();
  await page.viewport(1366, 900);

  console.log('\nOnline: install the service worker');
  await page.goto(`${base}/billing/`);
  await page.waitFor('document.querySelector(".login, .b-shell")', 30000);
  await page.eval(`import('/billing/js/services/auth.js').then(async ({ auth }) => { await auth.logout(); await auth.login('cashier@cupsandpups.demo', 'demo123'); return true; })`);
  await page.waitFor('navigator.serviceWorker && navigator.serviceWorker.controller', 20000).catch(async () => {
    await page.eval('location.reload(); true');
    await page.waitFor('navigator.serviceWorker.controller', 20000);
  });
  const cacheInfo = await page.eval(`(async () => { const keys = await caches.keys(); const name = keys.find((k) => k.startsWith('cp-')); const c = await caches.open(name); const reqs = await c.keys(); const paths = reqs.map((r) => new URL(r.url).pathname); return { name, count: reqs.length, billing: paths.filter((p) => p.startsWith('/billing/')).length, kitchen: paths.includes('/kitchen/index.html'), order: paths.includes('/website/order.html'), pos: paths.includes('/billing/js/views/pos.js') }; })()`);
  check('service worker controls the page and precached the shell', cacheInfo.count > 60 && cacheInfo.pos && cacheInfo.kitchen && cacheInfo.order, JSON.stringify(cacheInfo));
  // Visit the kitchen and the guest page once online too (like a real device would).
  const kitchen = await chrome.newPage();
  await kitchen.viewport(1280, 900);
  await kitchen.goto(`${base}/kitchen/`);
  await kitchen.waitFor('document.querySelector(".login, .k-shell")', 30000);
  await kitchen.eval("(() => { const b = [...document.querySelectorAll('.demo-account')].find((x) => x.textContent.includes('Kitchen')); (b || document.querySelector('.demo-account')).click(); return true; })()");
  await kitchen.waitFor('document.querySelector(".k-board")', 10000);

  console.log('\nGo offline: kill the server');
  server.kill();
  const down = await waitUp(false);
  check('static server is really down (connection refused from Node)', down);
  await page.send('Network.enable');
  await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  await page.eval('location.hash = "#/pos"; location.reload(); true');
  await sleep(500);
  const booted = await page.waitFor('document.querySelector(".b-shell .pos .tile")', 30000).then(() => true, () => false);
  check('Billing reloads offline from the cache, still signed in, POS renders', booted);
  const pill = await page.eval('document.querySelector("#conn-pill")?.textContent || ""');
  check('connection pill says offline', /offline/i.test(pill), pill);

  const before = await idb(page, `({ inv: (await db.getAll('invoices')).length, q: (await db.getAll('syncQueue')).length, beans: (await db.getAll('inventoryItems')).reduce((s, i) => s + (i.qty || 0), 0) })`);
  const ids = await idb(page, `(await db.getAll('menuItems')).filter((m) => m.available !== false && !m.archived && !(m.modifierGroupIds || []).length && (m.recipe || []).length).slice(0, 2).map((m) => m.id)`);
  for (const id of ids) { await page.eval(`document.querySelector('.pos-grid .tile[data-id="${id}"]').click(); true`); await sleep(200); }
  await page.eval('document.querySelector(".pos-cart .charge-btn").click(); true');
  await page.waitFor('document.querySelector("dialog[open].charge-modal")', 5000);
  const pick = (m) => page.eval(`(() => { const r = [...document.querySelectorAll('dialog[open] input[name=pay-method]')].find((x) => x.value === '${m}'); r.click(); return true; })()`);
  await pick('upi');
  await sleep(150);
  const upi = await page.eval(`({ blocked: document.querySelector('dialog[open] .charge-commit').disabled, note: Boolean(document.querySelector('dialog[open] .note-offline')) })`);
  check('UPI (simulated) cannot be recorded while offline — Charge disabled with an explanation', upi.blocked && upi.note, JSON.stringify(upi));
  await pick('cash');
  await sleep(150);
  await page.eval('[...document.querySelectorAll("dialog[open] .cash-quick .chip")].at(-1).click(); true');
  await sleep(150);
  await page.eval('document.querySelector("dialog[open] .charge-commit").click(); true');
  const receipt = await page.waitFor('document.querySelector("dialog[open].receipt-modal")', 8000).then(() => true, () => false);
  const diag = receipt ? '' : JSON.stringify(await page.eval(`({ dialogs: [...document.querySelectorAll('dialog')].map((d) => d.className + (d.open ? ':open' : '') + ' ' + d.textContent.slice(0, 160)), toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) })`)) + ' errors: ' + page.errors.join(' | ');
  check('cash checkout completes offline and shows the receipt', receipt, diag);
  const after = await idb(page, `(async () => { const inv = (await db.getAll('invoices')).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]; const pays = (await db.getAll('payments')).filter((p) => p.invoiceId === inv.id); const moves = (await db.getAll('stockMovements')).filter((m) => m.refType === 'invoice' && m.refId === inv.id); const q = await db.getAll('syncQueue'); return { count: (await db.getAll('invoices')).length, number: inv.invoiceNumber, total: inv.totalPaise, paid: pays.reduce((s, p) => s + p.amountPaise, 0), change: pays.reduce((s, p) => s + (p.changePaise || 0), 0), method: pays[0]?.method, moves: moves.length, qNew: q.length, pending: q.filter((e) => e.status === 'pending').map((e) => e.entityType) }; })()`);
  check('invoice + cash payment saved in IndexedDB while offline', after.count === before.inv + 1 && after.total === after.paid && after.method === 'cash', JSON.stringify(after));
  check('recipe stock movements written for the sale', after.moves >= 1, `${after.moves} movements`);
  check('sale queued in syncQueue as pending', after.qNew > before.q && after.pending.includes('invoice'), after.pending.join(','));
  const changeShown = await page.eval('document.querySelector("dialog[open].receipt-modal")?.textContent || ""');
  check('receipt shows the change to give', /change/i.test(changeShown));

  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  // The stub records what the page looks like at the instant print() is called.
  await page.eval(`window.print = () => { const root = document.getElementById('cp-print-root'); window.__print = { printed: true, page: root?.dataset.page, shown: Boolean(root) && getComputedStyle(root).display !== 'none', shellHidden: getComputedStyle(document.querySelector('.b-shell')).display === 'none', text: (root?.textContent || '').includes(${JSON.stringify(after.number)}) }; }; true`);
  await page.eval(`(() => { const b = [...document.querySelectorAll('dialog[open].receipt-modal button')].find((x) => /Print/.test(x.textContent)); b.click(); return true; })()`);
  await page.waitFor('window.__print', 5000).catch(() => {});
  const pr = (await page.eval('window.__print || null')) || { printed: false };
  check('receipt prints offline (80 mm; print media shows only the receipt)', pr.printed && pr.page === '80mm' && pr.shown && pr.shellHidden && pr.text, JSON.stringify(pr));
  await page.send('Emulation.setEmulatedMedia', { media: '' });
  await sleep(600);

  console.log('\nKitchen offline');
  await kitchen.send('Network.enable');
  await kitchen.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await kitchen.eval('location.reload(); true');
  await sleep(500);
  const kBoot = await kitchen.waitFor('document.querySelector(".k-board")', 30000).then(() => true, () => false);
  check('Kitchen display reloads offline from the cache', kBoot);
  const orderNumber = await idb(page, `(await db.getAll('invoices')).find((i) => i.invoiceNumber === ${JSON.stringify(after.number)}).orderNumber`);
  const kHas = await kitchen.eval(`[...document.querySelectorAll('.kt .kt-num')].some((e) => e.textContent.includes(${JSON.stringify(orderNumber)}))`);
  check('the offline sale’s kitchen ticket is on the board', kHas, orderNumber);

  console.log('\nBack online');
  server = startServer();
  check('server restarted', await waitUp(true));
  await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await sleep(1500);
  const q2 = await idb(page, `(await db.getAll('syncQueue')).filter((e) => e.entityId && e.status === 'pending').length`);
  check('sync entries remain pending after reconnecting (no fake server sync)', q2 >= after.pending.length, `${q2} pending`);
  const pill2 = await page.eval('document.querySelector("#conn-pill")?.textContent || ""');
  check('connection pill says online and shows the pending count', /online/i.test(pill2) && /\d/.test(pill2), pill2);
  check('no console errors (billing, kitchen)', !page.errors.length && !kitchen.errors.length, [...page.errors, ...kitchen.errors].join(' | '));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} offline checks passed`);
  exitCode = failed.length ? 1 : 0;
} catch (err) {
  console.error('Runner error:', err);
} finally {
  await chrome.close();
  try { server.kill(); } catch { /* already gone */ }
  process.exit(exitCode);
}
