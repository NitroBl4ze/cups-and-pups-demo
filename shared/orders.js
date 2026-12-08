/**
 * Cups & Pups — shared order core (owned by Billing, used by POS, kitchen display,
 * the website's table-QR page and the CRM's handoff screen).
 *
 *  - Money is integer paise. Tax and round-off use explicit Math.round (half-up for
 *    positive amounts). Totals are recomputed from lines whenever an order is saved.
 *  - Every write is one IndexedDB transaction; idempotency keys + status checks make
 *    double clicks, two tabs and retries safe (an order is never billed twice).
 *  - Kitchen tickets are created only for quantities not already sent (`line.sentQty`).
 *  - Checkout writes order + invoice + payments + stock movements + entitlements
 *    (gaming hours, passes, stamps) atomically, and queues sync entries locally.
 *    There is no server: queued entries stay `pending` until a *labelled* simulation.
 */
import * as db from './db.js';
import { uid, nowISO, cleanText, addMonths } from './utils.js';
import { RULES, ENUMS, REFUND_ROLES } from './config.js';
import { BusinessError, logActivity, audit, nextNumber, effectiveMembershipStatus, gamingBalance, defaultExpiry } from './transactions.js';

export const ORDER_STORES = ['orders', 'kitchenTickets', 'tables', 'menuItems', 'settings', 'syncQueue', 'activities', 'auditLogs'];
export const CHECKOUT_STORES = [...new Set([...ORDER_STORES, 'invoices', 'payments', 'inventoryItems', 'stockMovements', 'memberships', 'customers', 'gamingPackages'])];

export const DEFAULT_BILLING = Object.freeze({
  taxBps: RULES.defaultTaxBps, taxLabel: 'GST', roundOff: true, recipeDeduction: true, kitchenSound: false,
  receiptHeader: '', receiptFooter: 'Thank you!', gstin: '', modifiers: []
});
const OPEN = new Set(['open', 'sent_to_kitchen', 'served', 'billed']);
export const isOpenOrder = (o) => Boolean(o) && OPEN.has(o.status);
const MAX_QTY = 99;

/* ---------- settings ---------- */

export async function getBillingSettings(tx = null) {
  const s = tx ? await tx.get('settings', 'billing') : await db.get('settings', 'billing');
  return { ...DEFAULT_BILLING, ...(s || {}) };
}

/* ---------- money ---------- */

export function modifiersPaise(mods = []) {
  return mods.reduce((s, m) => s + Math.max(0, Math.round(m.pricePaise || 0)), 0);
}

/** Normalises a cart/order line; unitPaise = base price + modifiers. */
export function normalizeLine(raw) {
  const qty = Math.floor(Number(raw.qty));
  if (!Number.isFinite(qty) || qty < 1 || qty > MAX_QTY) throw new BusinessError(`Quantity for “${raw.name}” must be between 1 and ${MAX_QTY}.`, 'validation');
  const basePaise = Math.round(Number(raw.basePaise ?? raw.unitPaise));
  if (!Number.isFinite(basePaise) || basePaise < 0) throw new BusinessError(`Price for “${raw.name}” is invalid.`, 'validation');
  const modifiers = (raw.modifiers || []).map((m) => ({ id: m.id || null, name: cleanText(m.name, 60), pricePaise: Math.max(0, Math.round(m.pricePaise || 0)) }));
  const unitPaise = basePaise + modifiersPaise(modifiers);
  return {
    lineId: raw.lineId || uid('ln'), itemType: raw.itemType || 'menuItem', refId: raw.refId || null, name: cleanText(raw.name, 120),
    category: raw.category || null, qty, basePaise, modifiers, unitPaise, totalPaise: unitPaise * qty,
    note: cleanText(raw.note, 200), kitchen: raw.itemType === 'menuItem' || !raw.itemType ? raw.kitchen !== false : false,
    sentQty: Math.max(0, Math.min(qty, Math.floor(raw.sentQty || 0))), meta: raw.meta ? { ...raw.meta } : {}
  };
}

/**
 * Bill maths. discount: { type: 'percent' | 'amount', value, reason } — percent is 0–100
 * (up to 2 decimals), amount is paise. Tax applies after discount. Round-off goes to the
 * nearest rupee (₹0.50 rounds up) when enabled.
 */
export function computeBill(lines, { discount = null, taxBps = RULES.defaultTaxBps, roundOff = true } = {}) {
  const subtotalPaise = lines.reduce((s, l) => s + l.unitPaise * l.qty, 0);
  let discountPaise = 0;
  if (discount && Number(discount.value) > 0) {
    if (discount.type === 'percent') discountPaise = Math.round(subtotalPaise * Math.min(100, Number(discount.value)) / 100);
    else discountPaise = Math.round(Number(discount.value));
  }
  discountPaise = Math.max(0, Math.min(discountPaise, subtotalPaise));
  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = Math.round(taxablePaise * taxBps / 10000);
  const raw = taxablePaise + taxPaise;
  const roundOffPaise = roundOff ? Math.round(raw / 100) * 100 - raw : 0;
  return { subtotalPaise, discountPaise, taxablePaise, taxBps, taxPaise, roundOffPaise, totalPaise: raw + roundOffPaise };
}

export function validateDiscount(discount, subtotalPaise) {
  if (!discount || !Number(discount.value)) return null;
  const v = Number(discount.value);
  if (discount.type === 'percent') {
    if (!(v > 0 && v <= 100)) throw new BusinessError('Discount percentage must be between 0 and 100.', 'validation');
    if (Math.round(v * 100) !== v * 100) throw new BusinessError('Use at most two decimal places for a percentage.', 'validation');
  } else if (discount.type === 'amount') {
    if (!Number.isInteger(v) || v <= 0) throw new BusinessError('Discount amount must be a positive number of paise.', 'validation');
    if (v > subtotalPaise) throw new BusinessError('Discount cannot be more than the subtotal.', 'validation');
  } else {
    throw new BusinessError('Unknown discount type.', 'validation');
  }
  return { type: discount.type, value: v, reason: cleanText(discount.reason, 120) };
}

/**
 * Validates tenders against a total. Non-cash tenders (simulated UPI/card/other) may not
 * exceed the amount due; only cash can be over-tendered, and the excess is change.
 * Returns { applied: [...], changePaise, tenderedPaise }.
 */
