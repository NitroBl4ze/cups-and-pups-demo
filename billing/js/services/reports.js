/**
 * Financial & stock reports, computed from IndexedDB records.
 *
 * Counting rules (no double counting):
 *  - Sales, categories and departments come from INVOICES (issued in the range).
 *    A refund is a separate negative entry on the day it happened; the original
 *    invoice is never deleted or edited away.
 *  - Payment-method totals come from PAYMENTS (captured minus refunds) — they are a
 *    cash-flow view and are never added to the sales figures.
 *  - Event revenue is website-owned: paid registrations not already billed through an invoice.
 */
import * as db from '../../../shared/db.js';
import { startOfDay, endOfDay, addDays } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { invoiceDepartmentSplit, LINE_DEPARTMENT } from '../../../shared/orders.js';
import { isLow } from './inventory.js';

export const REPORT_STORES = ['invoices', 'payments', 'eventRegistrations', 'events', 'stockMovements', 'inventoryItems', 'menuItems', 'users', 'settings'];
export const loadReportData = () => db.snapshot(REPORT_STORES);

export function rangePreset(key, now = new Date()) {
  const sod = startOfDay(now);
  switch (key) {
    case 'yesterday': return { from: addDays(sod, -1), to: endOfDay(addDays(sod, -1)) };
    case '7d': return { from: addDays(sod, -6), to: endOfDay(now) };
    case '30d': return { from: addDays(sod, -29), to: endOfDay(now) };
    case 'month': return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfDay(now) };
    default: return { from: sod, to: endOfDay(now) };
  }
}

export function computeReport(data, { from, to }) {
  const inR = (iso) => { if (!iso) return false; const t = new Date(iso).getTime(); return t >= from.getTime() && t <= to.getTime(); };
  const issued = data.invoices.filter((i) => inR(i.paidAt || i.issuedAt));
  const refunded = data.invoices.filter((i) => i.status === 'refunded' && inR(i.refundedAt));
  const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);

  const gross = sum(issued, (i) => i.subtotalPaise);
  const discounts = sum(issued, (i) => i.discountPaise);
  const tax = sum(issued, (i) => i.taxPaise);
  const roundOff = sum(issued, (i) => i.roundOffPaise);
  const billed = sum(issued, (i) => i.totalPaise);
  const refunds = sum(refunded, (i) => i.totalPaise);

  const methods = {};
  for (const p of data.payments.filter((x) => inR(x.paidAt))) {
    const m = (methods[p.method] ||= { method: p.method, captured: 0, refunded: 0, count: 0 });
    if (p.status === 'refunded') m.refunded += p.amountPaise; else { m.captured += p.amountPaise; m.count++; }
  }
  const methodRows = Object.values(methods).map((m) => ({ ...m, net: m.captured + m.refunded })).sort((a, b) => b.net - a.net);

  const cats = new Map();
  const items = new Map();
  for (const inv of issued) {
    for (const l of inv.lines || []) {
      const key = l.itemType === 'menuItem' ? (l.category || 'specials') : l.itemType;
      const c = cats.get(key) || { key, label: label(key), qty: 0, paise: 0 };
      c.qty += l.qty; c.paise += l.totalPaise || 0;
      cats.set(key, c);
      const it = items.get(l.name) || { name: l.name, qty: 0, paise: 0 };
      it.qty += l.qty; it.paise += l.totalPaise || 0;
      items.set(l.name, it);
    }
  }

  const dept = { cafe: 0, grooming: 0, gaming: 0, membership: 0, events: 0 };
  for (const inv of issued) { const s = invoiceDepartmentSplit(inv); for (const k of Object.keys(s)) dept[k] += s[k]; }
  for (const inv of refunded) { const s = invoiceDepartmentSplit(inv); for (const k of Object.keys(s)) dept[k] -= s[k]; }
  const eventRegs = data.eventRegistrations.filter((r) => r.paymentStatus === 'paid' && !r.paymentId && inR(r.paidAt || r.createdAt));
  dept.events = sum(eventRegs, (r) => r.amountPaise);

  const days = [];
  for (let d = startOfDay(from); d <= to; d = addDays(d, 1)) {
    const e = endOfDay(d);
    const dayInv = issued.filter((i) => { const t = new Date(i.paidAt || i.issuedAt); return t >= d && t <= e; });
    const dayRef = refunded.filter((i) => { const t = new Date(i.refundedAt); return t >= d && t <= e; });
    days.push({ day: new Date(d), bills: dayInv.length, paise: sum(dayInv, (i) => i.totalPaise) - sum(dayRef, (i) => i.totalPaise) });
    if (days.length > 400) break;
  }

  const invById = new Map(data.inventoryItems.map((i) => [i.id, i]));
  const mv = data.stockMovements.filter((m) => inR(m.createdAt));
  const stockByType = {};
  for (const m of mv) { const s = (stockByType[m.type || 'opening'] ||= { type: m.type || 'opening', count: 0 }); s.count++; }
  const stockByItem = new Map();
  for (const m of mv) {
    const it = invById.get(m.itemId);
    const row = stockByItem.get(m.itemId) || { itemId: m.itemId, name: it?.name || m.itemId, unit: it?.unit || '', in: 0, out: 0, wastage: 0, valuePaise: 0 };
    if (m.delta > 0) row.in += m.delta; else row.out += -m.delta;
    if (m.type === 'wastage') row.wastage += -m.delta;
    if (m.delta < 0 && it?.unitCostPaise) row.valuePaise += -m.delta * it.unitCostPaise;
    stockByItem.set(m.itemId, row);
  }

  return {
    from, to, bills: issued.length, refundsCount: refunded.length, gross, discounts, tax, roundOff, billed, refunds, net: billed - refunds,
    average: issued.length ? Math.round(billed / issued.length) : 0,
    collected: methodRows.reduce((s, m) => s + m.net, 0), methods: methodRows,
    categories: [...cats.values()].sort((a, b) => b.paise - a.paise),
    topItems: [...items.values()].sort((a, b) => b.qty - a.qty).slice(0, 10),
    departments: dept, eventRegistrations: eventRegs.length, days,
    stockMovements: mv.length, stockByType: Object.values(stockByType), stockByItem: [...stockByItem.values()].sort((a, b) => b.out - a.out),
    lowStock: data.inventoryItems.filter(isLow).sort((a, b) => a.quantity / Math.max(1, a.reorderLevel) - b.quantity / Math.max(1, b.reorderLevel))
  };
}

/** RFC 4180 CSV (quotes doubled; formula-leading cells neutralised for spreadsheet safety). */
export function toCSV(rows) {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

export const rupees = (paise) => (paise / 100).toFixed(2);
export { LINE_DEPARTMENT };
