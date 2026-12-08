/**
 * 80 mm thermal-style receipt (and pre-bill) rendered as DOM, used on screen and for
 * printing through the browser's print dialog. Reprints are marked as such.
 */
import * as db from '../../shared/db.js';
import { h, formatMoney, formatDateTime } from '../../shared/utils.js';
import { label } from '../../shared/config.js';
import { getBillingSettings } from '../../shared/orders.js';
import { printNode } from '../../shared/print.js';

const row = (left, right, cls = '') => h('div', { class: `rc-row ${cls}` }, h('span', null, left), h('span', null, right));

/** Loads everything a receipt needs for an invoice id. */
export async function loadReceipt(invoiceId) {
  const invoice = await db.get('invoices', invoiceId);
  if (!invoice) throw new Error('Invoice not found.');
  const [payments, settings, brand, cashier, table, customer] = await Promise.all([
    db.getAllByIndex('payments', 'invoiceId', invoiceId),
    getBillingSettings(),
    db.get('settings', 'brand'),
    invoice.cashierId ? db.get('users', invoice.cashierId) : null,
    invoice.tableId ? db.get('tables', invoice.tableId) : null,
    invoice.customerId ? db.get('customers', invoice.customerId) : null
  ]);
  return { invoice, payments: payments.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), settings, brand, cashier, table, customer };
}

function lineBlock(l) {
  return h('div', { class: 'rc-line' },
    row(`${l.qty} × ${l.name}`, formatMoney(l.totalPaise)),
    l.qty > 1 ? h('div', { class: 'rc-sub' }, `@ ${formatMoney(l.unitPaise)}`) : null,
    (l.modifiers || []).length ? h('div', { class: 'rc-sub' }, `+ ${l.modifiers.map((m) => m.name).join(', ')}`) : null,
    l.note ? h('div', { class: 'rc-sub' }, `“${l.note}”`) : null,
    l.meta?.code ? h('div', { class: 'rc-sub' }, `Pass ${l.meta.code}`) : null);
}

function totalsBlock(doc, settings) {
  const pct = ((doc.taxBps ?? settings.taxBps) / 100).toFixed(2).replace(/\.?0+$/, '');
  return h('div', { class: 'rc-totals' },
    row('Subtotal', formatMoney(doc.subtotalPaise)),
    doc.discountPaise ? row(`Discount${doc.discount?.type === 'percent' ? ` (${doc.discount.value}%)` : ''}`, `− ${formatMoney(doc.discountPaise)}`) : null,
    row(`${settings.taxLabel || 'Tax'} ${pct}%`, formatMoney(doc.taxPaise)),
    doc.roundOffPaise ? row('Round off', `${doc.roundOffPaise > 0 ? '+' : '−'} ${formatMoney(Math.abs(doc.roundOffPaise))}`) : null,
    row('TOTAL', formatMoney(doc.totalPaise), 'rc-grand'));
}

function header(brand, settings, title) {
  return h('header', { class: 'rc-head' },
    h('strong', { class: 'rc-brand' }, brand?.name || 'Cups & Pups'),
    settings.receiptHeader ? h('div', null, settings.receiptHeader) : null,
    settings.gstin ? h('div', null, `GSTIN ${settings.gstin}`) : null,
    h('div', { class: 'rc-title' }, title));
}

/** Receipt for a paid (or refunded) invoice. */
export function receiptNode({ invoice, payments, settings, brand, cashier, table, customer }, { reprint = false } = {}) {
  const captured = payments.filter((p) => p.status === 'captured');
  const refunds = payments.filter((p) => p.status === 'refunded');
  return h('article', { class: 'receipt', 'aria-label': `Receipt ${invoice.invoiceNumber}` },
    header(brand, settings, reprint ? 'TAX INVOICE — REPRINT' : 'TAX INVOICE'),
    h('div', { class: 'rc-meta' },
      row('Invoice', invoice.invoiceNumber),
      row('Date', formatDateTime(invoice.paidAt || invoice.issuedAt)),
      row('Order', `${invoice.orderNumber} · ${label(invoice.channel) || '—'}`),
      table ? row('Table', table.name) : null,
      row('Cashier', cashier?.name || '—'),
      customer ? row('Customer', customer.name) : null),
    h('div', { class: 'rc-lines' }, invoice.lines.map(lineBlock)),
    totalsBlock(invoice, settings),
    h('div', { class: 'rc-pay' },
      captured.map((p) => h('div', null,
        row(`Paid · ${label(p.method)}${p.simulated ? ' (simulated)' : ''}`, formatMoney(p.amountPaise)),
        p.method === 'cash' && p.changePaise ? h('div', { class: 'rc-sub' }, `Tendered ${formatMoney(p.tenderedPaise)} · change ${formatMoney(p.changePaise)}`) : null,
        p.reference ? h('div', { class: 'rc-sub' }, `Ref ${p.reference}`) : null)),
      invoice.changePaise ? row('Change', formatMoney(invoice.changePaise), 'rc-strong') : null,
      refunds.length ? h('div', { class: 'rc-refund' },
        h('div', { class: 'rc-title' }, 'REFUNDED'),
        refunds.map((p) => row(`${label(p.method)} refund`, formatMoney(p.amountPaise))),
        invoice.refundReason ? h('div', { class: 'rc-sub' }, invoice.refundReason) : null) : null),
    h('footer', { class: 'rc-foot' },
      settings.receiptFooter ? h('div', null, settings.receiptFooter) : null,
      h('div', { class: 'rc-demo' }, 'Demo receipt — fictional business, not a valid tax invoice.'),
      reprint ? h('div', { class: 'rc-sub' }, `Reprinted ${formatDateTime(new Date())}`) : null));
}

/** Pre-bill (unpaid order) for the table — clearly not a receipt. */
export function preBillNode(order, { settings, brand, table, customer }) {
  return h('article', { class: 'receipt', 'aria-label': `Bill for ${order.orderNumber}` },
    header(brand, settings, 'BILL — NOT PAID'),
    h('div', { class: 'rc-meta' },
      row('Order', order.orderNumber),
      row('Date', formatDateTime(new Date())),
      table ? row('Table', table.name) : null,
      customer ? row('Customer', customer.name) : (order.guestName ? row('Guest', order.guestName) : null)),
    h('div', { class: 'rc-lines' }, order.lines.map(lineBlock)),
    totalsBlock(order, settings),
    h('footer', { class: 'rc-foot' }, h('div', null, 'Please pay at the counter or ask your server.'), h('div', { class: 'rc-demo' }, 'Demo bill — fictional business.')));
}

export const printReceipt = (node) => printNode(node, { page: '80mm' });
