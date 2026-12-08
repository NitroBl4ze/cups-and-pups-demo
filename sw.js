/*
 * Cups & Pups — root service worker (shared by every module).
 * Strategy: network-first for same-origin GET requests with a short timeout, falling back
 * to the cache when the network fails or hangs. Business data is NOT cached here — it lives
 * in IndexedDB. Bump CACHE_VERSION whenever the precache list changes; old caches are
 * deleted on activate. Modules append their files to PRECACHE (coordinate edits — shared file).
 */
const CACHE_VERSION = 'cp-v3';
const NETWORK_TIMEOUT_MS = 4000;
const PRECACHE = [
  './',
  './index.html',
  './assets/favicon.svg',
  // shared layer
  './shared/theme.css', './shared/components.css', './shared/pass.css',
  './shared/config.js', './shared/schema.js', './shared/db.js', './shared/seed.js', './shared/seed-addenda.js', './shared/utils.js',
  './shared/events.js', './shared/icons.js', './shared/qr.js', './shared/pass.js', './shared/transactions.js',
  './shared/ui.js', './shared/orders.js', './shared/identity.js', './shared/auth.js', './shared/print.js',
  // CRM (Developer 1)
  './crm/', './crm/index.html', './crm/css/crm.css',
  './crm/js/app.js', './crm/js/ui.js', './crm/js/dialogs.js', './crm/js/runtime.js',
  './crm/js/services/auth.js', './crm/js/services/automation.js', './crm/js/services/customers.js',
  './crm/js/services/dashboard.js', './crm/js/services/data.js', './crm/js/services/gaming.js',
  './crm/js/services/grooming.js', './crm/js/services/instagram.js', './crm/js/services/leads.js',
  './crm/js/services/memberships.js',
  './crm/js/views/customers.js', './crm/js/views/dashboard.js', './crm/js/views/data.js', './crm/js/views/events.js',
  './crm/js/views/gaming.js', './crm/js/views/grooming.js', './crm/js/views/handoffs.js', './crm/js/views/instagram.js',
  './crm/js/views/leads.js', './crm/js/views/memberships.js', './crm/js/views/scan.js', './crm/js/views/whatsapp.js',
  // Billing & POS (Developer 2) — the whole shell, so the till opens and reloads offline
  './billing/', './billing/index.html', './billing/css/billing.css',
  './billing/js/app.js', './billing/js/charge.js', './billing/js/receipt.js', './billing/js/pos-bridge.js',
  './billing/js/services/auth.js', './billing/js/services/cart.js', './billing/js/services/catalog.js',
  './billing/js/services/inventory.js', './billing/js/services/reports.js', './billing/js/services/sync.js',
  './billing/js/views/dashboard.js', './billing/js/views/pos.js', './billing/js/views/tables.js', './billing/js/views/orders.js',
  './billing/js/views/receipts.js', './billing/js/views/menu.js', './billing/js/views/inventory.js', './billing/js/views/reports.js',
  './billing/js/views/customers.js', './billing/js/views/settings.js', './billing/js/views/sync.js',
  // Kitchen display (Developer 2)
  './kitchen/', './kitchen/index.html', './kitchen/css/kitchen.css', './kitchen/js/app.js',
  // Website pages coordinated by the CRM and Billing developers
  './website/pass.html', './website/order.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // Add individually so one missing file (e.g. a module not deployed yet) never blocks install.
    await Promise.all(PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('cp-') && k !== CACHE_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function shellFor(pathname) {
  if (pathname.includes('/billing/')) return './billing/index.html';
  if (pathname.includes('/kitchen/')) return './kitchen/index.html';
  if (pathname.includes('/crm/')) return './crm/index.html';
  return './index.html';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/tests/')) return; // never serve tests from cache

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const fromCache = async () => {
      const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      if (hit) return hit;
      if (req.mode === 'navigate') return cache.match(shellFor(url.pathname));
      return null;
    };
    const network = fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    });
    // A hanging connection ("lie-fi") falls back to the cache after a few seconds;
    // the network response still refreshes the cache in the background when it arrives.
    const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), NETWORK_TIMEOUT_MS));
    try {
      const first = await Promise.race([network, timeout]);
      if (first !== 'timeout') return first;
      const cached = await fromCache();
      if (cached) { event.waitUntil(network.catch(() => null)); return cached; }
      return await network;
    } catch (err) {
      const cached = await fromCache();
      if (cached) return cached;
      return new Response('Offline and not cached yet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
