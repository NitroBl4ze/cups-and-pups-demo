/**
 * Billing handoffs — CRM-originated orders (grooming, gaming top-ups, membership fees)
 * waiting for the Billing module. Includes a clearly labelled stand-in to simulate
 * payment through the shared settleOrder() function until the billing UI consumes them.
 */
import * as db from '../../../shared/db.js';
import { h, formatDateTime, formatMoney } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import { settleOrder, cancelHandoff } from '../../../shared/transactions.js';
import { pageHeader, dataTable, statusTag, emptyState, toast, toastError, modal, segmented, simLabel, readOnlyNote, promptDialog, formSubmit } from '../ui.js';

const st = { status: 'open' };
const KIND = { grooming: 'Grooming', gaming_topup: 'Gaming top-up', membership: 'Membership fee', cafe: 'Café' };

function payDialog(order, actor) {
  return modal({
    title: `Simulate payment · ${order.orderNumber}`, size: 'sm',
    content: (close) => {
      const form = h('form', { novalidate: true },
        h('p', null, simLabel('Billing stand-in'), ' No money moves. This calls the shared ', h('code', null, 'settleOrder()'), ' function the Billing module uses: it issues an invoice, records a simulated captured payment and runs fulfilment (e.g. credits studio hours) exactly once.'),
        h('p', { class: 'big-stat' }, h('strong', null, formatMoney(order.totalPaise)), ` incl. ${formatMoney(order.taxPaise)} GST`),
        h('fieldset', { class: 'field' }, h('legend', null, 'Method'),
          h('div', { class: 'chip-row' }, ['upi', 'card', 'cash'].map((m, i) => h('label', { class: 'chip-check' }, h('input', { type: 'radio', name: 'method', value: m, checked: i === 0 }), h('span', null, label(m)))))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Mark paid (simulated)')));
      formSubmit(form, async (v) => {
        const r = await settleOrder({ orderId: order.id, method: v.method, actorId: actor.id });
        toast(r.alreadyPaid ? 'Already paid — nothing charged twice.' : `${r.invoice.invoiceNumber} issued (simulated payment).`);
        close(r);
      });
      return form;
    }
  });
}

export default {
  title: 'Billing handoffs',
  async render(ctx) {
    const [orders, customers] = await Promise.all([db.getAll('orders'), db.getAll('customers')]);
    const cust = new Map(customers.map((c) => [c.id, c]));
    const crm = orders.filter((o) => o.source === 'crm');
    const list = crm.filter((o) => st.status === 'all' || o.status === st.status).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const count = (s) => crm.filter((o) => o.status === s).length;
    const w = ctx.canWrite;
    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Venue', title: 'Billing handoffs', lede: 'Services the CRM has sent to Billing. Billing owns invoices, payments and financial reports.' }),
      w ? null : readOnlyNote(),
      h('div', { class: 'note' }, icon('info', { size: 16 }), h('div', null,
        h('p', null, 'Each handoff is an order in the shared ', h('code', null, 'orders'), ' store with status “awaiting billing”, plus a ', h('code', null, 'syncQueue'), ' entry targeted at Billing. Idempotency keys stop duplicates (e.g. completing the same groom twice).'),
        h('p', null, 'Until the Billing module’s counter screen is connected, owners and managers can use “Simulate payment” below — clearly a stand-in, not real payment authorisation.'))),
      h('div', { class: 'toolbar' }, segmented({ name: 'ho-status', label: 'Status', value: st.status, onChange: (v) => { st.status = v; ctx.refresh(); }, options: [
        { value: 'open', label: `Awaiting ${count('open')}` }, { value: 'paid', label: `Paid ${count('paid')}` }, { value: 'cancelled', label: `Cancelled ${count('cancelled')}` }, { value: 'all', label: `All ${crm.length}` }] })),
      dataTable({
        caption: 'CRM billing handoffs',
        columns: [
          { label: 'Order', render: (o) => h('span', null, h('strong', { class: 'mono' }, o.orderNumber), h('span', { class: 'sub' }, formatDateTime(o.createdAt))) },
          { label: 'Type', render: (o) => KIND[o.kind] || o.kind },
          { label: 'Customer', render: (o) => (o.customerId && ctx.can('customers') ? h('a', { href: `#/customers/${o.customerId}` }, cust.get(o.customerId)?.name || '—') : cust.get(o.customerId)?.name || '—') },
          { label: 'Items', render: (o) => o.lines.map((l) => l.name).join(', ') },
          { label: 'Total', render: (o) => h('span', { class: 'mono' }, formatMoney(o.totalPaise)) },
          { label: 'Status', render: (o) => h('span', null, statusTag(o.status), o.kind === 'gaming_topup' && o.status === 'paid' ? h('span', { class: 'sub' }, 'hours credited') : null) },
          { label: '', className: 'actions-col', render: (o) => (w && o.status === 'open' ? h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => payDialog(o, ctx.user) }, 'Simulate payment'),
            h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: async () => { const reason = await promptDialog({ title: `Cancel ${o.orderNumber}?`, label: 'Reason', confirmLabel: 'Cancel order' }); if (reason) { try { await cancelHandoff({ orderId: o.id, reason, actorId: ctx.user.id }); toast('Handoff cancelled.'); } catch (err) { toastError(err); } } } }, 'Cancel')) : null) }
        ],
        rows: list,
        empty: emptyState({ title: st.status === 'open' ? 'Nothing waiting for billing' : 'No orders here', text: 'Completing a groom, topping up studio time or issuing a pass creates a handoff.', art: 'cup' })
      }));
  }
};
