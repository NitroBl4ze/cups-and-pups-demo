/**
 * Browser-level UI checks for the CRM in headless Chrome/Edge (no npm packages).
 * Usage: start a static server at the project root, then
 *   node tests/tools/run-ui.mjs http://127.0.0.1:8765 [screenshotDir]
 *
 * Checks: login screen renders; per-role navigation matches CRM_PERMISSIONS; every visible
 * route renders without console errors; forbidden routes show the role notice; no horizontal
 * overflow at 320/375/430/768/1024/1440 px; skip link is the first Tab stop; gaming timers
 * tick; a write in one tab appears in another tab (BroadcastChannel); pass page renders a QR.
 * A fresh temporary browser profile is used, so the seeded demo database starts clean.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765';
const shotDir = process.argv[3] || null;
if (shotDir) mkdirSync(shotDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `\n        ${detail}` : ''}`); };
const ROUTES = ['dashboard', 'customers', 'leads', 'instagram', 'whatsapp', 'memberships', 'scan', 'gaming', 'grooming', 'events', 'handoffs', 'data'];
const DEEP = ['customers/cus_01', 'memberships/mem_01', 'leads?view=list', 'leads?view=report'];
const WIDTHS = [320, 375, 430, 768, 1024, 1440];
const USERS = { owner: 'owner@cupsandpups.demo', manager: 'manager@cupsandpups.demo', crm: 'crm@cupsandpups.demo', grooming: 'grooming@cupsandpups.demo', gaming: 'gaming@cupsandpups.demo' };

async function showRoute(page, route) {
  await page.eval(`(() => { window.__prev = document.querySelector('#main')?.firstElementChild || null; location.hash = '#/${route}'; return true; })()`);
  await page.waitFor(`(() => { const m = document.querySelector('#main'); const f = m && m.firstElementChild; return f && f !== window.__prev && !m.querySelector(':scope > .loading'); })()`, 15000)
    .catch(async () => { /* same node re-used (e.g. same route) — fall back to a short settle */ await sleep(400); });
  await sleep(150);
}

async function loginAs(page, role) {
  await page.goto(`${base}/crm/`);
  await page.waitFor('document.querySelector(".login, .shell")', 15000);
  await page.eval(`import('/crm/js/services/auth.js').then(async (a) => { await a.logout?.().catch?.(() => {}); await a.login(${JSON.stringify(USERS[role])}, 'demo123'); return true; })`);
  // Same-document hash navigation would not reboot the app, so force a real reload.
  await page.eval(`(location.hash = '#/dashboard', location.reload(), true)`);
  await sleep(300);
  await page.waitFor('document.readyState === "complete" && document.querySelector(".shell #main .page")', 15000);
}

const overflow = (page) => page.eval(`(() => {
  const w = document.documentElement.clientWidth;
  const offenders = [];
  if (document.documentElement.scrollWidth > w + 1) {
    for (const el of document.querySelectorAll('#main *, .topbar *')) {
      const r = el.getBoundingClientRect();
      if (r.right > w + 1 && r.width > 0 && !el.closest('.table-wrap, .board, .tabs, .cal-day, .sidebar, .segmented')) offenders.push((el.className && String(el.className).slice(0, 40)) || el.tagName);
      if (offenders.length > 4) break;
    }
  }
  return { scroll: document.documentElement.scrollWidth, width: w, inner: window.innerWidth, offenders };
})()`);

