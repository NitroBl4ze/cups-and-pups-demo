/**
 * Cups & Pups Billing — shell: boot, demo login, role-gated navigation (icon rail on
 * tablets/desktops, bottom bar on phones), hash router, cross-tab refresh, connection
 * hint and pending-sync count. Works offline once the service worker has cached it.
 */
import * as db from '../../shared/db.js';
import { h, clear, debounce } from '../../shared/utils.js';
import { icon, brandMark, illustration } from '../../shared/icons.js';
import { ROLES } from '../../shared/config.js';
import { broadcastSupported } from '../../shared/events.js';
import { toast, toastError, whenDialogsClosed, errorState, loadingState, withBusy, modal } from '../../shared/ui.js';
import { auth } from './services/auth.js';
import { flushCart } from './services/cart.js';

import dashboard from './views/dashboard.js';
import pos from './views/pos.js';
import tables from './views/tables.js';
import orders from './views/orders.js';
import receipts from './views/receipts.js';
import menu from './views/menu.js';
import inventory from './views/inventory.js';
import reports from './views/reports.js';
import customers from './views/customers.js';
import settings from './views/settings.js';
import sync from './views/sync.js';

const VIEWS = { dashboard, pos, tables, orders, receipts, menu, inventory, reports, customers, settings, sync };
const NAV = [
  { route: 'dashboard', label: 'Today', icon: 'home' },
  { route: 'pos', label: 'Sell', icon: 'cash' },
  { route: 'tables', label: 'Tables', icon: 'table' },
  { route: 'orders', label: 'Orders', icon: 'list' },
  { route: 'receipts', label: 'Receipts', icon: 'receipt' },
  { route: 'menu', label: 'Menu', icon: 'utensils' },
  { route: 'inventory', label: 'Stock', icon: 'box' },
  { route: 'reports', label: 'Reports', icon: 'chart' },
  { route: 'customers', label: 'Guests', icon: 'users' },
  { route: 'sync', label: 'Sync', icon: 'cloud' },
  { route: 'settings', label: 'Settings', icon: 'gear' }
];
const MOBILE_PRIORITY = ['pos', 'tables', 'orders', 'dashboard', 'inventory', 'menu', 'reports', 'receipts', 'customers', 'sync', 'settings'];
const ROLE_HINTS = { owner: 'Everything, incl. settings & refunds', manager: 'Floor, refunds, reports, stock', cashier: 'Sell, tables, orders, guests', inventory: 'Stock & ledger, menu (view), reports', kitchen: 'Orders (view) — use the Kitchen display' };

const app = document.getElementById('app');
const state = { user: null, brand: null, shell: null, main: null, cleanups: [], tickers: [], renderSeq: 0, view: null };

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { route: parts[0] || 'dashboard', params: parts.slice(1), query: new URLSearchParams(qs) };
}

export function navigate(path) {
  const target = path.startsWith('#') ? path : `#/${path.replace(/^\//, '')}`;
  if (location.hash === target) renderRoute(); else location.hash = target;
}

/* ---------- boot ---------- */

async function boot() {
  clear(app).appendChild(loadingState('Opening the till…'));
  try {
    await db.init();
  } catch (err) {
    clear(app).appendChild(h('main', { class: 'boot-error' }, errorState(new Error(`${err.message} Billing stores everything in this browser’s IndexedDB, so it needs a normal (non-private) window on a static HTTP/HTTPS host.`), () => location.reload())));
    return;
  }
  state.brand = (await db.get('settings', 'brand')) || { name: 'Cups & Pups', poweredBy: 'Powered by Z3Connect' };
  state.user = await auth.currentUser();
  if (state.user) renderShell(); else renderLogin();
  db.subscribe(onDataChange);
  window.addEventListener('hashchange', () => { if (state.user) renderRoute(); });
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  setInterval(() => { for (const fn of state.tickers) { try { fn(Date.now()); } catch (e) { console.warn(e); } } }, 1000);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => { /* offline cache optional */ });
  }
}

/* ---------- login ---------- */

