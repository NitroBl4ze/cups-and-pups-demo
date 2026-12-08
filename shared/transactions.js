/**
 * Cups & Pups — agreed cross-module transaction functions.
 *
 * Modules never write another module's stores directly. They call these
 * functions, which run inside ONE native IndexedDB transaction and are
 * idempotent by `idempotencyKey` (unique index on orders/invoices).
 *
 *  CRM → Billing:  createBillingHandoff()  (grooming completion, gaming top-up, membership fee)
 *  Billing:        settleOrder()           (issue invoice + payment, run fulfilment)
 *                  cancelHandoff()
 *  Everyone:       logActivity(), audit(), effectiveMembershipStatus(), gamingBalance()
 *
 * Fulfilment on payment: a `gaming_topup` order credits its membership's purchased
 * seconds exactly once (guarded by order.meta.fulfilledAt inside the same transaction).
 */
import { transaction } from './db.js';
import { uid, nowISO, addMonths } from './utils.js';
import { RULES } from './config.js';

export const HANDOFF_STORES = ['orders', 'syncQueue', 'activities', 'settings', 'auditLogs'];
export const SETTLE_STORES = ['orders', 'invoices', 'payments', 'memberships', 'customers', 'syncQueue', 'activities', 'settings', 'auditLogs'];

export class BusinessError extends Error {
  constructor(message, code = 'business_rule') {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
  }
}

/* ---------- small helpers usable inside any transaction ---------- */

export function logActivity(tx, { type, summary, customerId = null, entityId = null, actorId = null, meta = {} }) {
  const t = nowISO();
  return tx.put('activities', { id: uid('act'), type, summary, customerId, entityId, actorId, meta, createdAt: t, updatedAt: t });
}

export function audit(tx, { actorId = null, actorRole = null, action, store, recordId, summary = '' }) {
  const t = nowISO();
  return tx.put('auditLogs', { id: uid('aud'), actorId, actorRole, action, store, recordId, summary, at: t, createdAt: t, updatedAt: t });
}

export async function nextNumber(tx, counterName, start = 2000) {
  const counters = (await tx.get('settings', 'counters')) || { id: 'counters', createdAt: nowISO() };
  const n = Math.max(start, (counters[counterName] || start)) + 1;
  counters[counterName] = n;
  counters.updatedAt = nowISO();
  await tx.put('settings', counters);
  return n;
}

export function computeTotals(lines, taxRate = RULES.gstRate) {
  const subtotalPaise = lines.reduce((sum, l) => sum + (l.totalPaise ?? l.unitPaise * l.qty), 0);
  const taxPaise = Math.round(subtotalPaise * taxRate);
  return { subtotalPaise, taxPaise, totalPaise: subtotalPaise + taxPaise };
}

/* ---------- domain helpers shared with the website pass page ---------- */

export function effectiveMembershipStatus(m, now = new Date()) {
  if (!m) return 'unknown';
  if (m.status === 'suspended') return 'suspended';
  if (new Date(m.expiresAt) < now) return 'expired';
  return 'active';
}

export function gamingBalance(m) {
  const purchased = Math.max(0, m?.gamingSecondsPurchased || 0);
  const used = Math.max(0, m?.gamingSecondsUsed || 0);
  return { purchased, used, available: Math.max(0, purchased - used) };
}

export function defaultExpiry(issuedAt = new Date(), months = RULES.membershipValidityMonths) {
  return addMonths(issuedAt, months).toISOString();
}

/* ---------- CRM → Billing handoff ---------- */

/**
 * Creates an "awaiting billing" order inside an existing transaction `tx`
 * (which must include HANDOFF_STORES). Returns the existing order when the
 * idempotency key was already used.
 */
export async function createBillingHandoffInTx(tx, { kind, customerId, lines, idempotencyKey, meta = {}, createdBy = null, note = '' }) {
  if (!idempotencyKey) throw new BusinessError('A billing handoff needs an idempotency key.');
  if (!Array.isArray(lines) || lines.length === 0) throw new BusinessError('A billing handoff needs at least one line.');
  const existing = await tx.getOneByIndex('orders', 'idempotencyKey', idempotencyKey);
  if (existing) return { order: existing, created: false };
  const t = nowISO();
  const cleanLines = lines.map((l) => ({
    itemType: l.itemType, refId: l.refId || null, name: l.name, qty: l.qty || 1,
    unitPaise: Math.round(l.unitPaise), totalPaise: Math.round(l.totalPaise ?? l.unitPaise * (l.qty || 1))
  }));
  const totals = computeTotals(cleanLines);
  const n = await nextNumber(tx, 'order', 5000);
  const order = {
    id: uid('ord'), orderNumber: `O-${n}`, kind, source: 'crm', channel: 'crm', customerId: customerId || null, tableId: null,
    status: 'open', lines: cleanLines, ...totals, idempotencyKey, invoiceId: null, note,
    meta: { ...meta }, createdBy, createdAt: t, updatedAt: t
  };
  await tx.add('orders', order);
  await tx.put('syncQueue', { id: uid('sq'), type: 'billing_handoff', target: 'billing', status: 'pending', orderId: order.id, kind, createdAt: t, updatedAt: t });
  await logActivity(tx, { type: 'billing_handoff', customerId, entityId: order.id, actorId: createdBy, summary: `Sent to billing: ${cleanLines.map((l) => l.name).join(', ')}`, meta: { kind, orderId: order.id } });
  await audit(tx, { actorId: createdBy, action: 'create', store: 'orders', recordId: order.id, summary: `Billing handoff (${kind})` });
  return { order, created: true };
}

export function createBillingHandoff(params) {
  return transaction(HANDOFF_STORES, 'readwrite', (tx) => createBillingHandoffInTx(tx, params), { source: 'handoff' });
}

/**
 * Billing settles an order: invoice + captured payment (SIMULATED — no real payment
 * authorisation) + fulfilment, atomically and idempotently. Delegates to the shared
 * checkout in orders.js (one code path for POS, CRM stand-in and tests). Loaded lazily
 * because orders.js itself imports helpers from this file.
 */
export async function settleOrder(args) {
  const { settleOrder: settle } = await import('./orders.js');
  return settle(args);
}

export function cancelHandoff({ orderId, reason = '', actorId = null }) {
  return transaction(HANDOFF_STORES, 'readwrite', async (tx) => {
    const order = await tx.get('orders', orderId);
    if (!order) throw new BusinessError('Order not found.', 'not_found');
    if (order.status !== 'open') throw new BusinessError('Only orders awaiting billing can be cancelled.');
    const t = nowISO();
    order.status = 'cancelled';
    order.cancelledReason = reason;
    order.updatedAt = t;
    await tx.put('orders', order);
    const queued = await tx.getAllByIndex('syncQueue', 'status', 'pending');
    for (const q of queued.filter((x) => x.orderId === order.id)) await tx.put('syncQueue', { ...q, status: 'cancelled', updatedAt: t });
    await logActivity(tx, { type: 'billing_cancelled', customerId: order.customerId, entityId: order.id, actorId, summary: `Cancelled ${order.orderNumber}${reason ? ` — ${reason}` : ''}` });
    await audit(tx, { actorId, action: 'cancel', store: 'orders', recordId: order.id, summary: reason });
    return order;
  }, { source: 'billing' });
}
