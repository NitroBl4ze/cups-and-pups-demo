/**
 * Cups & Pups Kitchen display. Tickets (KOTs) arrive from the POS and from guests'
 * table-QR orders through the shared IndexedDB + BroadcastChannel (same browser profile).
 * Flow: New → Accepted → Preparing → Ready → Served, or Cancelled with a reason.
 */
import * as db from '../../shared/db.js';
import { h, clear, formatTime, formatClock, formatDateTime, debounce, startOfDay } from '../../shared/utils.js';
import { icon, brandMark, illustration } from '../../shared/icons.js';
import { ROLES, KITCHEN_ROLES, RULES, label } from '../../shared/config.js';
import { createAuth } from '../../shared/auth.js';
import { setTicketStatus, KITCHEN_FLOW } from '../../shared/orders.js';
import { printNode } from '../../shared/print.js';
import { toast, toastError, promptDialog, withBusy, loadingState, errorState, segmented, statusTag, whenDialogsClosed, emptyState } from '../../shared/ui.js';

const auth = createAuth({ module: 'Kitchen display', sessionId: 'session:kitchen', allowedRoles: KITCHEN_ROLES, roleOrder: ['kitchen', 'owner', 'manager', 'cashier'] });
const app = document.getElementById('app');
const PREFS_ID = 'kitchen:prefs';
const NEXT = { new: { to: 'accepted', label: 'Accept', icon: 'check' }, accepted: { to: 'preparing', label: 'Start cooking', icon: 'flame' }, preparing: { to: 'ready', label: 'Ready', icon: 'check' }, ready: { to: 'served', label: 'Served', icon: 'utensils' } };
const COLUMNS = [{ key: 'new', title: 'New', statuses: ['new'] }, { key: 'cooking', title: 'Cooking', statuses: ['accepted', 'preparing'] }, { key: 'ready', title: 'Ready to serve', statuses: ['ready'] }];
const state = { user: null, brand: null, view: 'board', q: '', seen: null, sound: false, audio: null, timers: [], board: null };

/* ---------- boot & login ---------- */

async function boot() {
  clear(app).appendChild(loadingState('Lighting the stoves…'));
  try { await db.init(); } catch (err) { clear(app).appendChild(h('main', { class: 'boot-error' }, errorState(new Error(`${err.message} The kitchen display needs IndexedDB (a normal, non-private window on a static host).`), () => location.reload()))); return; }
  state.brand = (await db.get('settings', 'brand')) || { name: 'Cups & Pups' };
  state.sound = Boolean((await db.get('settings', PREFS_ID))?.sound);
  state.user = await auth.currentUser();
  if (state.user) renderShell(); else renderLogin();
  db.subscribe(onData);
  setInterval(tick, 1000);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
}

