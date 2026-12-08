/**
 * Cups & Pups CRM — application shell: boot, demo login, role-gated navigation,
 * hash router, cross-tab refresh, notifications and the automation/timer ticks.
 */
import * as db from '../../shared/db.js';
import { h, clear, debounce, relativeTime, nowISO } from '../../shared/utils.js';
import { icon, brandMark, illustration } from '../../shared/icons.js';
import { ROLES, RULES } from '../../shared/config.js';
import { broadcastSupported } from '../../shared/events.js';
import * as auth from './services/auth.js';
import { runAutomationCycle } from './services/automation.js';
import { enforceExhaustedSessions } from './services/gaming.js';
import { runtime } from './runtime.js';
import { toast, toastError, dialogOpen, whenDialogsClosed, errorState, loadingState, withBusy } from './ui.js';

import dashboard from './views/dashboard.js';
import customersView from './views/customers.js';
import leadsView from './views/leads.js';
import instagramView from './views/instagram.js';
import whatsappView from './views/whatsapp.js';
import membershipsView from './views/memberships.js';
import scanView from './views/scan.js';
import gamingView from './views/gaming.js';
import groomingView from './views/grooming.js';
import eventsView from './views/events.js';
import handoffsView from './views/handoffs.js';
import dataView from './views/data.js';

const VIEWS = { dashboard, customers: customersView, leads: leadsView, instagram: instagramView, whatsapp: whatsappView, memberships: membershipsView, scan: scanView, gaming: gamingView, grooming: groomingView, events: eventsView, handoffs: handoffsView, data: dataView };

const NAV = [
  { group: 'Today', items: [{ route: 'dashboard', label: 'Dashboard', icon: 'home' }] },
  { group: 'People', items: [{ route: 'customers', label: 'Customers', icon: 'users' }, { route: 'leads', label: 'Leads', icon: 'funnel' }] },
  { group: 'Growth', items: [{ route: 'instagram', label: 'Instagram', icon: 'camera' }, { route: 'whatsapp', label: 'WhatsApp', icon: 'chat' }] },
  { group: 'Membership', items: [{ route: 'memberships', label: 'Passes', icon: 'card' }, { route: 'scan', label: 'Scan a pass', icon: 'scan' }] },
  { group: 'Studio & salon', items: [{ route: 'gaming', label: 'Gaming studio', icon: 'gamepad' }, { route: 'grooming', label: 'Grooming', icon: 'scissors' }] },
  { group: 'Venue', items: [{ route: 'events', label: 'Events', icon: 'ticket' }, { route: 'handoffs', label: 'Billing handoffs', icon: 'receipt' }] },
  { group: 'Admin', items: [{ route: 'data', label: 'Data & settings', icon: 'database' }] }
];

const app = document.getElementById('app');
const state = { user: null, brand: null, shell: null, main: null, current: null, cleanups: [], tickers: [], renderSeq: 0 };

/* ---------- routing ---------- */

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
  clear(app).appendChild(loadingState('Opening the café…'));
  try {
    await db.init();
  } catch (err) {
    clear(app).appendChild(h('main', { class: 'boot-error' }, errorState(new Error(`${err.message} The CRM stores everything in this browser’s IndexedDB, so it needs a normal (non-private) window on a static HTTP/HTTPS host.`), () => location.reload())));
    return;
  }
  state.brand = (await db.get('settings', 'brand')) || { name: 'Cups & Pups', poweredBy: 'Powered by Z3Connect' };
  state.user = await auth.currentUser();
  if (state.user) renderShell(); else renderLogin();
  db.subscribe(onDataChange);
  window.addEventListener('hashchange', () => { if (state.user) renderRoute(); });
  startTicks();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => { /* offline cache optional */ });
  }
}

/* ---------- login ---------- */