async function renderLogin(message = '') {
  stopView();
  state.shell = null;
  document.title = `Sign in · ${state.brand.name} Billing`;
  const users = await auth.listDemoUsers();
  const email = h('input', { type: 'email', id: 'login-email', name: 'email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', id: 'login-password', name: 'password', autocomplete: 'current-password', required: true });
  const err = h('p', { class: 'form-banner', role: 'alert', hidden: !message }, message);
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in', icon('arrowRight', { size: 18 }));
  async function doLogin(e, mail, pass) {
    e?.preventDefault();
    err.hidden = true;
    await withBusy(submit, async () => {
      try {
        state.user = await auth.login(mail ?? email.value, pass ?? password.value);
        if (!location.hash || location.hash === '#/') location.hash = state.user.role === 'cashier' ? '#/pos' : '#/dashboard';
        renderShell();
        toast(`Signed in as ${state.user.name.split(' ')[0]} (${ROLES[state.user.role].label}).`);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        password.setAttribute('aria-invalid', 'true');
      }
    });
  }
  const page = h('main', { class: 'login login-billing', id: 'main' },
    h('section', { class: 'login-art', 'aria-hidden': 'true' },
      h('div', { class: 'login-art-inner' },
        brandMark({ size: 96 }),
        h('p', { class: 'login-art-name' }, state.brand.name),
        h('p', { class: 'login-art-tag' }, 'The till, the tables and the pantry.'),
        h('div', { class: 'login-scene' }, illustration('cup', { size: 120 }), illustration('pup', { size: 132 })))),
    h('section', { class: 'login-panel' },
      h('div', { class: 'login-card' },
        h('p', { class: 'eyebrow' }, `${state.brand.name} · Billing & POS`),
        h('h1', null, 'Open the till.'),
        h('p', { class: 'lede' }, 'Sign in to sell, run tables, manage stock and print receipts — online or off.'),
        h('form', { class: 'login-form', onsubmit: (e) => doLogin(e) }, err,
          h('div', { class: 'field' }, h('label', { for: 'login-email' }, 'Email'), email),
          h('div', { class: 'field' }, h('label', { for: 'login-password' }, 'Password'), password),
          submit),
        h('div', { class: 'demo-accounts' },
          h('h2', { class: 'h-small' }, 'Demo accounts'),
          h('p', { class: 'hint' }, 'One tap signs in. Password for all: ', h('code', null, 'demo123')),
          h('ul', { class: 'demo-list' }, users.filter((u, i, arr) => arr.findIndex((x) => x.role === u.role) === i).map((u) => h('li', null,
            h('button', { class: 'demo-account', type: 'button', onclick: (e) => { email.value = u.email; password.value = u.demoPassword; doLogin(e, u.email, u.demoPassword); } },
              h('span', { class: `avatar avatar-${u.color || 'butter'}`, 'aria-hidden': 'true' }, u.name.split(' ').map((p) => p[0]).join('')),
              h('span', { class: 'demo-account-text' }, h('strong', null, ROLES[u.role].label), h('span', null, `${u.name} · ${ROLE_HINTS[u.role] || ''}`)),
              icon('chevronRight', { size: 18 })))))),
        h('p', { class: 'note' }, icon('info', { size: 16 }), 'Demo sign-in only — roles are a client-side demonstration, not secure authentication. Billing has its own session, separate from the CRM.'))));
  clear(app).appendChild(page);
}

/* ---------- shell ---------- */

function allowedNav() { return NAV.filter((n) => auth.canView(state.user, n.route)); }