async function renderLogin(message = '') {
  document.title = `Sign in · ${state.brand.name} Kitchen`;
  const users = await auth.listDemoUsers();
  const err = h('p', { class: 'form-banner', role: 'alert', hidden: !message }, message);
  const email = h('input', { type: 'email', id: 'k-email', autocomplete: 'username', required: true });
  const password = h('input', { type: 'password', id: 'k-pass', autocomplete: 'current-password', required: true });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Open the pass', icon('arrowRight', { size: 18 }));
  const go = async (e, m, p) => {
    e?.preventDefault();
    err.hidden = true;
    await withBusy(submit, async () => {
      try { state.user = await auth.login(m ?? email.value, p ?? password.value); renderShell(); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  };
  clear(app).appendChild(h('main', { class: 'login', id: 'main' },
    h('section', { class: 'login-art', 'aria-hidden': 'true' }, h('div', { class: 'login-art-inner' }, brandMark({ size: 96 }), h('p', { class: 'login-art-name' }, state.brand.name), h('p', { class: 'login-art-tag' }, 'Kitchen display — tickets in, plates out.'), h('div', { class: 'login-scene' }, illustration('cup', { size: 120 })))),
    h('section', { class: 'login-panel' }, h('div', { class: 'login-card' },
      h('p', { class: 'eyebrow' }, `${state.brand.name} · Kitchen`), h('h1', null, 'Fire up the pass.'),
      h('form', { class: 'login-form', onsubmit: (e) => go(e) }, err,
        h('div', { class: 'field' }, h('label', { for: 'k-email' }, 'Email'), email),
        h('div', { class: 'field' }, h('label', { for: 'k-pass' }, 'Password'), password), submit),
      h('div', { class: 'demo-accounts' }, h('h2', { class: 'h-small' }, 'Demo accounts'), h('p', { class: 'hint' }, 'Password for all: ', h('code', null, 'demo123')),
        h('ul', { class: 'demo-list' }, users.filter((u, i, a) => a.findIndex((x) => x.role === u.role) === i).map((u) => h('li', null, h('button', { class: 'demo-account', type: 'button', onclick: (e) => go(e, u.email, u.demoPassword) },
          h('span', { class: `avatar avatar-${u.color || 'sage'}`, 'aria-hidden': 'true' }, u.name.split(' ').map((p) => p[0]).join('')),
          h('span', { class: 'demo-account-text' }, h('strong', null, ROLES[u.role].label), h('span', null, u.name)), icon('chevronRight', { size: 18 })))))),
      h('p', { class: 'note' }, icon('info', { size: 16 }), 'Demo sign-in only — not secure authentication. The kitchen has its own session.')))));
}

/* ---------- shell ---------- */

function renderShell() {
  document.title = `Kitchen · ${state.brand.name}`;
  const soundBtn = h('button', { class: 'btn btn-sm', type: 'button', id: 'k-sound', 'aria-pressed': String(state.sound), onclick: toggleSound }, icon('volume', { size: 16 }), state.sound ? 'Sound on' : 'Sound off');
  const search = h('input', { type: 'search', id: 'k-q', placeholder: 'Table, KOT or item', autocomplete: 'off', 'aria-label': 'Search tickets', value: state.q });
  search.addEventListener('input', debounce(() => { state.q = search.value; render(); }, 120));
  state.board = h('main', { id: 'main', class: 'k-main', tabindex: '-1' });
  clear(app).appendChild(h('div', { class: 'k-shell' },
    h('header', { class: 'k-top' },
      h('span', { class: 'k-brand' }, brandMark({ size: 32, animated: false }), h('span', null, h('strong', null, state.brand.name), ' Kitchen')),
      segmented({ name: 'k-view', label: 'View', value: state.view, options: [{ value: 'board', label: 'Live board' }, { value: 'history', label: 'History' }], onChange: (v) => { state.view = v; render(); } }),
      h('div', { class: 'searchbox' }, icon('search', { size: 18 }), search),
      h('span', { class: 'k-spacer' }),
      h('span', { class: 'k-clock', id: 'k-clock', 'aria-hidden': 'true' }, formatTime(new Date())),
      soundBtn,
      h('span', { class: 'k-user' }, `${state.user.name.split(' ')[0]} · ${ROLES[state.user.role].label}`),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => { await auth.logout(); state.user = null; renderLogin(); } }, icon('logout', { size: 16 }), 'Sign out')),
    state.board));
  render();
}

async function toggleSound() {
  state.sound = !state.sound;
  if (state.sound) { ensureAudio(); beep(); }
  const b = document.getElementById('k-sound');
  if (b) { b.setAttribute('aria-pressed', String(state.sound)); b.lastChild.textContent = state.sound ? 'Sound on' : 'Sound off'; }
  await db.put('settings', { id: PREFS_ID, sound: state.sound, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}
function ensureAudio() {
  if (!state.audio && (window.AudioContext || window.webkitAudioContext)) state.audio = new (window.AudioContext || window.webkitAudioContext)();
  state.audio?.resume?.();
}
/** Short two-tone chime. Browsers only allow audio after a user gesture, so it starts muted. */
function beep() {
  const ctx = state.audio;
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  for (const [f, d] of [[880, 0], [1320, 0.16]]) {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = f; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.22);
    o.connect(g).connect(ctx.destination); o.start(t + d); o.stop(t + d + 0.25);
  }
}

/* ---------- board ---------- */

const ageMin = (k) => (Date.now() - new Date(k.createdAt).getTime()) / 60000;
const lateClass = (k) => (['served', 'cancelled', 'ready'].includes(k.status) ? '' : ageMin(k) >= RULES.kitchenLateMinutes ? 'is-late' : ageMin(k) >= RULES.kitchenWarnMinutes ? 'is-warn' : '');

function kotNode(k) {
  return h('article', { class: 'kot-print' },
    h('div', { class: 'kp-head' }, h('strong', null, k.kotNumber), h('span', null, k.tableName || label(k.channel))),
    h('div', null, `${k.orderNumber} · ${formatDateTime(k.createdAt)}`),
    k.guestName ? h('div', null, `Guest: ${k.guestName}`) : null,
    h('ul', null, k.items.map((i) => h('li', null, h('strong', null, `${i.qty} × ${i.name}`), (i.modifiers || []).length ? h('div', null, `+ ${i.modifiers.map((m) => m.name).join(', ')}`) : null, i.note ? h('div', null, `NOTE: ${i.note}`) : null))),
    h('div', { class: 'kp-foot' }, 'Kitchen order ticket · demo'));
}

function ticketCard(k, ctx) {
  const action = NEXT[k.status];
  const clock = h('span', { class: 'kt-clock' }, formatClock((Date.now() - new Date(k.createdAt).getTime()) / 1000));
  if (!['served', 'cancelled'].includes(k.status)) state.timers.push([clock, k]);
  const addOn = ctx.addOn.has(k.id);
  const move = async (btn, to, reason = '') => {
    await withBusy(btn, async () => {
      try {
        const r = await setTicketStatus({ ticketId: k.id, status: to, actor: state.user, reason });
        if (r.unchanged) toast(`${k.kotNumber} was already ${label(to).toLowerCase()} (updated on another screen).`, { type: 'info' });
        else toast(`${k.kotNumber} → ${label(to)}`);
      } catch (err) { toastError(err); }
    });
  };
  return h('li', { class: `kt st-${k.status} ${lateClass(k)}`, dataset: { id: k.id } },
    h('header', { class: 'kt-head' },
      h('div', null, h('strong', { class: 'kt-table' }, k.tableName || (k.channel === 'takeaway' ? 'Takeaway' : 'Counter')), h('span', { class: 'kt-num' }, `${k.kotNumber} · ${k.orderNumber}`)),
      h('div', { class: 'kt-time' }, clock, h('span', null, formatTime(k.createdAt)))),
    h('div', { class: 'kt-tags' },
      k.source === 'website' || k.channel === 'qr' ? h('span', { class: 'tag tag-peach' }, icon('qr', { size: 12 }), 'Guest QR') : null,
      addOn ? h('span', { class: 'tag tag-butter' }, 'Add-on to earlier ticket') : null,
      k.guestName ? h('span', { class: 'tag' }, k.guestName) : null,
      ['served', 'cancelled'].includes(k.status) || state.view === 'history' ? statusTag(k.status) : (k.status === 'preparing' ? h('span', { class: 'tag tag-lavender' }, 'Preparing') : k.status === 'accepted' ? h('span', { class: 'tag tag-lavender' }, 'Accepted') : null)),
    h('ul', { class: 'kt-items' }, k.items.map((i) => h('li', null,
      h('span', { class: 'kt-qty' }, String(i.qty)),
      h('span', null, h('strong', null, i.name), (i.modifiers || []).length ? h('span', { class: 'kt-mod' }, i.modifiers.map((m) => m.name).join(' · ')) : null, i.note ? h('span', { class: 'kt-note' }, icon('alert', { size: 12 }), i.note) : null)))),
    k.status === 'cancelled' ? h('p', { class: 'kt-cancel' }, `Cancelled: ${k.cancelReason || '—'}`) : null,
    h('footer', { class: 'kt-actions' },
      action ? h('button', { class: `btn ${k.status === 'preparing' ? 'btn-sage' : k.status === 'ready' ? 'btn-primary' : 'btn-primary'} kt-go`, type: 'button', onclick: (e) => move(e.currentTarget, action.to) }, icon(action.icon, { size: 18 }), action.label) : null,
      (KITCHEN_FLOW[k.status] || []).includes('cancelled') ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Cancel ${k.kotNumber}`, onclick: async (e) => { const btn = e.currentTarget; const reason = await promptDialog({ title: `Cancel ${k.kotNumber}?`, label: 'Reason (the cashier sees this)', placeholder: 'e.g. Out of avocado, guest changed mind', confirmLabel: 'Cancel ticket' }); if (reason) move(btn, 'cancelled', reason); } }, icon('x', { size: 16 }), 'Cancel') : null,
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-label': `Print ${k.kotNumber}`, onclick: () => printNode(kotNode(k), { page: '80mm' }) }, icon('printer', { size: 16 }))));
}

async function render() {
  if (!state.user || !state.board) return;
  const [tickets] = await Promise.all([db.getAll('kitchenTickets')]);
  // Add-on detection: a ticket is an add-on when its order already had an earlier ticket.
  const firstByOrder = new Map();
  for (const k of tickets.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))) if (!firstByOrder.has(k.orderId)) firstByOrder.set(k.orderId, k.id);
  const addOn = new Set(tickets.filter((k) => firstByOrder.get(k.orderId) !== k.id).map((k) => k.id));
  const q = state.q.trim().toLowerCase();
  const match = (k) => !q || `${k.tableName || ''} ${k.kotNumber} ${k.orderNumber} ${k.guestName || ''} ${k.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(q);

  // New-ticket alert (after first load only).
  const live = tickets.filter((k) => k.status === 'new');
  if (state.seen) {
    const fresh = live.filter((k) => !state.seen.has(k.id));
    if (fresh.length) {
      if (state.sound) beep();
      toast(`${fresh.length} new ticket${fresh.length === 1 ? '' : 's'}: ${fresh.map((k) => `${k.kotNumber} (${k.tableName || label(k.channel)})`).join(', ')}`, { type: 'info' });
    }
  }
  state.seen = new Set(tickets.map((k) => k.id));
  state.timers = [];
  const ctx = { addOn };
  const scroll = window.scrollY;

  if (state.view === 'history') {
    const done = tickets.filter((k) => ['served', 'cancelled'].includes(k.status) && match(k)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 120);
    const today = tickets.filter((k) => k.status === 'served' && new Date(k.updatedAt) >= startOfDay()).length;
    clear(state.board).append(h('div', { class: 'k-history' },
      h('h1', { class: 'page-title', tabindex: '-1' }, 'Ticket history'),
      h('p', { class: 'lede' }, `${today} served today. Showing the latest ${done.length}.`),
      done.length ? h('ul', { class: 'k-grid' }, done.map((k) => ticketCard(k, ctx))) : emptyState({ title: 'No finished tickets yet', art: 'cup' })));
  } else {
    const cols = COLUMNS.map((c) => {
      const list = tickets.filter((k) => c.statuses.includes(k.status) && match(k)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return h('section', { class: `k-col k-col-${c.key}`, 'aria-labelledby': `col-${c.key}` },
        h('h2', { id: `col-${c.key}`, class: 'k-col-title' }, c.title, h('span', { class: 'count-pill' }, String(list.length))),
        list.length ? h('ul', { class: 'k-list' }, list.map((k) => ticketCard(k, ctx))) : h('p', { class: 'k-empty' }, c.key === 'new' ? 'No new tickets. Orders from the till and table QR codes land here.' : c.key === 'cooking' ? 'Nothing on the stove.' : 'Nothing waiting at the pass.'));
    });
    clear(state.board).append(h('h1', { class: 'visually-hidden page-title', tabindex: '-1' }, 'Live kitchen board'), h('div', { class: 'k-board' }, cols),
      h('p', { class: 'k-foot' }, `Amber after ${RULES.kitchenWarnMinutes} min, red after ${RULES.kitchenLateMinutes} min. Live across tabs in this browser; tickets from other devices can’t arrive without a backend.`));
  }
  window.scrollTo(0, scroll);
}

function tick() {
  const c = document.getElementById('k-clock');
  if (c) c.textContent = formatTime(new Date());
  for (const [node, k] of state.timers) {
    node.textContent = formatClock((Date.now() - new Date(k.createdAt).getTime()) / 1000);
    const card = node.closest('.kt');
    if (card) { const cls = lateClass(k); card.classList.toggle('is-warn', cls === 'is-warn'); card.classList.toggle('is-late', cls === 'is-late'); }
  }
}

const refresh = debounce(() => whenDialogsClosed(render), 150);
async function onData(msg) {
  if (msg.source === 'reset' || msg.source === 'import' || (msg.remote && msg.stores.includes('settings'))) {
    const u = await auth.currentUser();
    if (!u && state.user) { state.user = null; renderLogin(msg.source === 'reset' ? 'Demo data was reset — please sign in again.' : 'You were signed out in another tab.'); return; }
  }
  if (msg.stores.includes('*') || msg.stores.includes('kitchenTickets')) refresh();
}

document.addEventListener('pointerdown', () => { if (state.sound) ensureAudio(); }, { once: false, passive: true });
window.addEventListener('unhandledrejection', (e) => { if (e.reason?.name === 'BusinessError') { e.preventDefault(); toastError(e.reason); } });
boot();