async function renderLogin(message = '') {
  stopView();
  document.title = `Sign in · ${state.brand.name} CRM`;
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
        if (!location.hash || location.hash === '#/' ) location.hash = '#/dashboard';
        renderShell();
        toast(`Welcome back, ${state.user.name.split(' ')[0]}.`);
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        password.setAttribute('aria-invalid', 'true');
      }
    });
  }

  const roleHints = { owner: 'Sees every department', manager: 'Runs the floor; data is view-only', crm: 'Customers, leads, campaigns, passes', grooming: 'Salon calendar & pets', gaming: 'Studio floor & passes' };
  const page = h('main', { class: 'login', id: 'main' },
    h('section', { class: 'login-art', 'aria-hidden': 'true' },
      h('div', { class: 'login-art-inner' },
        brandMark({ size: 96 }),
        h('p', { class: 'login-art-name' }, state.brand.name),
        h('p', { class: 'login-art-tag' }, 'Coffee, cuddles & co-op — the staff side.'),
        h('div', { class: 'login-scene' }, illustration('cup', { size: 120 }), illustration('pup', { size: 132 }), illustration('controller', { size: 120 })))),
    h('section', { class: 'login-panel' },
      h('div', { class: 'login-card' },
        h('p', { class: 'eyebrow' }, `${state.brand.name} · CRM`),
        h('h1', null, 'Good to see you.'),
        h('p', { class: 'lede' }, 'Sign in to run today’s café, salon, studio and events.'),
        h('form', { class: 'login-form', onsubmit: (e) => doLogin(e) }, err,
          h('div', { class: 'field' }, h('label', { for: 'login-email' }, 'Email'), email),
          h('div', { class: 'field' }, h('label', { for: 'login-password' }, 'Password'), password),
          submit),
        h('div', { class: 'demo-accounts' },
          h('h2', { class: 'h-small' }, 'Demo accounts'),
          h('p', { class: 'hint' }, 'One tap signs in. Password for all: ', h('code', null, 'demo123')),
          h('ul', { class: 'demo-list' }, users.filter((u, i, arr) => arr.findIndex((x) => x.role === u.role) === i).map((u) => h('li', null,
            h('button', { class: 'demo-account', type: 'button', onclick: (e) => { email.value = u.email; password.value = u.demoPassword; doLogin(e, u.email, u.demoPassword); } },
              h('span', { class: `avatar avatar-${u.color}`, 'aria-hidden': 'true' }, u.name.split(' ').map((p) => p[0]).join('')),
              h('span', { class: 'demo-account-text' }, h('strong', null, ROLES[u.role].label), h('span', null, `${u.name} · ${roleHints[u.role]}`)),
              icon('chevronRight', { size: 18 })))))),
        h('p', { class: 'note' }, icon('info', { size: 16 }), 'Demo sign-in only — roles are a client-side demonstration, not secure authentication.'))));
  clear(app).appendChild(page);
}

/* ---------- shell ---------- */

function renderShell() {
  const u = state.user;
  const nav = h('nav', { class: 'side-nav', 'aria-label': 'Main' },
    NAV.map((g) => {
      const items = g.items.filter((i) => auth.canView(u, i.route));
      if (!items.length) return null;
      return h('div', { class: 'nav-group' },
        h('p', { class: 'nav-group-label' }, g.group),
        h('ul', null, items.map((i) => h('li', null,
          h('a', { class: 'nav-link', href: `#/${i.route}`, dataset: { route: i.route } }, icon(i.icon, { size: 20 }), h('span', null, i.label),
            auth.canWrite(u, i.route) ? null : h('span', { class: 'nav-ro', title: 'View only' }, 'view'))))));
    }));
  const bell = h('button', { class: 'btn btn-ghost btn-icon bell', type: 'button', 'aria-label': 'Notifications', 'aria-expanded': 'false', 'aria-controls': 'notif-panel', onclick: toggleNotifications }, icon('bell'), h('span', { class: 'bell-count', hidden: true }));
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar' },
    h('a', { class: 'brand', href: '#/dashboard' }, brandMark({ size: 42 }), h('span', { class: 'brand-text' }, h('strong', null, state.brand.name), h('span', null, state.brand.poweredBy || 'Powered by Z3Connect'))),
    nav,
    h('div', { class: 'side-foot' },
      h('div', { class: 'user-chip' },
        h('span', { class: `avatar avatar-${u.color || 'peach'}`, 'aria-hidden': 'true' }, u.name.split(' ').map((p) => p[0]).join('')),
        h('span', { class: 'user-chip-text' }, h('strong', null, u.name), h('span', null, ROLES[u.role].label))),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: doLogout }, icon('logout', { size: 18 }), 'Sign out'),
      h('p', { class: 'side-note' }, broadcastSupported() ? 'Live across tabs in this browser' : 'Refreshes when you return to the tab')));
  const topbar = h('div', { class: 'topbar' },
    h('button', { class: 'btn btn-ghost btn-icon menu-btn', type: 'button', 'aria-label': 'Open menu', 'aria-controls': 'sidebar', 'aria-expanded': 'false', onclick: (e) => toggleMenu(e.currentTarget) }, icon('menu')),
    h('a', { class: 'topbar-brand', href: '#/dashboard' }, brandMark({ size: 30, animated: false }), h('span', null, state.brand.name)),
    h('div', { class: 'topbar-spacer' }),
    h('span', { class: 'demo-pill' }, icon('sparkle', { size: 14 }), 'Demo data'),
    bell);
  const notifPanel = h('div', { class: 'notif-panel', id: 'notif-panel', hidden: true, role: 'region', 'aria-label': 'Recent notifications' });
  state.main = h('main', { id: 'main', class: 'main', tabindex: '-1' });
  state.shell = h('div', { class: 'shell' }, sidebar, h('div', { class: 'shell-main' }, topbar, notifPanel, state.main), h('div', { class: 'scrim', hidden: true, onclick: () => toggleMenu(null, false) }));
  clear(app).appendChild(state.shell);
  sidebar.addEventListener('click', (e) => { if (e.target.closest('.nav-link')) toggleMenu(null, false); });
  renderRoute();
  updateBell();
}