function renderShell() {
  const u = state.user;
  const items = allowedNav();
  const link = (n, cls) => h('a', { class: cls, href: `#/${n.route}`, dataset: { route: n.route } }, icon(n.icon, { size: 22 }), h('span', null, n.label));
  const mobile = MOBILE_PRIORITY.map((r) => items.find((n) => n.route === r)).filter(Boolean).slice(0, 4);
  const rail = h('nav', { class: 'rail', 'aria-label': 'Billing' },
    h('a', { class: 'rail-brand', href: '#/dashboard', 'aria-label': `${state.brand.name} Billing home` }, brandMark({ size: 40, animated: false })),
    h('ul', { class: 'rail-list' }, items.map((n) => h('li', null, link(n, 'rail-link')))),
    h('a', { class: 'rail-link rail-kitchen', href: '../kitchen/index.html', target: '_blank', rel: 'noopener' }, icon('flame', { size: 22 }), h('span', null, 'Kitchen')));
  const bottom = h('nav', { class: 'bottom-bar', 'aria-label': 'Billing (mobile)' },
    mobile.map((n) => link(n, 'bottom-link')),
    h('button', { class: 'bottom-link', type: 'button', onclick: openMore, 'aria-haspopup': 'dialog' }, icon('menu', { size: 22 }), h('span', null, 'More')));
  const conn = h('a', { class: 'conn-pill', href: '#/sync', id: 'conn-pill' });
  const top = h('header', { class: 'b-top' },
    h('a', { class: 'b-top-brand', href: '#/dashboard' }, brandMark({ size: 28, animated: false }), h('span', null, h('strong', null, state.brand.name), h('span', { class: 'b-top-sub' }, ' Billing'))),
    h('span', { class: 'b-top-spacer' }),
    conn,
    h('span', { class: 'demo-pill' }, icon('sparkle', { size: 14 }), 'Demo data'),
    h('span', { class: 'b-user' }, h('span', { class: `avatar avatar-${u.color || 'butter'}`, 'aria-hidden': 'true' }, u.name.split(' ').map((p) => p[0]).join('')),
      h('span', { class: 'b-user-text' }, h('strong', null, u.name.split(' ')[0]), h('span', null, ROLES[u.role].label))),
    h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: doLogout, 'aria-label': 'Sign out' }, icon('logout', { size: 18 }), h('span', { class: 'hide-sm' }, 'Sign out')));
  state.main = h('main', { id: 'main', class: 'b-main', tabindex: '-1' });
  state.shell = h('div', { class: 'b-shell' }, rail, h('div', { class: 'b-body' }, top, state.main), bottom);
  clear(app).appendChild(state.shell);
  updateConnection();
  renderRoute();
}

function openMore() {
  modal({
    title: 'Go to', size: 'sm', className: 'more-modal',
    content: (close) => h('div', null,
      h('ul', { class: 'more-list' }, allowedNav().map((n) => h('li', null, h('a', { class: 'more-link', href: `#/${n.route}`, onclick: () => close() }, icon(n.icon, { size: 20 }), n.label, auth.canWrite(state.user, n.route) ? null : h('span', { class: 'tag' }, 'view')))),
        h('li', null, h('a', { class: 'more-link', href: '../kitchen/index.html', target: '_blank', rel: 'noopener' }, icon('flame', { size: 20 }), 'Kitchen display'))),
      h('p', { class: 'hint' }, broadcastSupported() ? 'Live across tabs in this browser.' : 'Refreshes when you return to the tab.'))
  });
}

async function doLogout() {
  await flushCart();
  await auth.logout();
  state.user = null;
  location.hash = '#/dashboard';
  renderLogin();
}

/* ---------- connection & sync pill (navigator.onLine is only a hint) ---------- */

async function updateConnection() {
  const pill = state.shell?.querySelector('#conn-pill');
  if (!pill) return;
  const online = navigator.onLine !== false;
  let pending = 0;
  try { pending = (await db.getAll('syncQueue')).filter((q) => q.type === 'outbound' && (q.status === 'pending' || q.status === 'failed')).length; } catch { /* ignore */ }
  clear(pill).append(icon(online ? 'wifi' : 'wifiOff', { size: 16 }), h('span', null, online ? 'Online' : 'Offline'), h('span', { class: 'conn-count' }, `${pending} to sync`));
  pill.className = `conn-pill ${online ? 'is-online' : 'is-offline'}`;
  pill.title = online ? 'The browser reports a connection (a hint only). There is no backend, so queued changes stay local.' : 'The browser reports no connection. The POS keeps working from this device’s cache and IndexedDB.';
  pill.setAttribute('aria-label', `${online ? 'Online' : 'Offline'} (browser hint), ${pending} local changes waiting to sync — open sync queue`);
}

/* ---------- views ---------- */

function stopView() {
  for (const fn of state.cleanups) { try { fn(); } catch (err) { console.warn(err); } }
  state.cleanups = [];
  state.tickers = [];
}

