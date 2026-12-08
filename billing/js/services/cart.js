/**
 * The POS cart. It is persisted in IndexedDB (settings `posCart:<userId>`) on every change,
 * so a refresh, crash or closed tab never loses an in-progress sale. A cart becomes a real
 * order only when it is held, sent to the kitchen or charged. `key` is the idempotency key
 * for that order, so a double-tapped "Charge" can never create two orders.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO } from '../../../shared/utils.js';

const id = (user) => `posCart:${user.id}`;

export function newCart(overrides = {}) {
  return { key: uid('cart'), orderId: null, orderNumber: null, baseUpdatedAt: null, source: 'billing', lines: [], channel: 'takeaway', tableId: null,
    customerId: null, membershipId: null, discount: null, note: '', guestName: '', held: false, heldLabel: '', ...overrides };
}

export function cartFromOrder(order) {
  return newCart({
    key: order.idempotencyKey?.startsWith('pos:') ? order.idempotencyKey.slice(4) : uid('cart'),
    orderId: order.id, orderNumber: order.orderNumber, baseUpdatedAt: order.updatedAt, source: order.source,
    lines: order.lines.map((l) => ({ ...l, modifiers: [...(l.modifiers || [])], meta: { ...(l.meta || {}) } })),
    channel: order.channel === 'crm' ? 'takeaway' : order.channel, tableId: order.tableId, customerId: order.customerId, membershipId: order.membershipId || null,
    discount: order.discount || null, note: order.note || '', guestName: order.guestName || '', held: false, heldLabel: order.heldLabel || ''
  });
}

export async function loadCart(user) {
  const rec = await db.get('settings', id(user));
  return rec?.cart ? { ...newCart(), ...rec.cart } : newCart();
}

let pending = null;
let timer = null;
/** Debounced persistence (also flushed on page hide). Broadcast as source 'cart' so views ignore it. */
export function persistCart(user, cart) {
  pending = { user, cart: JSON.parse(JSON.stringify(cart)) };
  clearTimeout(timer);
  timer = setTimeout(flushCart, 250);
}

export async function flushCart() {
  clearTimeout(timer);
  if (!pending) return;
  const { user, cart } = pending;
  pending = null;
  const t = nowISO();
  await db.transaction(['settings'], 'readwrite', (tx) => tx.put('settings', { id: id(user), userId: user.id, cart, createdAt: t, updatedAt: t }), { source: 'cart' });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { flushCart(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushCart(); });
}