export function validateTenders(totalPaise, tenders = []) {
  const list = (tenders || []).filter((t) => t && (Number(t.amountPaise) || t.amountPaise === 'full'));
  if (totalPaise === 0) return { applied: [], changePaise: 0, tenderedPaise: 0 };
  if (!list.length) throw new BusinessError('Add a payment.', 'payment');
  const norm = list.map((t) => {
    if (!ENUMS.paymentMethods.includes(t.method)) throw new BusinessError('Choose a payment method.', 'payment');
    const amount = t.amountPaise === 'full' ? totalPaise : Math.round(Number(t.amountPaise));
    if (!Number.isFinite(amount) || amount <= 0) throw new BusinessError('Payment amounts must be more than zero.', 'payment');
    return { method: t.method, amountPaise: amount, reference: cleanText(t.reference, 60) };
  });
  const tendered = norm.reduce((s, t) => s + t.amountPaise, 0);
  const nonCash = norm.filter((t) => t.method !== 'cash').reduce((s, t) => s + t.amountPaise, 0);
  const cash = tendered - nonCash;
  if (nonCash > totalPaise) throw new BusinessError('UPI, card and other payments can’t be more than the amount due.', 'payment');
  if (tendered < totalPaise) throw new BusinessError(`Payment is short by ₹${((totalPaise - tendered) / 100).toFixed(2)}.`, 'payment');
  const changePaise = tendered - totalPaise;
  if (changePaise > cash) throw new BusinessError('Change can only be given from cash.', 'payment');
  // Apply change against cash tenders (last first).
  let toReturn = changePaise;
  const applied = norm.map((t) => ({ ...t, tenderedPaise: t.amountPaise, changePaise: 0 }));
  for (let i = applied.length - 1; i >= 0 && toReturn > 0; i--) {
    if (applied[i].method !== 'cash') continue;
    const take = Math.min(toReturn, applied[i].amountPaise);
    applied[i].amountPaise -= take;
    applied[i].changePaise = take;
    toReturn -= take;
  }
  return { applied: applied.filter((t) => t.amountPaise > 0 || t.changePaise > 0), changePaise, tenderedPaise: tendered };
}

/* ---------- sync queue (local only — there is no backend) ---------- */

export function enqueueSync(tx, { entityType, entityId, operation, payload }) {
  const t = nowISO();
  return tx.put('syncQueue', {
    id: uid('sq'), type: 'outbound', target: 'server', entityType, entityId, operation, payload: payload ? JSON.parse(JSON.stringify(payload)) : null,
    status: 'pending', retryCount: 0, lastError: null, createdAt: t, updatedAt: t
  });
}

/* ---------- tables ---------- */

export async function tableByCode(code, tx = null) {
  const c = String(code || '').trim().toUpperCase();
  const all = tx ? await tx.getAll('tables') : await db.getAll('tables');
  return all.find((t) => (t.code || '').toUpperCase() === c) || null;
}

/** Orders that currently hold a table (unpaid, or paid but not yet released). */
/** A paid order keeps its table until it is released. Historical seed sales (seed:order:*) never hold a table. */
const holdsTableAfterPayment = (o) => !o.tableReleasedAt && !String(o.idempotencyKey || '').startsWith('seed:order:');