async function renderRoute({ preserve = false } = {}) {
  if (!state.user || !state.main) return;
  const { route, params, query } = parseHash();
  const view = VIEWS[route];
  const seq = ++state.renderSeq;
  const active = document.activeElement;
  const focusId = preserve && active && active.id ? active.id : null;
  const selStart = focusId && 'selectionStart' in active ? active.selectionStart : null;
  const scrollY = preserve ? window.scrollY : 0;
  const innerScroll = preserve ? [...state.main.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollTop]) : [];
  for (const a of state.shell.querySelectorAll('[data-route]')) {
    const on = a.dataset.route === route;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  state.shell.classList.toggle('is-pos', route === 'pos');
  if (!view || !auth.canView(state.user, route)) {
    stopView();
    state.view = null;
    clear(state.main).appendChild(h('div', { class: 'empty' }, illustration('cat'), h('h1', null, view ? 'Not part of your role' : 'Page not found'),
      h('p', null, view ? 'This area isn’t available for your role in the demo.' : 'That page doesn’t exist.'),
      h('a', { class: 'btn btn-primary', href: '#/dashboard' }, 'Back to today')));
    return;
  }
  if (!preserve) clear(state.main).appendChild(loadingState());
  const ctx = {
    user: state.user, params, query, route, brand: state.brand,
    canWrite: auth.canWrite(state.user, route), can: (r) => auth.canView(state.user, r), canWriteRoute: (r) => auth.canWrite(state.user, r),
    navigate, refresh: () => renderRoute({ preserve: true }),
    onCleanup: (fn) => state.cleanups.push(fn), onTick: (fn) => state.tickers.push(fn)
  };
  try {
    stopView();
    const node = await view.render(ctx);
    if (seq !== state.renderSeq) return;
    state.view = view;
    clear(state.main).appendChild(node);
    document.title = `${view.title} · ${state.brand.name} Billing`;
    if (preserve) {
      window.scrollTo(0, scrollY);
      for (const [k, top] of innerScroll) { const el = state.main.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollTop = top; }
      const el = focusId ? document.getElementById(focusId) : null;
      if (el) { el.focus({ preventScroll: true }); if (selStart != null && 'setSelectionRange' in el) { try { el.setSelectionRange(selStart, selStart); } catch { /* not text */ } } }
    } else {
      window.scrollTo(0, 0);
      state.main.querySelector('.page-title')?.focus({ preventScroll: true });
    }
  } catch (err) {
    if (seq !== state.renderSeq) return;
    console.error(err);
    clear(state.main).appendChild(errorState(err, () => renderRoute()));
  }
}

const IGNORE_SOURCES = new Set(['cart']);
const scheduleRefresh = debounce(() => {
  if (!state.user) return;
  const run = () => {
    const el = document.activeElement;
    const typing = el && state.main?.contains(el) && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['search', 'checkbox', 'radio', 'button'].includes(el.type)));
    if (typing) { setTimeout(scheduleRefresh, 1500); return; }
    renderRoute({ preserve: true });
  };
  whenDialogsClosed(run);
}, 250);

async function onDataChange(msg) {
  if (msg.source === 'reset' || msg.source === 'import') {
    state.brand = (await db.get('settings', 'brand')) || state.brand;
    const u = await auth.currentUser();
    if (!u) { state.user = null; renderLogin('Demo data was reset — please sign in again.'); return; }
  }
  if (IGNORE_SOURCES.has(msg.source) || msg.stores.every((s) => s === 'auditLogs')) return;
  if (msg.stores.includes('syncQueue') || msg.stores.includes('*')) updateConnection();
  if (msg.remote && state.user && (msg.stores.includes('settings') || msg.stores.includes('*'))) {
    const u = await auth.currentUser();
    if (!u) { state.user = null; renderLogin('You were signed out in another tab.'); return; }
    if (u.id !== state.user.id) { state.user = u; renderShell(); return; }
  }
  if (!state.shell) return;
  // Views that manage their own live state (the POS cart) get the message instead of a re-render.
  if (state.view?.onData) { try { state.view.onData(msg); } catch (err) { console.warn(err); } return; }
  scheduleRefresh();
}

window.addEventListener('unhandledrejection', (e) => {
  if (e.reason && e.reason.name === 'BusinessError') { e.preventDefault(); toastError(e.reason); }
});

boot();
