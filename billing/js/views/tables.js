/**
 * Floor plan. Each table's status is derived from real orders and kitchen tickets
 * (ready > preparing > order pending > bill pending > occupied > available).
 * Table QR links point at /website/order.html?table=TBL-001 on this deployment's origin.
 */
import * as db from '../../../shared/db.js';
import { h, clear, formatMoney, formatTime, formatClock, formatDateTime } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { tableStates, isOpenOrder, moveOrderTable, setBillRequested, releaseTable, cancelOrder, getBillingSettings } from '../../../shared/orders.js';
import { qrSvg } from '../../../shared/qr.js';
import { printNode } from '../../../shared/print.js';
import { pageHeader, statusTag, modal, toast, toastError, confirmDialog, promptDialog, withBusy, emptyState, readOnlyNote } from '../../../shared/ui.js';
import { openInPos } from '../pos-bridge.js';
import { openCharge, showReceiptDialog } from '../charge.js';
import { preBillNode } from '../receipt.js';

export const tableUrl = (code) => new URL(`../website/order.html?table=${encodeURIComponent(code)}`, location.href).href;

export default {
  title: 'Tables',
  async render(ctx) {
    const snap = await db.snapshot(['tables', 'orders', 'kitchenTickets', 'customers', 'settings']);
    const tables = snap.tables.filter((t) => t.active !== false).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const states = tableStates(tables, snap.orders, snap.kitchenTickets);
    const custById = new Map(snap.customers.map((c) => [c.id, c]));
    const counts = {};
    for (const st of states.values()) counts[st.status] = (counts[st.status] || 0) + 1;

    const elapsed = [];
    const card = (t) => {
      const st = states.get(t.id);
      const o = st.order;
      const since = o ? new Date(o.createdAt).getTime() : null;
      const clock = h('span', { class: 'tc-clock' }, since ? formatClock((Date.now() - since) / 1000) : '');
      if (since) elapsed.push([clock, since]);
      const who = o ? (custById.get(o.customerId)?.name || o.guestName || (o.channel === 'qr' ? 'QR guest' : 'Walk-in')) : null;
      return h('li', null, h('button', { class: `table-card st-${st.status}`, type: 'button', onclick: () => tableDialog(ctx, t, snap), 'aria-label': `${t.name}, ${label(st.status)}${o ? `, ${formatMoney(o.totalPaise)}` : ''}` },
        h('span', { class: 'tc-top' }, h('strong', { class: 'tc-name' }, t.name), statusTag(st.status)),
        o ? h('span', { class: 'tc-body' },
          h('span', { class: 'tc-total' }, formatMoney(o.totalPaise)),
          h('span', { class: 'tc-meta' }, `${o.orderNumber} · ${who}`),
          h('span', { class: 'tc-meta' }, icon('clock', { size: 14 }), clock, o.status === 'paid' ? ' · paid, awaiting service' : '')) : h('span', { class: 'tc-body tc-free' }, `${t.seats} seats · ${t.zone || 'Café floor'}`),
        h('span', { class: 'tc-code' }, t.code)));
    };
    ctx.onTick((now) => { for (const [node, since] of elapsed) node.textContent = formatClock((now - since) / 1000); });

    const legend = h('ul', { class: 'legend', 'aria-label': 'Status summary' }, ['available', 'occupied', 'order_pending', 'preparing', 'ready', 'bill_pending'].map((k) => h('li', null, statusTag(k, `${label(k)} · ${counts[k] || 0}`))));
    return h('div', { class: 'page' },
      pageHeader({
        eyebrow: 'Floor', title: 'Tables', lede: 'Status comes from live orders and kitchen tickets. Tap a table to add items, move, bill or release it.',
        actions: [
          h('button', { class: 'btn', type: 'button', onclick: () => qrSheet(tables) }, icon('qr', { size: 18 }), 'All QR tents'),
          ctx.canWriteRoute('settings') ? h('a', { class: 'btn btn-ghost', href: '#/settings?tab=tables' }, icon('gear', { size: 18 }), 'Manage tables') : null
        ].filter(Boolean)
      }),
      ctx.canWrite ? null : readOnlyNote(),
      legend,
      tables.length ? h('ul', { class: 'table-grid' }, tables.map(card)) : emptyState({ title: 'No tables yet', text: 'Add tables under Settings → Tables.', art: 'cup' }));
  }
};