export function ordersOnTable(orders, tableId) {
  return orders.filter((o) => o.tableId === tableId && o.status !== 'cancelled' && (o.status !== 'paid' || holdsTableAfterPayment(o)))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Derives each table's state from actual orders and tickets.
 * Priority: ready > preparing > order pending > bill pending > occupied > available.
 */
export function tableStates(tables, orders, tickets) {
  const out = new Map();
  for (const t of tables) {
    const held = ordersOnTable(orders, t.id);
    const order = held[0] || null;
    if (!order) { out.set(t.id, { status: 'available', order: null, tickets: [], since: null }); continue; }
    const ts = tickets.filter((k) => k.orderId === order.id);
    const live = ts.filter((k) => !['served', 'cancelled'].includes(k.status));
    let status = 'occupied';
    if (live.some((k) => k.status === 'ready')) status = 'ready';
    else if (live.some((k) => ['accepted', 'preparing'].includes(k.status))) status = 'preparing';
    else if (live.some((k) => k.status === 'new')) status = 'order_pending';
    else if (order.billRequested && order.status !== 'paid') status = 'bill_pending';
    out.set(t.id, { status, order, tickets: ts, since: order.createdAt, conflicts: held.length > 1 ? held.slice(1) : [] });
  }
  return out;
}

async function assertTableFree(tx, tableId, exceptOrderId = null) {
  const table = await tx.get('tables', tableId);
  if (!table || table.active === false) throw new BusinessError('That table doesn’t exist or is switched off.', 'validation');
  const orders = await tx.getAll('orders');
  const busy = ordersOnTable(orders, tableId).filter((o) => o.id !== exceptOrderId);
  if (busy.length) throw new BusinessError(`${table.name} already has an open order (${busy[0].orderNumber}). Add to that order instead.`, 'table_busy');
  return table;
}

/* ---------- orders ---------- */

function applyTotals(order, settings) {
  const bill = computeBill(order.lines, { discount: order.discount, taxBps: settings.taxBps, roundOff: settings.roundOff });
  Object.assign(order, {
    subtotalPaise: bill.subtotalPaise, discountPaise: bill.discountPaise, taxBps: bill.taxBps, taxPaise: bill.taxPaise,
    roundOffPaise: bill.roundOffPaise, totalPaise: bill.totalPaise
  });
  return order;
}

const departmentKind = (lines) => {
  const types = new Set(lines.map((l) => l.itemType));
  if (types.size === 1) return { menuItem: 'cafe', groomingService: 'grooming', gamingPackage: 'gaming_topup', membership: 'membership' }[[...types][0]] || 'cafe';
  return 'mixed';
};

/**
 * Creates or updates an unpaid order from a POS cart inside `tx`.
 * cart: { key, orderId?, baseUpdatedAt?, lines, channel, tableId, customerId, membershipId, discount, note, held, heldLabel, guestName }
 */
export async function saveOrderInTx(tx, cart, actor, { source = 'billing' } = {}) {
  const settings = await getBillingSettings(tx);
  if (!Array.isArray(cart.lines) || cart.lines.length === 0) throw new BusinessError('Add at least one item.', 'validation');
  const lines = cart.lines.map(normalizeLine);
  const channel = ENUMS.orderChannels.includes(cart.channel) ? cart.channel : 'takeaway';
  const seated = channel === 'dine_in' || channel === 'qr';
  if (seated && !cart.tableId) throw new BusinessError('Pick a table for a dine-in order.', 'validation');
  for (const l of lines) {
    if (l.itemType === 'gamingPackage' && !l.meta.membershipId) throw new BusinessError('Gaming time needs a member’s pass — scan or look up the pass first.', 'validation');
    if (l.itemType === 'membership' && !cart.customerId) throw new BusinessError('Choose the customer the pass is for.', 'validation');
  }
  const t = nowISO();
  let order = cart.orderId ? await tx.get('orders', cart.orderId) : null;
  if (!order && cart.key) order = await tx.getOneByIndex('orders', 'idempotencyKey', `pos:${cart.key}`);
  if (order) {
    if (!isOpenOrder(order)) throw new BusinessError(`Order ${order.orderNumber} is already ${order.status === 'paid' ? 'paid' : order.status} and can’t be changed.`, order.status === 'paid' ? 'already_paid' : 'closed');
    if (cart.baseUpdatedAt && order.updatedAt !== cart.baseUpdatedAt) throw new BusinessError(`Order ${order.orderNumber} was changed somewhere else (another tab or the kitchen). Re-open it to see the latest version.`, 'conflict');
    // Items already sent to the kitchen cannot be dropped from the bill.
    const byId = new Map(lines.map((l) => [l.lineId, l]));
    for (const old of order.lines) {
      if (!old.sentQty) continue;
      const now = byId.get(old.lineId);
      if (!now || now.qty < old.sentQty) throw new BusinessError(`${old.sentQty} × ${old.name} already went to the kitchen. Cancel that kitchen ticket first to remove it.`, 'sent_locked');
      now.sentQty = old.sentQty;
    }
  }
  if (cart.tableId && seated) await assertTableFree(tx, cart.tableId, order?.id || null);
  const subtotal = lines.reduce((s, l) => s + l.totalPaise, 0);
  const discount = validateDiscount(cart.discount, subtotal);
  const base = order || {
    id: uid('ord'), orderNumber: `O-${await nextNumber(tx, 'order', 5000)}`, source, idempotencyKey: cart.key ? `pos:${cart.key}` : `pos:${uid()}`,
    invoiceId: null, createdBy: actor?.id || null, createdAt: t, meta: {}, kotCount: 0
  };
  const next = {
    ...base, lines, channel, tableId: seated ? cart.tableId : null, customerId: cart.customerId || null, membershipId: cart.membershipId || null,
    discount, note: cleanText(cart.note, 300), held: Boolean(cart.held), heldLabel: cart.held ? cleanText(cart.heldLabel, 60) : '',
    guestName: cleanText(cart.guestName ?? base.guestName, 60) || '', billRequested: Boolean(base.billRequested),
    kind: base.source === 'crm' ? base.kind : departmentKind(lines),
    status: base.status && base.status !== 'open' ? base.status : (lines.some((l) => l.sentQty > 0) ? 'sent_to_kitchen' : 'open'),
    updatedAt: t
  };
  applyTotals(next, settings);
  await tx.put('orders', next);
  if (!order) {
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'create', store: 'orders', recordId: next.id, summary: `${next.orderNumber} (${channel})` });
    await enqueueSync(tx, { entityType: 'order', entityId: next.id, operation: 'create', payload: next });
  } else {
    await enqueueSync(tx, { entityType: 'order', entityId: next.id, operation: 'update', payload: next });
  }
  return next;
}

export function saveOrder(cart, actor) {
  return db.transaction(ORDER_STORES, 'readwrite', (tx) => saveOrderInTx(tx, cart, actor), { source: 'billing' });
}

/** Creates a kitchen ticket for unsent kitchen quantities. Returns the ticket or null. */
export async function sendToKitchenInTx(tx, order, actor) {
  const fresh = order.lines.filter((l) => l.kitchen && l.qty > (l.sentQty || 0));
  if (!fresh.length) return null;
  const t = nowISO();
  const seq = (order.kotCount || 0) + 1;
  const key = `kot:${order.id}:${seq}`;
  const table = order.tableId ? await tx.get('tables', order.tableId) : null;
  const n = await nextNumber(tx, 'kot', 200);
  const ticket = {
    id: uid('kot'), kotNumber: `KOT-${n}`, orderId: order.id, orderNumber: order.orderNumber, tableId: order.tableId || null, tableName: table?.name || null,
    channel: order.channel, source: order.source, guestName: order.guestName || '',
    items: fresh.map((l) => ({ lineId: l.lineId, name: l.name, qty: l.qty - (l.sentQty || 0), modifiers: l.modifiers || [], note: l.note || '' })),
    status: 'new', history: [{ status: 'new', at: t, by: actor?.id || null }], idempotencyKey: key, createdAt: t, updatedAt: t
  };
  await tx.add('kitchenTickets', ticket);
  for (const l of order.lines) if (l.kitchen) l.sentQty = l.qty;
  order.kotCount = seq;
  if (order.status === 'open' || order.status === 'served') order.status = 'sent_to_kitchen';
  order.updatedAt = t;
  await tx.put('orders', order);
  await enqueueSync(tx, { entityType: 'kitchenTicket', entityId: ticket.id, operation: 'create', payload: ticket });
  return ticket;
}

/** Saves the cart (if given) and sends new kitchen lines in one transaction. */
export function sendToKitchen({ cart = null, orderId = null, actor }) {
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const order = cart ? await saveOrderInTx(tx, cart, actor) : await tx.get('orders', orderId);
    if (!order) throw new BusinessError('Order not found.', 'not_found');
    if (!isOpenOrder(order) && order.status !== 'paid') throw new BusinessError('This order is closed.', 'closed');
    order.held = false;
    const ticket = await sendToKitchenInTx(tx, order, actor);
    if (!ticket) { await tx.put('orders', order); }
    return { order, ticket };
  }, { source: 'billing' });
}

