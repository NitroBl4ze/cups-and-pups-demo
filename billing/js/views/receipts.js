/**
 * Receipts: every invoice, reprintable offline. Owners and managers can refund — a refund
 * adds negative payment records and (optionally) stock reversal movements; the original
 * invoice, payments and sale movements are never deleted.
 */
import * as db from '../../../shared/db.js';
import { h, formatMoney, formatDateTime, startOfDay, addDays, matchesQuery } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { label, REFUND_ROLES } from '../../../shared/config.js';
import { refundInvoice } from '../../../shared/orders.js';
import { pageHeader, statusTag, toast, modal, emptyState, dataTable, searchBox, segmented, formSubmit, field } from '../../../shared/ui.js';
import { showReceiptDialog } from '../charge.js';

let ui = { range: 'today', q: '' };

export default {
  title: 'Receipts',
  async render(ctx) {
    const snap = await db.snapshot(['invoices', 'payments', 'customers', 'tables', 'users']);
    const cust = new Map(snap.customers.map((c) => [c.id, c]));
    const tables = new Map(snap.tables.map((t) => [t.id, t]));
    const users = new Map(snap.users.map((u) => [u.id, u]));
    const payBy = new Map();
    for (const p of snap.payments) { if (!payBy.has(p.invoiceId)) payBy.set(p.invoiceId, []); payBy.get(p.invoiceId).push(p); }
    const from = ui.range === 'today' ? startOfDay() : ui.range === '7d' ? addDays(startOfDay(), -6) : null;
    let rows = snap.invoices.filter((i) => !from || new Date(i.paidAt || i.issuedAt) >= from);
    if (ui.q) rows = rows.filter((i) => matchesQuery({ a: i.invoiceNumber, b: i.orderNumber, c: cust.get(i.customerId)?.name || '', d: i.lines.map((l) => l.name).join(' ') }, ui.q, ['a', 'b', 'c', 'd']));
    rows.sort((a, b) => (b.paidAt || b.issuedAt).localeCompare(a.paidAt || a.issuedAt));
    const shown = rows.slice(0, 200);
    const canRefund = REFUND_ROLES.includes(ctx.user.role) && ctx.canWrite;

    const columns = [
      { label: 'Invoice', render: (i) => h('span', null, h('strong', null, i.invoiceNumber), h('span', { class: 'sub' }, i.orderNumber)) },
      { label: 'Time', className: 'nowrap', render: (i) => formatDateTime(i.paidAt || i.issuedAt) },
      { label: 'Where', render: (i) => (i.tableId ? tables.get(i.tableId)?.name : label(i.channel)) || '—' },
      { label: 'Customer', render: (i) => cust.get(i.customerId)?.name || 'Walk-in' },
      { label: 'Paid by', render: (i) => [...new Set((payBy.get(i.id) || []).filter((p) => p.status === 'captured').map((p) => label(p.method)))].join(' + ') || '—' },
      { label: 'Total', className: 'nowrap', render: (i) => h('strong', null, formatMoney(i.totalPaise)) },
      { label: 'Status', render: (i) => h('span', null, statusTag(i.status), i.status === 'refunded' ? h('span', { class: 'sub' }, i.refundReason) : null) },
      { label: 'Cashier', render: (i) => users.get(i.cashierId)?.name?.split(' ')[0] || '—' },
      {
        label: '', className: 'actions-col', render: (i) => h('span', { class: 'btn-row' },
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => showReceiptDialog(i.id, { reprint: true }) }, icon('printer', { size: 16 }), 'View / reprint'),
          canRefund && i.status === 'paid' ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => refundDialog(ctx, i) }, icon('refresh', { size: 16 }), 'Refund') : null)
      }
    ];
    const total = rows.filter((i) => i.status === 'paid').reduce((s, i) => s + i.totalPaise, 0);
    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Receipts', title: 'Receipts & refunds', lede: 'Every invoice stays on this device and can be reprinted offline. Refunds reverse — they never delete.' }),
      h('div', { class: 'toolbar' },
        segmented({ name: 'rc-range', label: 'Period', value: ui.range, options: [{ value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: 'all', label: 'All' }], onChange: (v) => { ui.range = v; ctx.refresh(); } }),
        searchBox({ id: 'rc-q', value: ui.q, placeholder: 'Invoice, order, customer or item', onInput: (v) => { ui.q = v; ctx.refresh(); } })),
      h('p', { class: 'result-count' }, `${rows.length} invoice${rows.length === 1 ? '' : 's'} · ${formatMoney(total)} paid${rows.length > shown.length ? ` · showing latest ${shown.length}` : ''}`),
      h('section', { class: 'panel' }, dataTable({ columns, rows: shown, caption: 'Invoices', empty: emptyState({ title: ui.q ? 'No receipts match' : 'No receipts in this period', text: 'Receipts appear here the moment a sale is charged.', art: 'inbox' }) })));
  }
};

function refundDialog(ctx, inv) {
  const hasPass = inv.lines.some((l) => l.itemType === 'membership');
  return modal({
    title: `Refund ${inv.invoiceNumber}`, size: 'sm',
    content: (close) => {
      const form = h('form', null,
        h('p', null, `Refunds ${formatMoney(inv.totalPaise)} to the original payment method${inv.lines.some((l) => l.itemType === 'gamingPackage') ? ' and removes the gaming hours (only if they are unused)' : ''}. The invoice is kept and marked refunded.`),
        hasPass ? h('p', { class: 'note' }, icon('alert', { size: 16 }), 'This invoice includes a membership pass. Pass reversals are handled in the CRM — the refund will be refused here.') : null,
        field({ label: 'Reason', name: 'reason', required: true, maxlength: '200', placeholder: 'e.g. Wrong order, customer complaint' }).el,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'restock', checked: true }), 'Return the recipe ingredients to stock (untick for wasted food)'),
        h('p', { class: 'hint' }, 'Non-cash refunds are recorded as simulated — no money is actually moved.'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Keep invoice'), h('button', { class: 'btn btn-danger', type: 'submit' }, 'Refund')));
      formSubmit(form, async (v) => {
        if (String(v.reason || '').trim().length < 3) throw Object.assign(new Error('Add a reason.'), { fields: { reason: 'Add a reason (3+ characters).' } });
        const r = await refundInvoice({ invoiceId: inv.id, reason: v.reason, actor: ctx.user, restock: Boolean(v.restock) });
        toast(r.alreadyRefunded ? 'Already refunded — nothing changed.' : `${inv.invoiceNumber} refunded${v.restock ? ' and stock returned' : ''}.`);
        close(true);
      });
      return form;
    }
  });
}