/* Escape closes the mobile drawer or the notifications panel (dialogs handle their own Escape). */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !state.shell || document.querySelector('dialog[open]')) return;
  const panel = state.shell.querySelector('#notif-panel');
  if (panel && !panel.hidden) {
    panel.hidden = true;
    const bell = state.shell.querySelector('.bell');
    bell?.setAttribute('aria-expanded', 'false');
    bell?.focus();
  } else if (state.shell.classList.contains('menu-open')) {
    toggleMenu(null, false);
    state.shell.querySelector('.menu-btn')?.focus();
  }
});

function toggleMenu(btn, force) {
  const open = force ?? !state.shell.classList.contains('menu-open');
  state.shell.classList.toggle('menu-open', open);
  state.shell.querySelector('.scrim').hidden = !open;
  const b = state.shell.querySelector('.menu-btn');
  b.setAttribute('aria-expanded', String(open));
  if (open) state.shell.querySelector('.nav-link')?.focus();
}

async function doLogout() {
  await auth.logout();
  state.user = null;
  location.hash = '#/dashboard';
  renderLogin();
}

/* ---------- notifications ---------- */

const NOTIFY_TYPES = new Set(['lead_created', 'instagram_import', 'billing_handoff', 'payment', 'gaming_ended', 'grooming_completed', 'membership_created', 'membership_renewed', 'lead_converted', 'gaming_topup', 'grooming_booked', 'customer_created']);