/* ---------- website table-QR orders ---------- */

/**
 * Places a customer order from /website/order.html. Prices come from the database,
 * never from the page. If the table already has an open order, the new items are
 * appended and only they go to the kitchen. `clientKey` makes resubmits idempotent.
 */
export function placeWebsiteOrder({ tableCode, items, guestName = '', note = '', clientKey }) {
  if (!clientKey) throw new BusinessError('Missing order key — please reload the page.', 'validation');
  if (!Array.isArray(items) || !items.length) throw new BusinessError('Your basket is empty.', 'validation');
  if (items.length > 40) throw new BusinessError('That’s a lot of items — please order in smaller batches or ask the staff.', 'validation');
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const table = await tableByCode(tableCode, tx);
    if (!table || table.active === false) throw new BusinessError('This table code isn’t valid. Please ask the staff for help.', 'invalid_table');
    const settings = await getBillingSettings(tx);
    const all = await tx.getAll('orders');
    const dup = all.find((o) => (o.meta?.qrKeys || []).includes(clientKey));
    if (dup) {
      const tickets = await tx.getAllByIndex('kitchenTickets', 'orderId', dup.id);
      return { order: dup, ticket: tickets.find((k) => k.meta?.qrKey === clientKey) || null, duplicate: true, table };
    }
    const lines = [];
    for (const it of items) {
      const m = await tx.get('menuItems', it.menuItemId);
      if (!m || m.archived) throw new BusinessError('An item in your basket is no longer on the menu.', 'unavailable');
      if (!m.available) throw new BusinessError(`${m.name} just sold out — please remove it.`, 'unavailable');
      const allowed = new Map(settings.modifiers.filter((x) => (x.categories || []).includes(m.category)).map((x) => [x.id, x]));
      const modifiers = (it.modifierIds || []).map((id) => allowed.get(id)).filter(Boolean).map((x) => ({ id: x.id, name: x.name, pricePaise: x.pricePaise }));
      lines.push(normalizeLine({ itemType: 'menuItem', refId: m.id, name: m.name, category: m.category, qty: it.qty, basePaise: m.pricePaise, modifiers, note: it.note, kitchen: m.kitchen }));
    }
    const t = nowISO();
    let order = ordersOnTable(all, table.id).find(isOpenOrder) || null;
    let appended = false;
    if (order) {
      appended = true;
      order.lines = [...order.lines, ...lines];
      if (note) order.note = cleanText(`${order.note ? `${order.note} · ` : ''}${note}`, 300);
      if (guestName && !order.guestName) order.guestName = cleanText(guestName, 60);
    } else {
      order = {
        id: uid('ord'), orderNumber: `O-${await nextNumber(tx, 'order', 5000)}`, kind: 'cafe', source: 'website', channel: 'qr',
        customerId: null, membershipId: null, tableId: table.id, status: 'open', lines, discount: null, held: false, heldLabel: '', billRequested: false,
        guestName: cleanText(guestName, 60), note: cleanText(note, 300), idempotencyKey: `qr:${clientKey}`, invoiceId: null, kotCount: 0,
        meta: {}, createdBy: null, createdAt: t
      };
    }
    order.meta = { ...(order.meta || {}), qrKeys: [...(order.meta?.qrKeys || []), clientKey] };
    order.updatedAt = t;
    applyTotals(order, settings);
    await tx.put('orders', order);
    const ticket = await sendToKitchenInTx(tx, order, null);
    if (ticket) { ticket.meta = { qrKey: clientKey }; await tx.put('kitchenTickets', ticket); }
    await logActivity(tx, { type: 'qr_order', entityId: order.id, summary: `Table QR order · ${table.name} · ${lines.length} item${lines.length === 1 ? '' : 's'}${appended ? ' (added to open order)' : ''}` });
    await enqueueSync(tx, { entityType: 'order', entityId: order.id, operation: appended ? 'update' : 'create', payload: order });
    return { order, ticket, duplicate: false, appended, table };
  }, { source: 'website' });
}

/* ---------- kitchen ---------- */

export const KITCHEN_FLOW = Object.freeze({
  new: ['accepted', 'cancelled'], accepted: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['served'], served: [], cancelled: []
});

export function setTicketStatus({ ticketId, status, actor, reason = '' }) {
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const k = await tx.get('kitchenTickets', ticketId);
    if (!k) throw new BusinessError('Ticket not found.', 'not_found');
    if (k.status === status) return { ticket: k, unchanged: true };
    if (!(KITCHEN_FLOW[k.status] || []).includes(status)) throw new BusinessError(`A ${k.status} ticket can’t move to ${status}.`, 'invalid_transition');
    if (status === 'cancelled' && !cleanText(reason, 200)) throw new BusinessError('Give a reason for cancelling the ticket.', 'validation');
    const t = nowISO();
    k.status = status;
    k.history = [...(k.history || []), { status, at: t, by: actor?.id || null, reason: status === 'cancelled' ? cleanText(reason, 200) : undefined }];
    k.updatedAt = t;
    if (status === 'cancelled') k.cancelReason = cleanText(reason, 200);
    await tx.put('kitchenTickets', k);
    const order = await tx.get('orders', k.orderId);
    if (order) {
      if (status === 'cancelled' && isOpenOrder(order)) {
        // Unlock the cancelled quantities so the cashier can take them off the bill.
        for (const item of k.items) {
          const l = order.lines.find((x) => x.lineId === item.lineId);
          if (l) l.sentQty = Math.max(0, (l.sentQty || 0) - item.qty);
        }
      }
      const tickets = await tx.getAllByIndex('kitchenTickets', 'orderId', order.id);
      const allDone = tickets.every((x) => ['served', 'cancelled'].includes(x.status));
      if (allDone && isOpenOrder(order) && tickets.some((x) => x.status === 'served')) order.status = 'served';
      if (allDone && order.status === 'paid' && order.tableId && !order.tableReleasedAt) order.tableReleasedAt = t;
      order.updatedAt = t;
      await tx.put('orders', order);
    }
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: `kot_${status}`, store: 'kitchenTickets', recordId: k.id, summary: `${k.kotNumber} → ${status}` });
    await enqueueSync(tx, { entityType: 'kitchenTicket', entityId: k.id, operation: 'update', payload: { id: k.id, status } });
    return { ticket: k, order };
  }, { source: 'kitchen' });
}