const chrome = await launch({ port: 9335 });
let exitCode = 1;
try {
  const page = await chrome.newPage();
  await page.viewport(1440, 900);

  console.log('\nLogin & shell');
  await page.goto(`${base}/crm/`);
  await page.waitFor('document.querySelector(".login")', 30000); // first load seeds the database
  check('login screen renders with one demo button per role', await page.eval('document.querySelectorAll(".demo-account").length') === 5);
  if (shotDir) await page.screenshot(join(shotDir, 'login-1440.png'));
  await page.viewport(375, 812, true);
  if (shotDir) await page.screenshot(join(shotDir, 'login-375.png'));
  const lo = await overflow(page);
  check('login has no horizontal overflow at 375px', lo.scroll <= lo.width + 1, JSON.stringify(lo));
  await page.viewport(1440, 900);

  // Keyboard: the first Tab stop is the skip link.
  await page.eval('document.activeElement?.blur(); document.body.focus(); true');
  await page.key('Tab', 'Tab', 9);
  check('first Tab stop is the skip link', await page.eval('document.activeElement?.classList.contains("skip-link")'));

  // One-tap demo login button works.
  await page.eval('document.querySelector(".demo-account").click(); true');
  await page.waitFor('document.querySelector(".shell #main .page")', 15000);
  check('one-tap demo login opens the dashboard', await page.eval('location.hash.includes("dashboard") || location.hash === ""'));

  console.log('\nRole navigation');
  const perms = await page.eval(`import('/shared/config.js').then((c) => c.CRM_PERMISSIONS)`);
  for (const role of Object.keys(USERS)) {
    await loginAs(page, role);
    const visible = await page.eval('[...document.querySelectorAll(".nav-link")].map((a) => a.dataset.route)');
    const expected = ROUTES.filter((r) => perms[role][r]);
    check(`${role}: nav shows exactly its permitted areas`, JSON.stringify(visible) === JSON.stringify(expected), `got ${visible} expected ${expected}`);
    for (const r of visible) {
      await showRoute(page, r);
      const bad = await page.eval('Boolean(document.querySelector("#main .boot-error, #main [data-error]"))');
      if (bad) check(`${role}: ${r} renders`, false, 'error state shown');
    }
    const forbidden = ROUTES.find((r) => !perms[role][r]);
    if (forbidden) {
      await showRoute(page, forbidden);
      check(`${role}: direct link to "${forbidden}" shows the role notice`, await page.eval('document.querySelector("#main h1")?.textContent.includes("Not part of your role")'));
    }
    check(`${role}: all permitted routes rendered without console errors`, page.errors.length === 0, page.errors.join(' | '));
  }

  console.log('\nResponsive (owner, every route)');
  await loginAs(page, 'owner');
  const overflowFails = [];
  for (const width of WIDTHS) {
    await page.viewport(width, width < 768 ? 812 : 900, width < 768);
    for (const r of [...ROUTES, ...DEEP]) {
      await showRoute(page, r);
      const o = await overflow(page);
      if (o.scroll > o.width + 1 || o.inner > width) overflowFails.push(`${width}px ${r}: scrollWidth ${o.scroll} > ${o.width} (layout viewport ${o.inner}) [${o.offenders.join(', ')}]`);
      if (shotDir && (width === 375 || width === 1440)) await page.screenshot(join(shotDir, `${r.replace(/[/?=]/g, '_')}-${width}.png`), width === 1440);
    }
  }
  check(`no horizontal overflow across ${WIDTHS.length} widths × ${ROUTES.length + DEEP.length} pages`, overflowFails.length === 0, overflowFails.slice(0, 8).join('\n        '));
  check('no console errors during responsive sweep', page.errors.length === 0, page.errors.join(' | '));

  await page.viewport(375, 812, true);
  await showRoute(page, 'dashboard');
  await page.eval('document.querySelector(".menu-btn").click(); true');
  await sleep(350);
  check('mobile menu opens the sidebar drawer', await page.eval('document.querySelector(".shell").classList.contains("menu-open")'));
  await page.key('Escape', 'Escape', 27);
  await sleep(300);
  check('Escape closes the mobile drawer', await page.eval('!document.querySelector(".shell").classList.contains("menu-open")'));
  await page.viewport(1440, 900);

  console.log('\nLayout');
  await showRoute(page, 'grooming');
  check('grooming day view lays groomer columns side by side', await page.eval(`(() => { const c = [...document.querySelectorAll('.cal-col')]; return c.length >= 2 && c.every((x) => Math.abs(x.getBoundingClientRect().top - c[0].getBoundingClientRect().top) < 2); })()`));
  await showRoute(page, 'memberships/mem_01');
  check('pass picks up its type accent colour (CSS custom property)', await page.eval(`Boolean(document.querySelector('.pass')?.style.getPropertyValue('--pass-accent'))`));

  console.log('\nLive behaviour');
  await showRoute(page, 'gaming');
  const c1 = await page.eval('document.querySelector(".station.is-active .clock")?.textContent || null');
  await sleep(2200);
  const c2 = await page.eval('document.querySelector(".station.is-active .clock")?.textContent || null');
  check('gaming timer ticks on screen', c1 && c2 && c1 !== c2, `${c1} → ${c2}`);

  // Cross-tab: write in tab B, see it in tab A without reload.
  await showRoute(page, 'customers');
  const pageB = await chrome.newPage();
  await pageB.goto(`${base}/crm/#/customers`);
  await pageB.waitFor('document.querySelector(".shell #main .page")', 15000);
  await pageB.eval(`Promise.all([import('/crm/js/services/customers.js'), import('/crm/js/services/auth.js')]).then(async ([c, a]) => { const u = await a.currentUser(); await c.saveCustomer({ name: 'Crosstab Tester', phone: '9876500011', email: '', whatsappConsent: true, marketingConsent: false, interests: ['cafe'] }, u); return true; })`);
  let seen = false;
  for (let i = 0; i < 40 && !seen; i++) { await sleep(150); seen = await page.eval('document.querySelector("#main").textContent.includes("Crosstab Tester")'); }
  check('a customer added in another tab appears live (BroadcastChannel)', seen);
  check('second tab had no console errors', pageB.errors.length === 0, pageB.errors.join(' | '));
  await pageB.close();

  console.log('\nPublic pass page');
  await page.goto(`${base}/website/pass.html?code=CP-7KQ2-M9XA`);
  await page.waitFor('document.querySelector(".pass, .msg")', 15000);
  check('pass page renders the pass with a QR code', await page.eval('Boolean(document.querySelector(".pass svg.pass-qr-svg"))'));
  if (shotDir) await page.screenshot(join(shotDir, 'pass-page-1440.png'));
  await page.goto(`${base}/website/pass.html?code=CP-AAAA-AAAA`);
  await page.waitFor('document.querySelector(".pass, .msg")', 15000);
  check('unknown code shows a friendly not-found state', await page.eval('document.querySelector(".msg h1")?.textContent === "Pass not found"'));
  await page.goto(`${base}/index.html`);
  await page.waitFor('document.querySelector(".brand-mark")', 15000);
  check('launcher renders', await page.eval('document.querySelectorAll(".card").length >= 5'));
  if (shotDir) await page.screenshot(join(shotDir, 'launcher-1440.png'), true);
  check('no console errors on pass page and launcher', page.errors.length === 0, page.errors.join(' | '));

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} UI checks passed`);
  exitCode = failed ? 1 : 0;
} catch (err) {
  console.error(err);
} finally {
  await chrome.close();
}
process.exit(exitCode);