async function tableDialog(ctx, table, snap) {
  const tickets = snap.kitchenTickets;
  const st = tableStates([table], snap.orders, tickets).get(table.id);
  const o = st.order;
  const can = ctx.canWrite;
  const history = snap.orders.filter((x) => x.tableId === table.id && x.id !== o?.id && (x.status === 'paid' || x.status === 'cancelled'))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  const customer = o?.customerId ? snap.customers.find((c) => c.id === o.customerId) : null;
  return modal({
    title: `${table.name} · ${label(st.status)}`, size: 'lg', className: 'table-modal',
    content: (close) => {
      const act = (lbl, ic, fn, cls = 'btn') => h('button', { class: cls, type: 'button', disabled: !can, onclick: async (e) => { await withBusy(e.currentTarget, async () => { try { const r = await fn(); if (r !== false) close(true); } catch (err) { toastError(err); } }); } }, icon(ic, { size: 18 }), lbl);
      const body = h('div', { class: 'table-detail' });
      if (!o) {
        body.append(
          emptyState({ title: 'Table is free', text: `${table.seats} seats · ${table.zone || 'Café floor'}. Guests can also order themselves with the table’s QR code.`, art: 'cup' }),
          h('div', { class: 'btn-row center' },
            act('Start an order', 'plus', () => openInPos(ctx, { channel: 'dine_in', tableId: table.id }), 'btn btn-primary'),
            h('button', { class: 'btn', type: 'button', onclick: () => { close(); qrDialog(table); } }, icon('qr', { size: 18 }), 'Table QR & tent')));
      } else {
        const ts = tickets.filter((k) => k.orderId === o.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const open = isOpenOrder(o);
        body.append(
          h('div', { class: 'td-summary' },
            h('div', null, h('p', { class: 'eyebrow' }, `${o.orderNumber} · ${label(o.channel)}${o.source === 'website' ? ' (guest ordered)' : ''}`),
              h('p', { class: 'td-total' }, formatMoney(o.totalPaise)),
              h('p', { class: 'hint' }, `Opened ${formatTime(o.createdAt)} · ${customer ? customer.name : o.guestName ? `Guest: ${o.guestName}` : 'Walk-in'}${o.billRequested ? ' · bill requested' : ''}`)),
            h('div', { class: 'td-tickets' }, ts.length ? ts.map((k) => h('span', { class: 'kot-chip' }, `${k.kotNumber}`, statusTag(k.status))) : h('span', { class: 'hint' }, 'Nothing sent to the kitchen yet.'))),
          h('ul', { class: 'td-lines' }, o.lines.map((l) => h('li', null,
            h('span', null, `${l.qty} × ${l.name}`, (l.modifiers || []).length ? h('span', { class: 'sub' }, l.modifiers.map((m) => m.name).join(', ')) : null, l.note ? h('span', { class: 'sub' }, `“${l.note}”`) : null),
            h('span', { class: 'td-line-right' }, l.kitchen ? (l.sentQty >= l.qty ? h('span', { class: 'tag tag-lavender' }, 'sent') : h('span', { class: 'tag tag-butter' }, `${l.qty - (l.sentQty || 0)} not sent`)) : null, formatMoney(l.totalPaise))))),
          o.discountPaise ? h('p', { class: 'hint' }, `Discount ${formatMoney(o.discountPaise)} · ${o.discount?.reason || ''}`) : null,
          open ? h('div', { class: 'btn-row td-actions' },
            act('Charge', 'cash', async () => {
              close(true);
              const res = await openCharge({ orderId: o.id, totalPaise: o.totalPaise, user: ctx.user, hasMembership: Boolean(o.membershipId), title: `Charge ${table.name} · ${o.orderNumber}` });
              if (res) await showReceiptDialog(res.invoice.id, { changePaise: res.changePaise, afterSale: !res.alreadyPaid, reprint: res.alreadyPaid });
              return false;
            }, 'btn btn-primary'),
            act('Add items', 'plus', () => openInPos(ctx, o, { asOrder: true })),
            act(o.billRequested ? 'Undo bill request' : 'Request bill', 'receipt', async () => { await setBillRequested({ orderId: o.id, requested: !o.billRequested, actor: ctx.user }); toast(o.billRequested ? 'Bill request cleared.' : `${table.name} marked bill pending.`); }),
            h('button', { class: 'btn', type: 'button', onclick: async () => { const settings = await getBillingSettings(); await printNode(preBillNode(o, { settings, brand: await db.get('settings', 'brand'), table, customer }), { page: '80mm' }); } }, icon('printer', { size: 18 }), 'Print bill'),
            act('Move table', 'move', async () => { const moved = await moveDialog(ctx, o, table); return moved ? undefined : false; }),
            act('Cancel order', 'x', async () => {
              const reason = await promptDialog({ title: `Cancel ${o.orderNumber}?`, label: 'Reason (kept in the audit log)', confirmLabel: 'Cancel order' });
              if (!reason) return false;
              await cancelOrder({ orderId: o.id, reason, actor: ctx.user });
              toast(`${o.orderNumber} cancelled; ${table.name} is free.`);
              return undefined;
            }, 'btn btn-danger')) : h('div', { class: 'btn-row td-actions' },
            h('p', { class: 'hint' }, 'Paid. The table frees itself when every ticket is served, or release it now.'),
            act('Release table', 'check', async () => {
              if (!(await confirmDialog({ title: `Release ${table.name}?`, message: 'Use this when the guests have left. Kitchen tickets still open stay on the kitchen display.', confirmLabel: 'Release table' }))) return false;
              await releaseTable({ tableId: table.id, actor: ctx.user });
              toast(`${table.name} is available.`);
              return undefined;
            }, 'btn btn-sage'),
            o.invoiceId ? h('button', { class: 'btn', type: 'button', onclick: () => showReceiptDialog(o.invoiceId, { reprint: true }) }, icon('printer', { size: 18 }), 'Reprint receipt') : null));
      }
      body.append(h('details', { class: 'td-history' }, h('summary', null, `Earlier at this table (${history.length})`),
        history.length ? h('ul', { class: 'mini-list' }, history.map((x) => h('li', null, h('span', null, `${x.orderNumber} · ${formatDateTime(x.createdAt)}`), h('span', null, statusTag(x.status), ' ', formatMoney(x.totalPaise))))) : h('p', { class: 'hint' }, 'No earlier orders.')));
      if (o) body.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { close(); qrDialog(table); } }, icon('qr', { size: 16 }), 'Table QR & tent')));
      return body;
    }
  });
}