/* ---------- table actions ---------- */

export function moveOrderTable({ orderId, tableId, actor }) {
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const order = await tx.get('orders', orderId);
    if (!order) throw new BusinessError('Order not found.', 'not_found');
    if (!isOpenOrder(order)) throw new BusinessError('Only unpaid orders can move tables.', 'closed');
    if (order.tableId === tableId) return order;
    const table = await assertTableFree(tx, tableId, order.id);
    const from = order.tableId ? await tx.get('tables', order.tableId) : null;
    const t = nowISO();
    order.tableId = table.id;
    order.channel = order.channel === 'qr' ? 'qr' : 'dine_in';
    order.updatedAt = t;
    await tx.put('orders', order);
    for (const k of await tx.getAllByIndex('kitchenTickets', 'orderId', order.id)) {
      if (['served', 'cancelled'].includes(k.status)) continue;
      await tx.put('kitchenTickets', { ...k, tableId: table.id, tableName: table.name, updatedAt: t });
    }
    await logActivity(tx, { type: 'table_move', entityId: order.id, actorId: actor?.id, summary: `${order.orderNumber} moved ${from ? `from ${from.name} ` : ''}to ${table.name}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'move_table', store: 'orders', recordId: order.id, summary: `→ ${table.name}` });
    return order;
  }, { source: 'billing' });
}

export function setBillRequested({ orderId, requested = true, actor }) {
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const order = await tx.get('orders', orderId);
    if (!order || !isOpenOrder(order)) throw new BusinessError('Only open orders can request the bill.', 'closed');
    order.billRequested = Boolean(requested);
    order.updatedAt = nowISO();
    await tx.put('orders', order);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: requested ? 'bill_requested' : 'bill_unrequested', store: 'orders', recordId: order.id, summary: order.orderNumber });
    return order;
  }, { source: 'billing' });
}

export function releaseTable({ tableId, actor }) {
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const orders = ordersOnTable(await tx.getAll('orders'), tableId);
    if (orders.some(isOpenOrder)) throw new BusinessError('This table still has an unpaid order — settle, move or cancel it first.', 'table_busy');
    const t = nowISO();
    for (const o of orders) { o.tableReleasedAt = t; o.updatedAt = t; await tx.put('orders', o); }
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'release_table', store: 'tables', recordId: tableId, summary: 'Table released' });
    return orders.length;
  }, { source: 'billing' });
}

export function cancelOrder({ orderId, reason, actor }) {
  if (!cleanText(reason, 200)) return Promise.reject(new BusinessError('Give a reason for cancelling.', 'validation'));
  return db.transaction(ORDER_STORES, 'readwrite', async (tx) => {
    const order = await tx.get('orders', orderId);
    if (!order) throw new BusinessError('Order not found.', 'not_found');
    if (order.status === 'paid') throw new BusinessError('Paid orders can’t be cancelled — refund the invoice instead (keeps the financial record).', 'already_paid');
    if (order.status === 'cancelled') return order;
    const t = nowISO();
    order.status = 'cancelled';
    order.cancelledReason = cleanText(reason, 200);
    order.cancelledAt = t;
    order.cancelledBy = actor?.id || null;
    order.updatedAt = t;
    await tx.put('orders', order);
    for (const k of await tx.getAllByIndex('kitchenTickets', 'orderId', order.id)) {
      if (['served', 'cancelled'].includes(k.status)) continue;
      await tx.put('kitchenTickets', { ...k, status: 'cancelled', cancelReason: `Order cancelled: ${order.cancelledReason}`, history: [...(k.history || []), { status: 'cancelled', at: t, by: actor?.id || null }], updatedAt: t });
    }
    for (const q of await tx.getAllByIndex('syncQueue', 'status', 'pending')) {
      if (q.orderId === order.id && q.type === 'billing_handoff') await tx.put('syncQueue', { ...q, status: 'cancelled', updatedAt: t });
    }
    await logActivity(tx, { type: 'order_cancelled', customerId: order.customerId, entityId: order.id, actorId: actor?.id, summary: `Cancelled ${order.orderNumber} — ${order.cancelledReason}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'cancel', store: 'orders', recordId: order.id, summary: order.cancelledReason });
    await enqueueSync(tx, { entityType: 'order', entityId: order.id, operation: 'cancel', payload: { id: order.id, reason: order.cancelledReason } });
    return order;
  }, { source: 'billing' });
}

/* ---------- stock ---------- */

/** Aggregated inventory needed for an order's menu lines: Map itemId → qty. */
export function stockNeeds(order, menuById, settings) {
  const need = new Map();
  const add = (itemId, qty) => need.set(itemId, (need.get(itemId) || 0) + qty);
  const mods = new Map((settings.modifiers || []).map((m) => [m.id, m]));
  for (const l of order.lines) {
    if (l.itemType !== 'menuItem') continue;
    const m = menuById.get(l.refId);
    for (const r of m?.recipe || []) add(r.itemId, r.qty * l.qty);
    for (const mod of l.modifiers || []) for (const r of mods.get(mod.id)?.recipe || []) add(r.itemId, r.qty * l.qty);
  }
  return need;
}

/** Records one stock movement and updates the item, refusing to go below zero. */
export async function recordMovementInTx(tx, { itemId, delta, type, reason = '', refType = null, refId = null, actor = null, unitCostPaise = null, supplier = null }) {
  if (!ENUMS.stockReasons.includes(type)) throw new BusinessError('Unknown stock movement type.', 'validation');
  const item = await tx.get('inventoryItems', itemId);
  if (!item) throw new BusinessError('Inventory item not found.', 'not_found');
  const d = Math.round(Number(delta));
  if (!Number.isFinite(d) || d === 0) throw new BusinessError('Quantity must be a whole number other than zero.', 'validation');
  const after = (item.quantity || 0) + d;
  if (after < 0) throw new BusinessError(`Not enough ${item.name}: ${item.quantity} ${item.unit} in stock, ${-d} needed.`, 'insufficient_stock');
  const t = nowISO();
  item.quantity = after;
  if (unitCostPaise != null && type === 'inward') item.unitCostPaise = Math.round(unitCostPaise);
  if (supplier && type === 'inward') item.supplier = cleanText(supplier, 80);
  item.updatedAt = t;
  await tx.put('inventoryItems', item);
  const mv = { id: uid('stk'), itemId, type, delta: d, balanceAfter: after, reason: cleanText(reason, 200), refType, refId, actorId: actor?.id || null, unitCostPaise: unitCostPaise ?? null, createdAt: t, updatedAt: t };
  await tx.add('stockMovements', mv);
  return { item, movement: mv };
}

