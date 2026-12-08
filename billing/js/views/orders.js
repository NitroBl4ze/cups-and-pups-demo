/**
 * Orders: everything not yet paid (held, in the kitchen, guest QR orders, CRM handoffs for
 * grooming / gaming / passes) plus history. Unpaid orders can be resumed, edited, charged
 * or cancelled (with a reason). Paid orders are never edited — refund the invoice instead.
 */
import * as db from '../../../shared/db.js';
import { h, formatMoney, formatTime, formatDateTime, relativeTime, startOfDay, matchesQuery } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { isOpenOrder, cancelOrder } from '../../../shared/orders.js';
import { pageHeader, statusTag, toast, toastError, promptDialog, emptyState, dataTable, searchBox, segmented, readOnlyNote, simLabel } from '../../../shared/ui.js';
import { openInPos } from '../pos-bridge.js';
import { openCharge, showReceiptDialog } from '../charge.js';

const VIEWS = [
  { value: 'open', label: 'Unpaid' }, { value: 'held', label: 'Held' }, { value: 'qr', label: 'Guest QR' },
  { value: 'crm', label: 'From CRM' }, { value: 'history', label: 'History' }
];
let ui = { view: 'open', q: '' };

export default {
  title: 'Orders',
  async render(ctx) {
    if (ctx.query.get('view')) ui.view = ctx.query.get('view');
    const snap = await db.snapshot(['orders', 'tables', 'customers', 'kitchenTickets', 'syncQueue']);
    const tables = new Map(snap.tables.map((t) => [t.id, t]));
    const cust = new Map(snap.customers.map((c) => [c.id, c]));
    const open = snap.orders.filter(isOpenOrder);
    const sets = {
      open, held: open.filter((o) => o.held), qr: open.filter((o) => o.source === 'website' || o.channel === 'qr'), crm: open.filter((o) => o.source === 'crm'),
      history: snap.orders.filter((o) => !isOpenOrder(o))
    };
    const counts = Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.length]));
    const who = (o) => cust.get(o.customerId)?.name || o.guestName || (o.channel === 'qr' ? 'QR guest' : 'Walk-in');
    let rows = sets[ui.view] || sets.open;
    if (ui.q) rows = rows.filter((o) => matchesQuery({ n: o.orderNumber, w: who(o), t: tables.get(o.tableId)?.name || '', i: o.lines.map((l) => l.name).join(' ') }, ui.q, ['n', 'w', 't', 'i']));
    rows = [...rows].sort((a, b) => (ui.view === 'history' ? b.updatedAt.localeCompare(a.updatedAt) : a.createdAt.localeCompare(b.createdAt)));
    if (ui.view === 'history') rows = rows.slice(0, 150);
    const can = ctx.canWrite && ctx.can('pos');

    const charge = async (o) => {
      const res = await openCharge({ orderId: o.id, totalPaise: o.totalPaise, user: ctx.user, hasMembership: Boolean(o.membershipId), title: `Charge ${o.orderNumber}` });
      if (res) await showReceiptDialog(res.invoice.id, { changePaise: res.changePaise, afterSale: !res.alreadyPaid, reprint: res.alreadyPaid });
    };
    const cancel = async (o) => {
      const reason = await promptDialog({ title: `Cancel ${o.orderNumber}?`, label: 'Reason (kept in the audit log)', confirmLabel: 'Cancel order' });
      if (!reason) return;
      try { await cancelOrder({ orderId: o.id, reason, actor: ctx.user }); toast(`${o.orderNumber} cancelled.`); } catch (err) { toastError(err); }
    };

    const columns = [
      { label: 'Order', render: (o) => h('span', null, h('strong', null, o.orderNumber), h('span', { class: 'sub' }, o.held ? `Held · ${o.heldLabel || ''}` : label(o.kind))) },
      { label: 'Where', render: (o) => h('span', null, o.tableId ? tables.get(o.tableId)?.name || 'Table' : label(o.channel), o.source === 'website' ? h('span', { class: 'sub' }, 'Ordered by guest') : o.source === 'crm' ? h('span', { class: 'sub' }, 'Handoff from CRM') : null) },
      { label: 'Customer', render: (o) => who(o) },
      { label: 'Items', render: (o) => h('span', { class: 'clamp' }, o.lines.map((l) => `${l.qty}× ${l.name}`).join(', ')) },
      { label: 'Total', className: 'nowrap', render: (o) => formatMoney(o.totalPaise) },
      { label: 'Status', render: (o) => h('span', null, statusTag(o.status), o.billRequested && isOpenOrder(o) ? h('span', { class: 'sub warn' }, 'Bill requested') : null, o.refunded ? h('span', { class: 'sub' }, 'Refunded') : null) },
      { label: ui.view === 'history' ? 'Updated' : 'Age', className: 'nowrap', render: (o) => ui.view === 'history' ? formatDateTime(o.paidAt || o.cancelledAt || o.updatedAt) : h('time', { datetime: o.createdAt, title: formatTime(o.createdAt) }, relativeTime(o.createdAt)) },
      {
        label: '', className: 'actions-col', render: (o) => {
          if (!isOpenOrder(o)) return o.invoiceId ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => showReceiptDialog(o.invoiceId, { reprint: true }) }, icon('receipt', { size: 16 }), 'Receipt') : (o.cancelledReason ? h('span', { class: 'hint' }, o.cancelledReason) : null);
          if (!can) return null;
          const editable = o.source !== 'crm';
          return h('span', { class: 'btn-row' },
            h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => charge(o) }, icon('cash', { size: 16 }), 'Charge'),
            editable ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openInPos(ctx, o, { asOrder: true }) }, icon(o.held ? 'play' : 'edit', { size: 16 }), o.held ? 'Resume' : 'Edit') : null,
            h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': `Cancel ${o.orderNumber}`, onclick: () => cancel(o) }, icon('x', { size: 16 })));
        }
      }
    ];
    const today = snap.orders.filter((o) => o.status === 'paid' && new Date(o.paidAt) >= startOfDay()).length;
    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Orders', title: 'Orders & handoffs', lede: `${counts.open} unpaid · ${today} paid today. CRM handoffs (grooming, gaming hours, passes) are charged here and fulfilled automatically when paid.`, actions: ctx.can('pos') ? [h('a', { class: 'btn btn-primary', href: '#/pos' }, icon('plus', { size: 18 }), 'New sale')] : [] }),
      can ? null : readOnlyNote(ctx.can('pos') ? undefined : 'View only for your role — the kitchen team uses the Kitchen display.'),
      h('div', { class: 'toolbar' },
        segmented({ name: 'orders-view', label: 'Show', value: ui.view, options: VIEWS.map((v) => ({ value: v.value, label: `${v.label} (${counts[v.value]})` })), onChange: (v) => { ui.view = v; ctx.refresh(); } }),
        searchBox({ id: 'orders-q', value: ui.q, placeholder: 'Order, guest, table or item', onInput: (v) => { ui.q = v; ctx.refresh(); } })),
      ui.view === 'crm' ? h('p', { class: 'note' }, icon('info', { size: 16 }), 'CRM handoffs are fixed-price bills created by CRM staff. Charge them here; non-cash methods are ', simLabel(), '.') : null,
      h('section', { class: 'panel' }, dataTable({
        columns, rows, caption: 'Orders',
        empty: emptyState({ title: ui.q ? 'No orders match' : ui.view === 'history' ? 'No history yet' : 'All caught up', text: ui.view === 'qr' ? 'Guest orders from table QR codes appear here and on the kitchen display.' : ui.view === 'crm' ? 'Grooming, gaming and pass sales sent from the CRM will appear here.' : 'New orders appear here as soon as they are saved.', art: 'cup' })
      })));
  }
};
