/**
 * Billing "Today": real figures from IndexedDB — sales, bills, active tables, kitchen queue,
 * low stock, payment totals, recent transactions, connection hint and pending sync — plus
 * quick actions for the most common counter jobs.
 */
import * as db from '../../../shared/db.js';
import { h, formatMoney, formatTime, startOfDay, endOfDay, relativeTime } from '../../../shared/utils.js';
import { icon, illustration } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { tableStates, isOpenOrder } from '../../../shared/orders.js';
import { statusTag, emptyState } from '../../../shared/ui.js';
import { computeReport } from '../services/reports.js';
import { isLow } from '../services/inventory.js';
import { openInPos } from '../pos-bridge.js';
import { showReceiptDialog } from '../charge.js';

export default {
  title: 'Today',
  async render(ctx) {
    const snap = await db.snapshot(['invoices', 'payments', 'eventRegistrations', 'stockMovements', 'inventoryItems', 'tables', 'orders', 'kitchenTickets', 'syncQueue', 'customers']);
    const r = computeReport(snap, { from: startOfDay(), to: endOfDay() });
    const tables = snap.tables.filter((t) => t.active !== false);
    const states = tableStates(tables, snap.orders, snap.kitchenTickets);
    const busy = [...states.values()].filter((s) => s.status !== 'available').length;
    const kq = { new: 0, accepted: 0, preparing: 0, ready: 0 };
    for (const k of snap.kitchenTickets) if (k.status in kq) kq[k.status]++;
    const low = snap.inventoryItems.filter(isLow);
    const pending = snap.syncQueue.filter((q) => q.type === 'outbound' && (q.status === 'pending' || q.status === 'failed')).length;
    const openOrders = snap.orders.filter(isOpenOrder);
    const handoffs = openOrders.filter((o) => o.source === 'crm').length;
    const cust = new Map(snap.customers.map((c) => [c.id, c]));
    const recent = snap.invoices.slice().sort((a, b) => (b.paidAt || '').localeCompare(a.paidAt || '')).slice(0, 8);
    const last = recent.find((i) => i.status === 'paid');
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

    const quick = [
      ctx.can('pos') && { label: 'New bill', icon: 'cash', tone: 'peach', on: () => openInPos(ctx, { channel: 'takeaway' }) },
      ctx.can('tables') && { label: 'Table order', icon: 'table', tone: 'sage', on: () => ctx.navigate('tables') },
      { label: 'Kitchen display', icon: 'flame', tone: 'butter', href: '../kitchen/index.html' },
      ctx.can('customers') && { label: 'Customer lookup', icon: 'users', tone: 'lavender', on: () => ctx.navigate('customers') },
      ctx.can('pos') && ctx.canWriteRoute('pos') && { label: 'Scan a pass', icon: 'scan', tone: 'lavender', on: () => ctx.navigate('pos?scan=1') },
      ctx.canWriteRoute('inventory') && { label: 'Stock inward', icon: 'box', tone: 'sage', on: () => ctx.navigate('inventory?tab=items') },
      ctx.can('receipts') && last && { label: `Reprint ${last.invoiceNumber}`, icon: 'printer', tone: 'butter', on: () => showReceiptDialog(last.id, { reprint: true }) }
    ].filter(Boolean);

    const ledgerRow = (k, v, href, note = null) => h('li', null, h('a', { href }, h('span', { class: 'ledger-label' }, k), h('span', { class: 'ledger-dots', 'aria-hidden': 'true' }), h('span', { class: 'ledger-value' }, v)), note ? h('span', { class: 'ledger-note' }, note) : null);
    const canReports = ctx.can('reports');

    return h('div', { class: 'page' },
      h('header', { class: 'dash-hero' },
        h('div', null,
          h('p', { class: 'eyebrow' }, new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())),
          h('h1', { class: 'page-title', tabindex: '-1' }, `${hello}, ${ctx.user.name.split(' ')[0]}.`),
          h('p', { class: 'lede' }, openOrders.length ? `${openOrders.length} unpaid order${openOrders.length === 1 ? '' : 's'}${handoffs ? ` (${handoffs} from the CRM)` : ''}, ${kq.new + kq.accepted + kq.preparing} ticket${kq.new + kq.accepted + kq.preparing === 1 ? '' : 's'} cooking, ${kq.ready} ready to serve.` : 'No unpaid orders. The till is clear.')),
        illustration('cup', { size: 110 })),
      h('div', { class: 'quick-row', role: 'group', 'aria-label': 'Quick actions' }, quick.map((q) => q.href
        ? h('a', { class: `quick q-${q.tone}`, href: q.href, target: '_blank', rel: 'noopener' }, h('span', { class: 'quick-icon', 'aria-hidden': 'true' }, icon(q.icon, { size: 18 })), q.label)
        : h('button', { class: `quick q-${q.tone}`, type: 'button', onclick: q.on }, h('span', { class: 'quick-icon', 'aria-hidden': 'true' }, icon(q.icon, { size: 18 })), q.label))),
      h('div', { class: 'dash-top' },
        h('section', { class: 'ledger', 'aria-labelledby': 'today-ledger' },
          h('h2', { id: 'today-ledger' }, 'Today so far'),
          h('ul', null,
            ledgerRow('Net sales', formatMoney(r.net), canReports ? '#/reports' : '#/dashboard', r.refunds ? `after ${formatMoney(r.refunds)} refunds` : null),
            ledgerRow('Bills', String(r.bills), ctx.can('receipts') ? '#/receipts' : '#/dashboard', r.bills ? `average ${formatMoney(r.average)}` : null),
            ledgerRow('Active tables', `${busy} / ${tables.length}`, ctx.can('tables') ? '#/tables' : '#/dashboard'),
            ledgerRow('Kitchen queue', String(kq.new + kq.accepted + kq.preparing), '../kitchen/index.html', `${kq.new} new · ${kq.preparing + kq.accepted} cooking · ${kq.ready} ready`),
            ledgerRow('Low stock', String(low.length), ctx.can('inventory') ? '#/inventory?tab=low' : '#/dashboard', low.slice(0, 3).map((i) => i.name).join(', ') || null),
            ledgerRow('Waiting to sync', String(pending), ctx.can('sync') ? '#/sync' : '#/dashboard', navigator.onLine === false ? 'browser reports offline' : 'no backend — stays local')),
          h('p', { class: 'ledger-foot' }, 'Live from this browser’s data. Updates across tabs.')),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('cash', { size: 20 }), 'Payments today')),
          r.methods.length ? h('ul', { class: 'dept-list pad' }, r.methods.map((m) => h('li', null, h('span', null, `${label(m.method)}${m.method !== 'cash' ? ' (simulated)' : ''} · ${m.count}`), h('strong', null, formatMoney(m.net))))) : h('p', { class: 'pad hint' }, 'No payments yet today.'),
          h('div', { class: 'panel-head' }, h('h2', null, icon('chart', { size: 20 }), 'By department')),
          h('ul', { class: 'dept-list pad' }, [['cafe', 'Café'], ['grooming', 'Grooming'], ['gaming', 'Gaming'], ['membership', 'Memberships'], ['events', 'Events (website)']].map(([k, n]) => h('li', null, h('span', null, n), h('strong', null, formatMoney(r.departments[k] || 0))))))),
      h('div', { class: 'dash-grid' },
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('receipt', { size: 20 }), 'Recent transactions'), ctx.can('receipts') ? h('a', { class: 'more', href: '#/receipts' }, 'All receipts', icon('chevronRight', { size: 16 })) : null),
          recent.length ? h('ul', { class: 'feed' }, recent.map((i) => h('li', null,
            h('span', { class: 'feed-icon', 'aria-hidden': 'true' }, icon(i.status === 'refunded' ? 'refresh' : 'receipt', { size: 16 })),
            h('span', null, h('strong', null, `${i.invoiceNumber} · ${formatMoney(i.totalPaise)}`), h('span', { class: 'sub' }, `${cust.get(i.customerId)?.name || 'Walk-in'} · ${label(i.channel) || ''}`)),
            h('span', { class: 'feed-right' }, i.status === 'refunded' ? statusTag('refunded') : null, h('time', { datetime: i.paidAt, title: formatTime(i.paidAt) }, relativeTime(i.paidAt)))))) : emptyState({ title: 'No sales yet', text: 'Your first bill of the day will show here.', art: 'cup' })),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('table', { size: 20 }), 'Floor'), ctx.can('tables') ? h('a', { class: 'more', href: '#/tables' }, 'Tables', icon('chevronRight', { size: 16 })) : null),
          h('ul', { class: 'mini-tables' }, tables.map((t) => { const st = states.get(t.id); return h('li', { class: `mini-table st-${st.status}` }, h('strong', null, t.name), h('span', null, label(st.status)), st.order ? h('span', { class: 'mini-amt' }, formatMoney(st.order.totalPaise)) : null); }))),
        low.length ? h('section', { class: 'panel callout' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('alert', { size: 20 }), 'Running low')),
          h('ul', { class: 'mini-list pad' }, low.map((i) => h('li', null, h('span', null, i.name), h('span', { class: 'qty-low' }, `${i.quantity} ${i.unit} (reorder ${i.reorderLevel})`))))) : null));
  }
};