/* ---------- entitlements (shared with CRM's settleOrder) ---------- */

async function uniqueMembershipCode(tx) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => alphabet[b % alphabet.length]).join('');
  for (let i = 0; i < 20; i++) {
    const code = `CP-${part()}-${part()}`;
    // eslint-disable-next-line no-await-in-loop
    if (!(await tx.getOneByIndex('memberships', 'code', code))) return code;
  }
  throw new BusinessError('Could not generate a unique membership code.');
}

/**
 * Runs fulfilment for a paid order exactly once per line (line.meta.fulfilledAt) and
 * for legacy CRM top-up orders (order.meta.fulfilledAt). Mutates `order`.
 */
export async function fulfilOrderInTx(tx, order, { actor = null, addStamp = false } = {}) {
  const t = nowISO();
  const done = [];
  if (order.kind === 'gaming_topup' && order.meta?.membershipId && order.meta?.seconds && !order.meta?.fulfilledAt) {
    const m = await tx.get('memberships', order.meta.membershipId);
    if (!m) throw new BusinessError('Membership for this top-up no longer exists.', 'not_found');
    const seconds = Math.max(0, Math.floor(order.meta.seconds || 0));
    m.gamingSecondsPurchased = (m.gamingSecondsPurchased || 0) + seconds;
    m.updatedAt = t;
    await tx.put('memberships', m);
    order.meta = { ...order.meta, fulfilledAt: t };
    await logActivity(tx, { type: 'gaming_topup', customerId: order.customerId, entityId: m.id, actorId: actor?.id, summary: `Top-up paid · ${seconds / 3600} h added to ${m.code}` });
    done.push('gaming');
  }
  const types = (await tx.get('settings', 'membershipTypes'))?.items || [];
  for (const l of order.lines) {
    if (l.meta?.fulfilledAt) continue;
    if (l.itemType === 'gamingPackage' && l.meta?.membershipId) {
      const m = await tx.get('memberships', l.meta.membershipId);
      if (!m) throw new BusinessError('The pass for this gaming time no longer exists.', 'not_found');
      const seconds = Math.max(0, Math.floor(l.meta.seconds || 0)) * l.qty;
      m.gamingSecondsPurchased = (m.gamingSecondsPurchased || 0) + seconds;
      m.updatedAt = t;
      await tx.put('memberships', m);
      l.meta = { ...l.meta, fulfilledAt: t, creditedSeconds: seconds };
      await logActivity(tx, { type: 'gaming_topup', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Paid at the counter · ${seconds / 3600} h added to ${m.code}` });
      done.push('gaming');
    } else if (l.itemType === 'membership' && l.meta?.mode === 'new') {
      const type = types.find((x) => x.key === l.meta.typeKey);
      if (!type) throw new BusinessError('Unknown membership type.', 'validation');
      const customer = await tx.get('customers', order.customerId);
      if (!customer) throw new BusinessError('Choose the customer the pass is for.', 'validation');
      const m = {
        id: uid('mem'), code: await uniqueMembershipCode(tx), customerId: customer.id, type: type.key, issuedAt: t, expiresAt: defaultExpiry(new Date()),
        status: 'active', stamps: 0, rewardsRedeemed: 0, gamingSecondsPurchased: type.includedSeconds || 0, gamingSecondsUsed: 0,
        renewals: [], suspendedReason: null, notes: `Sold at the counter (${order.orderNumber})`, createdAt: t, updatedAt: t
      };
      await tx.add('memberships', m);
      customer.membershipStatus = 'active';
      if (!customer.interests.includes('membership')) customer.interests = [...customer.interests, 'membership'];
      customer.updatedAt = t;
      await tx.put('customers', customer);
      l.meta = { ...l.meta, fulfilledAt: t, membershipId: m.id, code: m.code };
      await logActivity(tx, { type: 'membership_created', customerId: customer.id, entityId: m.id, actorId: actor?.id, summary: `${type.name} pass sold at the counter · ${m.code}` });
      done.push('membership');
    } else if (l.itemType === 'membership' && l.meta?.mode === 'renew' && l.meta?.membershipId) {
      const m = await tx.get('memberships', l.meta.membershipId);
      if (!m) throw new BusinessError('Pass to renew not found.', 'not_found');
      if (m.status === 'suspended') throw new BusinessError('A suspended pass can’t be renewed — reactivate it in the CRM first.', 'suspended');
      const from = new Date(Math.max(Date.now(), new Date(m.expiresAt).getTime()));
      const newExpiry = addMonths(from, RULES.membershipValidityMonths).toISOString();
      m.renewals = [...(m.renewals || []), { at: t, from: m.expiresAt, to: newExpiry, orderId: order.id }];
      m.expiresAt = newExpiry;
      m.updatedAt = t;
      await tx.put('memberships', m);
      l.meta = { ...l.meta, fulfilledAt: t };
      await logActivity(tx, { type: 'membership_renewed', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Pass ${m.code} renewed at the counter until ${newExpiry.slice(0, 10)}` });
      done.push('membership');
    }
  }
  if (addStamp && order.membershipId && !order.meta?.stampAddedAt && order.lines.some((l) => l.itemType === 'menuItem')) {
    const m = await tx.get('memberships', order.membershipId);
    const goal = types.find((x) => x.key === m?.type)?.stampGoal || RULES.defaultStampGoal;
    if (m && effectiveMembershipStatus(m) === 'active' && (m.stamps || 0) < goal) {
      m.stamps = (m.stamps || 0) + 1;
      m.updatedAt = t;
      await tx.put('memberships', m);
      order.meta = { ...order.meta, stampAddedAt: t };
      await logActivity(tx, { type: 'membership_stamp', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Café visit stamp — ${m.stamps} of ${goal}${m.stamps === goal ? ' · reward unlocked!' : ''}` });
      done.push('stamp');
    }
  }
  return done;
}

/* ---------- checkout ---------- */

/**
 * Atomically: (save cart) → validate payment → check & deduct stock → invoice →
 * payments → entitlements → kitchen ticket for unsent items → table release →
 * sync queue. Calling it twice for the same order/cart never bills twice.
 *
 * tenders: [{ method: 'cash'|'upi'|'card'|'other', amountPaise | 'full', reference? }]
 */
export function checkout({ orderId = null, cart = null, tenders, actor, addStamp = true }) {
  return db.transaction(CHECKOUT_STORES, 'readwrite', async (tx) => {
    let order = null;
    if (cart) {
      const prior = cart.orderId ? await tx.get('orders', cart.orderId) : (cart.key ? await tx.getOneByIndex('orders', 'idempotencyKey', `pos:${cart.key}`) : null);
      if (prior && prior.status === 'paid') order = prior;
      else order = await saveOrderInTx(tx, cart, actor);
    } else {
      order = await tx.get('orders', orderId);
    }
    if (!order) throw new BusinessError('Order not found.', 'not_found');
    if (order.status === 'cancelled') throw new BusinessError('This order was cancelled and cannot be paid.', 'cancelled');
    if (order.status === 'paid') {
      const inv = order.invoiceId ? await tx.get('invoices', order.invoiceId) : null;
      return { order, invoice: inv, payments: inv ? await tx.getAllByIndex('payments', 'invoiceId', inv.id) : [], alreadyPaid: true, changePaise: 0 };
    }
    const { applied, changePaise, tenderedPaise } = validateTenders(order.totalPaise, tenders);
    const settings = await getBillingSettings(tx);
    const t = nowISO();

    // Stock: check everything first, then deduct (so a shortfall writes nothing).
    const stockLines = [];
    if (settings.recipeDeduction) {
      const menuById = new Map((await tx.getAll('menuItems')).map((m) => [m.id, m]));
      const need = stockNeeds(order, menuById, settings);
      const short = [];
      for (const [itemId, qty] of need) {
        const item = await tx.get('inventoryItems', itemId);
        if (!item || item.archived) continue; // recipe points at a removed item — nothing to deduct
        if ((item.quantity || 0) < qty) short.push(`${item.name} (need ${qty} ${item.unit}, have ${item.quantity})`);
        else stockLines.push([itemId, qty]);
      }
      if (short.length) {
        const err = new BusinessError(`Not enough stock: ${short.join('; ')}. Record an inward delivery or adjust stock, then try again.`, 'insufficient_stock');
        err.details = short;
        throw err;
      }
    }

    const invKey = `invoice:${order.id}`;
    let invoice = await tx.getOneByIndex('invoices', 'idempotencyKey', invKey);
    const payments = [];
    if (!invoice) {
      const n = await nextNumber(tx, 'invoice', 5000);
      invoice = {
        id: uid('inv'), invoiceNumber: `INV-${n}`, orderId: order.id, orderNumber: order.orderNumber, customerId: order.customerId || null,
        membershipId: order.membershipId || null, lines: order.lines.map((l) => ({ ...l })), channel: order.channel || null, tableId: order.tableId || null,
        subtotalPaise: order.subtotalPaise, discountPaise: order.discountPaise || 0, discount: order.discount || null, taxBps: order.taxBps ?? settings.taxBps,
        taxPaise: order.taxPaise, roundOffPaise: order.roundOffPaise || 0, totalPaise: order.totalPaise, tenderedPaise, changePaise,
        status: 'paid', cashierId: actor?.id || null, source: order.source, kind: order.kind, issuedAt: t, paidAt: t, idempotencyKey: invKey, createdAt: t, updatedAt: t
      };
      await tx.add('invoices', invoice);
      for (const a of applied) {
        const p = {
          id: uid('pay'), invoiceId: invoice.id, orderId: order.id, customerId: order.customerId || null, method: a.method, amountPaise: a.amountPaise,
          tenderedPaise: a.tenderedPaise, changePaise: a.changePaise, reference: a.reference || '', status: 'captured', simulated: a.method !== 'cash',
          source: 'billing', cashierId: actor?.id || null, paidAt: t, createdAt: t, updatedAt: t
        };
        await tx.add('payments', p);
        payments.push(p);
        await enqueueSync(tx, { entityType: 'payment', entityId: p.id, operation: 'create', payload: p });
      }
      const moved = [];
      for (const [itemId, qty] of stockLines) {
        const { movement } = await recordMovementInTx(tx, { itemId, delta: -qty, type: 'sale', reason: `Sold · ${invoice.invoiceNumber}`, refType: 'invoice', refId: invoice.id, actor });
        moved.push(movement.id);
      }
      if (moved.length) await enqueueSync(tx, { entityType: 'stockMovement', entityId: invoice.id, operation: 'create_batch', payload: { invoiceId: invoice.id, movementIds: moved } });
      await enqueueSync(tx, { entityType: 'invoice', entityId: invoice.id, operation: 'create', payload: invoice });
    }

    await fulfilOrderInTx(tx, order, { actor, addStamp });
    order.status = 'paid';
    order.invoiceId = invoice.id;
    order.paidAt = t;
    order.paidBy = actor?.id || null;
    order.held = false;
    order.updatedAt = t;
    // Counter-service: anything not yet sent to the kitchen goes now.
    const ticket = await sendToKitchenInTx(tx, order, actor);
    const tickets = await tx.getAllByIndex('kitchenTickets', 'orderId', order.id);
    if (order.tableId && tickets.every((k) => ['served', 'cancelled'].includes(k.status))) order.tableReleasedAt = t;
    // Lines carry fulfilment markers — keep the invoice copy in step.
    invoice.lines = order.lines.map((l) => ({ ...l }));
    await tx.put('invoices', invoice);
    await tx.put('orders', order);
    for (const q of await tx.getAllByIndex('syncQueue', 'status', 'pending')) {
      if (q.orderId === order.id && q.type === 'billing_handoff') await tx.put('syncQueue', { ...q, status: 'processed', processedAt: t, updatedAt: t });
    }
    const methods = applied.map((a) => a.method.toUpperCase()).join(' + ') || 'no payment (zero total)';
    await logActivity(tx, { type: 'payment', customerId: order.customerId, entityId: order.id, actorId: actor?.id, summary: `Paid ${order.orderNumber} via ${methods}${applied.some((a) => a.method !== 'cash') ? ' (simulated)' : ''}`, meta: { amountPaise: order.totalPaise, invoiceId: invoice.id } });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'settle', store: 'orders', recordId: order.id, summary: `Invoice ${invoice.invoiceNumber}` });
    return { order, invoice, payments, ticket, alreadyPaid: false, changePaise };
  }, { source: 'billing' });
}

/** Single-tender settlement (used by the CRM's labelled "Simulate payment" stand-in). */
export async function settleOrder({ orderId, method = 'upi', actorId = null }) {
  return checkout({ orderId, tenders: [{ method, amountPaise: 'full' }], actor: actorId ? { id: actorId } : null, addStamp: false });
}

/* ---------- refunds (reversal, never deletion) ---------- */

export function refundInvoice({ invoiceId, reason, actor, restock = true }) {
  if (!actor || !REFUND_ROLES.includes(actor.role)) return Promise.reject(new BusinessError('Only an owner or manager can refund an invoice.', 'forbidden'));
  if (!cleanText(reason, 200)) return Promise.reject(new BusinessError('Give a reason for the refund.', 'validation'));
  return db.transaction(CHECKOUT_STORES, 'readwrite', async (tx) => {
    const inv = await tx.get('invoices', invoiceId);
    if (!inv) throw new BusinessError('Invoice not found.', 'not_found');
    if (inv.status === 'refunded') return { invoice: inv, alreadyRefunded: true };
    if (inv.status !== 'paid') throw new BusinessError('Only paid invoices can be refunded.', 'invalid');
    if (inv.lines.some((l) => l.itemType === 'membership')) throw new BusinessError('This invoice includes a membership pass — reverse passes in the CRM; the demo doesn’t refund them here.', 'unsupported');
    const t = nowISO();
    // Reverse gaming credit only if the hours are still unused.
    for (const l of inv.lines.filter((x) => x.itemType === 'gamingPackage' && x.meta?.creditedSeconds)) {
      const m = await tx.get('memberships', l.meta.membershipId);
      if (!m || gamingBalance(m).available < l.meta.creditedSeconds) throw new BusinessError('Some of the gaming hours on this invoice were already used, so it can’t be refunded automatically.', 'consumed');
      m.gamingSecondsPurchased -= l.meta.creditedSeconds;
      m.updatedAt = t;
      await tx.put('memberships', m);
    }
    const refunds = [];
    for (const p of await tx.getAllByIndex('payments', 'invoiceId', inv.id)) {
      if (p.status !== 'captured' || p.amountPaise <= 0) continue;
      const r = {
        id: uid('pay'), invoiceId: inv.id, orderId: inv.orderId, customerId: inv.customerId, method: p.method, amountPaise: -p.amountPaise, tenderedPaise: 0, changePaise: 0,
        reference: `Refund of ${p.id}`, refundOf: p.id, status: 'refunded', simulated: p.method !== 'cash', source: 'billing', cashierId: actor.id, paidAt: t, createdAt: t, updatedAt: t
      };
      await tx.add('payments', r);
      refunds.push(r);
      await enqueueSync(tx, { entityType: 'payment', entityId: r.id, operation: 'create', payload: r });
    }
    if (restock) {
      const moves = (await tx.getAll('stockMovements')).filter((m) => m.refType === 'invoice' && m.refId === inv.id && m.type === 'sale');
      for (const m of moves) await recordMovementInTx(tx, { itemId: m.itemId, delta: -m.delta, type: 'reversal', reason: `Refund · ${inv.invoiceNumber}`, refType: 'refund', refId: inv.id, actor });
    }
    inv.status = 'refunded';
    inv.refundedAt = t;
    inv.refundReason = cleanText(reason, 200);
    inv.refundedBy = actor.id;
    inv.restocked = Boolean(restock);
    inv.updatedAt = t;
    await tx.put('invoices', inv);
    const order = await tx.get('orders', inv.orderId);
    if (order) { order.refunded = true; order.updatedAt = t; await tx.put('orders', order); }
    await logActivity(tx, { type: 'refund', customerId: inv.customerId, entityId: inv.id, actorId: actor.id, summary: `Refunded ${inv.invoiceNumber} — ${inv.refundReason}` });
    await audit(tx, { actorId: actor.id, actorRole: actor.role, action: 'refund', store: 'invoices', recordId: inv.id, summary: inv.refundReason });
    await enqueueSync(tx, { entityType: 'invoice', entityId: inv.id, operation: 'refund', payload: { id: inv.id, reason: inv.refundReason } });
    return { invoice: inv, refunds };
  }, { source: 'billing' });
}

/* ---------- reporting helpers shared with the CRM dashboard ---------- */

export const LINE_DEPARTMENT = Object.freeze({ menuItem: 'cafe', groomingService: 'grooming', gamingPackage: 'gaming', membership: 'membership' });
const KIND_DEPARTMENT = { cafe: 'cafe', grooming: 'grooming', gaming_topup: 'gaming', membership: 'membership' };

/**
 * Splits an invoice total across departments in proportion to line totals
 * (so discounts, tax and round-off are shared fairly). Sums exactly to the total.
 */
export function invoiceDepartmentSplit(inv) {
  const out = { cafe: 0, grooming: 0, gaming: 0, membership: 0 };
  const lines = inv.lines || [];
  const gross = lines.reduce((s, l) => s + (l.totalPaise || 0), 0);
  if (!gross) { out[KIND_DEPARTMENT[inv.kind] || 'cafe'] += inv.totalPaise || 0; return out; }
  let allocated = 0;
  let biggest = null;
  for (const l of lines) {
    const dep = LINE_DEPARTMENT[l.itemType] || KIND_DEPARTMENT[inv.kind] || 'cafe';
    const share = Math.floor((inv.totalPaise * (l.totalPaise || 0)) / gross);
    out[dep] += share;
    allocated += share;
    if (!biggest || (l.totalPaise || 0) > biggest.v) biggest = { dep, v: l.totalPaise || 0 };
  }
  out[biggest.dep] += (inv.totalPaise || 0) - allocated;
  return out;
}