async function notifications() {
  const [acts, seen] = await Promise.all([db.getAll('activities'), db.get('settings', `notif:${state.user.id}`)]);
  const list = acts.filter((a) => NOTIFY_TYPES.has(a.type)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
  const lastSeen = seen?.lastSeenAt || '';
  return { list, unread: list.filter((a) => a.createdAt > lastSeen && a.actorId !== state.user.id).length, lastSeen };
}

async function updateBell() {
  if (!state.shell) return;
  const { unread } = await notifications();
  const c = state.shell.querySelector('.bell-count');
  const bell = state.shell.querySelector('.bell');
  c.hidden = unread === 0;
  c.textContent = unread > 9 ? '9+' : String(unread);
  bell.setAttribute('aria-label', unread ? `Notifications, ${unread} new` : 'Notifications');
}

async function toggleNotifications(e) {
  const panel = state.shell.querySelector('#notif-panel');
  const btn = e.currentTarget;
  if (!panel.hidden) { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
  const { list, lastSeen } = await notifications();
  clear(panel).append(
    h('div', { class: 'notif-head' }, h('h2', { class: 'h-small' }, 'What’s new'), h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); } }, 'Close')),
    list.length ? h('ul', { class: 'notif-list' }, list.map((a) => h('li', { class: a.createdAt > lastSeen ? 'is-new' : '' },
      h('span', { class: 'notif-dot', 'aria-hidden': 'true' }), h('span', null, a.summary), h('time', { datetime: a.createdAt }, relativeTime(a.createdAt)))))
      : h('p', { class: 'hint' }, 'Nothing new yet.'));
  panel.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  panel.querySelector('button')?.focus();
  await db.put('settings', { id: `notif:${state.user.id}`, lastSeenAt: nowISO(), createdAt: nowISO(), updatedAt: nowISO() });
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
  // Remember focus/scroll so live refreshes don't disrupt staff mid-task.
  const active = document.activeElement;
  const focusId = preserve && active && active.id ? active.id : null;
  const selStart = focusId && 'selectionStart' in active ? active.selectionStart : null;
  const scrollY = preserve ? window.scrollY : 0;

  for (const a of state.shell.querySelectorAll('.nav-link')) {
    const on = a.dataset.route === route;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (!view || !auth.canView(state.user, route)) {
    stopView();
    clear(state.main).appendChild(h('div', { class: 'empty' }, illustration('cat'), h('h1', null, view ? 'Not part of your role' : 'Page not found'),
      h('p', null, view ? 'This area isn’t available for your role in the demo. Ask the owner to switch accounts.' : 'That page doesn’t exist.'),
      h('a', { class: 'btn btn-primary', href: '#/dashboard' }, 'Back to dashboard')));
    return;
  }
  if (!preserve) clear(state.main).appendChild(loadingState());
  const ctx = {
    user: state.user, params, query, route, brand: state.brand,
    canWrite: auth.canWrite(state.user, route),
    can: (r) => auth.canView(state.user, r), canWriteRoute: (r) => auth.canWrite(state.user, r),
    navigate, refresh: () => renderRoute({ preserve: true }),
    onCleanup: (fn) => state.cleanups.push(fn),
    onTick: (fn) => state.tickers.push(fn)
  };
  try {
    stopView();
    const node = await view.render(ctx);
    if (seq !== state.renderSeq) return; // a newer render started
    clear(state.main).appendChild(node);
    document.title = `${view.title} · ${state.brand.name} CRM`;
    if (preserve) {
      window.scrollTo(0, scrollY);
      if (focusId) {
        const el = document.getElementById(focusId);
        if (el) { el.focus({ preventScroll: true }); if (selStart != null && 'setSelectionRange' in el) { try { el.setSelectionRange(selStart, selStart); } catch (_) { /* not text */ } } }
      }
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

const IGNORE_FOR_REFRESH = new Set(['auditLogs']);
const scheduleRefresh = debounce(() => {
  if (!state.user) return;
  const run = () => {
    const el = document.activeElement;
    const typing = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['search', 'checkbox', 'radio', 'button'].includes(el.type)) || el.tagName === 'SELECT') && state.main.contains(el);
    if (typing) { setTimeout(scheduleRefresh, 1500); return; }
    renderRoute({ preserve: true });
    updateBell();
  };
  whenDialogsClosed(run);
}, 250);

async function onDataChange(msg) {
  if (msg.source === 'reset' || msg.source === 'import') {
    state.brand = (await db.get('settings', 'brand')) || state.brand;
    const u = await auth.currentUser();
    if (!u) { state.user = null; renderLogin('Demo data was reset — please sign in again.'); return; }
  }
  if (msg.stores.every((s) => IGNORE_FOR_REFRESH.has(s))) return;
  if (msg.remote && msg.source !== 'focus' && state.user) {
    // Another tab may have signed out.
    const u = await auth.currentUser();
    if (!u) { state.user = null; renderLogin('You were signed out in another tab.'); return; }
    if (u.id !== state.user.id) { state.user = u; renderShell(); return; }
  }
  if (msg.stores.includes('*') || msg.stores.length) scheduleRefresh();
}

/* ---------- ticks ---------- */

function startTicks() {
  setInterval(() => {
    for (const fn of state.tickers) { try { fn(Date.now()); } catch (err) { console.warn(err); } }
  }, 1000);
  const automation = async () => {
    if (!state.user) return;
    try {
      await enforceExhaustedSessions(state.user).then((ended) => {
        for (const s of ended) toast(`A gaming session hit zero balance and was stopped (flagged for review).`, { type: 'info' });
      });
      const r = await runAutomationCycle(new Date());
      runtime.lastAutomation = { at: new Date(), ...r };
    } catch (err) {
      console.warn('[automation]', err);
    }
  };
  automation();
  setInterval(automation, RULES.automationTickMs);
}

window.addEventListener('unhandledrejection', (e) => {
  if (e.reason && e.reason.name === 'BusinessError') { e.preventDefault(); toastError(e.reason); }
});

boot();