async function moveDialog(ctx, order, from) {
  const snap = await db.snapshot(['tables', 'orders', 'kitchenTickets']);
  const tables = snap.tables.filter((t) => t.active !== false && t.id !== from.id).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const states = tableStates(tables, snap.orders, snap.kitchenTickets);
  return modal({
    title: `Move ${order.orderNumber} from ${from.name}`, size: 'sm',
    content: (close) => h('div', null,
      h('p', { class: 'hint' }, 'Only free tables can take the order. Open kitchen tickets follow it.'),
      h('ul', { class: 'pick-list' }, tables.map((t) => {
        const free = states.get(t.id).status === 'available';
        return h('li', null, h('button', {
          class: 'pick', type: 'button', disabled: !free,
          onclick: async (e) => { await withBusy(e.currentTarget, async () => { try { await moveOrderTable({ orderId: order.id, tableId: t.id, actor: ctx.user }); toast(`${order.orderNumber} moved to ${t.name}.`); close(true); } catch (err) { toastError(err); } }); }
        }, h('strong', null, t.name), h('span', null, free ? `${t.seats} seats · free` : label(states.get(t.id).status))));
      })))
  });
}

/* ---------- QR codes & printable table tents ---------- */

function tentNode(table, brand) {
  const url = tableUrl(table.code);
  const svg = h('span', { class: 'tent-qr' }, qrSvg(url, { margin: 2, title: `QR code for ${table.name}` }));
  return h('article', { class: 'tent' },
    h('p', { class: 'tent-brand' }, brand?.name || 'Cups & Pups'),
    h('h2', { class: 'tent-table' }, table.name),
    svg,
    h('p', { class: 'tent-cta' }, 'Scan to see the menu & order from your table'),
    h('p', { class: 'tent-url' }, url),
    h('p', { class: 'tent-foot' }, 'Pay at the counter · Demo — fictional café'));
}

async function qrDialog(table) {
  const brand = await db.get('settings', 'brand');
  const url = tableUrl(table.code);
  return modal({
    title: `${table.name} · table QR`, size: 'md',
    content: () => h('div', { class: 'qr-view' },
      tentNode(table, brand),
      h('div', { class: 'field' }, h('label', { for: 'qr-url' }, 'Order link'), h('input', { id: 'qr-url', type: 'text', readonly: true, value: url, onfocus: (e) => e.target.select() })),
      h('p', { class: 'hint' }, location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'This link uses your local address — phones on other devices can’t open it. Deploy to a static host (HTTPS) for real table use. Orders only reach this browser profile (no backend).' : 'Orders placed from this link are saved in the browser that opens it. Without a backend, a guest’s phone can’t reach this till — see README (same-origin limitation).'),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { document.getElementById('qr-url')?.select(); toast('Copy blocked by the browser — the link is selected, press Ctrl+C.', { type: 'info' }); } } }, icon('copy', { size: 18 }), 'Copy link'),
        h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener' }, icon('external', { size: 18 }), 'Open preview'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => printNode(tentNode(table, brand), { page: 'a6' }) }, icon('printer', { size: 18 }), 'Print tent')))
  });
}

async function qrSheet(tables) {
  const brand = await db.get('settings', 'brand');
  const sheet = h('div', { class: 'tent-sheet' }, tables.map((t) => tentNode(t, brand)));
  return modal({
    title: 'Table QR tents', size: 'lg',
    content: () => h('div', null,
      h('p', { class: 'hint' }, `${tables.length} tables. Each code opens the guest ordering page for that table.`),
      h('div', { class: 'tent-preview' }, sheet),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => printNode(h('div', { class: 'tent-sheet' }, tables.map((t) => tentNode(t, brand))), { page: 'a4' }) }, icon('printer', { size: 18 }), 'Print all')))
  });
}

export { qrDialog };
