/**
 * Billing settings (owner): tax rate & label, round-off, recipe deduction, receipt text,
 * modifiers (with optional stock use) and the table floor plan.
 */
import * as db from '../../../shared/db.js';
import { h, formatMoney, uid, rupeesToPaise } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { ENUMS, label } from '../../../shared/config.js';
import { getBillingSettings, tableStates } from '../../../shared/orders.js';
import { pageHeader, toast, toastError, modal, confirmDialog, tabs, field, formSubmit, readOnlyNote, dataTable, statusTag, emptyState, checkGroup } from '../../../shared/ui.js';
import { saveBillingSettings, saveTable } from '../services/catalog.js';
import { qrDialog } from './tables.js';

let ui = { tab: 'general' };

export default {
  title: 'Settings',
  async render(ctx) {
    if (ctx.query.get('tab')) ui.tab = ctx.query.get('tab');
    const [settings, snap] = await Promise.all([getBillingSettings(), db.snapshot(['tables', 'orders', 'kitchenTickets', 'inventoryItems'])]);
    const can = ctx.canWrite;

    const general = () => {
      const form = h('form', { class: 'panel settings-form' },
        h('div', { class: 'form-grid pad-all' },
          field({ label: 'Tax rate (%)', name: 'taxPct', value: String(settings.taxBps / 100), inputmode: 'decimal', required: true, disabled: !can, hint: 'Applied after discounts. Demo value — confirm with your accountant.' }).el,
          field({ label: 'Tax label', name: 'taxLabel', value: settings.taxLabel || 'GST', maxlength: '20', disabled: !can }).el,
          h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'roundOff', checked: settings.roundOff, disabled: !can }), h('span', { class: 'switch-track', 'aria-hidden': 'true' }), 'Round totals to the nearest rupee'),
          h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'recipeDeduction', checked: settings.recipeDeduction, disabled: !can }), h('span', { class: 'switch-track', 'aria-hidden': 'true' }), 'Deduct recipe ingredients from stock at checkout'),
          field({ label: 'Receipt header (address line)', name: 'receiptHeader', value: settings.receiptHeader || '', maxlength: '120', disabled: !can }).el,
          field({ label: 'GSTIN on receipts', name: 'gstin', value: settings.gstin || '', maxlength: '30', disabled: !can, hint: 'Demo value; never use a real business’s number.' }).el,
          h('div', { class: 'span-2' }, field({ label: 'Receipt footer', name: 'receiptFooter', value: settings.receiptFooter || '', maxlength: '160', disabled: !can }).el)),
        can ? h('div', { class: 'modal-actions pad-all' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save settings')) : null);
      if (can) {
        formSubmit(form, async (v) => {
          const pct = Number(String(v.taxPct).trim());
          if (!(pct >= 0 && pct <= 40) || Math.round(pct * 100) !== pct * 100) throw Object.assign(new Error('Enter a tax rate between 0 and 40 with at most 2 decimals.'), { fields: { taxPct: 'Between 0 and 40, at most 2 decimals.' } });
          await saveBillingSettings({ taxBps: Math.round(pct * 100), taxLabel: String(v.taxLabel || 'Tax').trim().slice(0, 20) || 'Tax', roundOff: Boolean(v.roundOff), recipeDeduction: Boolean(v.recipeDeduction), receiptHeader: String(v.receiptHeader || '').trim(), gstin: String(v.gstin || '').trim(), receiptFooter: String(v.receiptFooter || '').trim() }, ctx.user);
          toast('Settings saved. Open orders re-total when they are next saved; paid invoices never change.');
        });
      }
      return h('div', null, can ? null : readOnlyNote('Only the owner can change billing settings (demo permissions).'), form);
    };

    const modifiers = () => {
      const inv = new Map(snap.inventoryItems.map((i) => [i.id, i]));
      return h('div', null,
        can ? h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => modifierDialog(ctx, settings, null) }, icon('plus', { size: 18 }), 'Add modifier')) : readOnlyNote(),
        h('section', { class: 'panel' }, dataTable({
          caption: 'Modifiers', rows: settings.modifiers || [], empty: emptyState({ title: 'No modifiers', text: 'Add options like oat milk or an extra shot.', art: 'cup' }),
          columns: [
            { label: 'Modifier', render: (m) => h('strong', null, m.name) },
            { label: 'Price', render: (m) => (m.pricePaise ? `+${formatMoney(m.pricePaise)}` : 'Free') },
            { label: 'For', render: (m) => (m.categories || []).map(label).join(', ') },
            { label: 'Stock use', render: (m) => (m.recipe || []).map((r) => `${inv.get(r.itemId)?.name || '?'} ${r.qty}${inv.get(r.itemId)?.unit || ''}`).join(', ') || '—' },
            {
              label: '', className: 'actions-col', render: (m) => can ? h('span', { class: 'btn-row' },
                h('button', { class: 'btn btn-sm', type: 'button', onclick: () => modifierDialog(ctx, settings, m) }, icon('edit', { size: 16 }), 'Edit'),
                h('button', {
                  class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': `Remove ${m.name}`,
                  onclick: async () => {
                    if (!(await confirmDialog({ title: `Remove ${m.name}?`, message: 'It disappears from the POS and guest menu. Past orders keep their recorded options.', confirmLabel: 'Remove', danger: true }))) return;
                    try { await saveBillingSettings({ modifiers: settings.modifiers.filter((x) => x.id !== m.id) }, ctx.user); toast(`${m.name} removed.`); } catch (err) { toastError(err); }
                  }
                }, icon('trash', { size: 16 }))) : null
            }
          ]
        })));
    };

    const tablesTab = () => {
      const all = snap.tables.slice().sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      const states = tableStates(all, snap.orders, snap.kitchenTickets);
      return h('div', null,
        can ? h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => tableDialog(ctx, null) }, icon('plus', { size: 18 }), 'Add table')) : readOnlyNote(),
        h('section', { class: 'panel' }, dataTable({
          caption: 'Tables', rows: all, rowAttrs: (t) => ({ class: t.active === false ? 'is-archived' : '' }),
          columns: [
            { label: 'Table', render: (t) => h('span', null, h('strong', null, t.name), h('span', { class: 'sub mono' }, t.code)) },
            { label: 'Seats', render: (t) => String(t.seats) },
            { label: 'Zone', render: (t) => t.zone || '—' },
            { label: 'Now', render: (t) => (t.active === false ? h('span', { class: 'tag' }, 'Switched off') : statusTag(states.get(t.id).status)) },
            {
              label: '', className: 'actions-col', render: (t) => h('span', { class: 'btn-row' },
                h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => qrDialog(t) }, icon('qr', { size: 16 }), 'QR'),
                can ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => tableDialog(ctx, t) }, icon('edit', { size: 16 }), 'Edit') : null)
            }
          ]
        })),
        h('p', { class: 'hint' }, 'Table codes (TBL-001…) are permanent so printed QR tents keep working. Switch a table off instead of deleting it.'));
    };

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Settings', title: 'Billing settings', lede: 'Tax, receipts, modifiers and tables. Branding is shared and edited in the CRM.' }),
      tabs({ items: [{ id: 'general', label: 'Tax & receipts', icon: 'percent', render: general }, { id: 'modifiers', label: 'Modifiers', icon: 'tag', render: modifiers }, { id: 'tables', label: 'Tables', icon: 'table', render: tablesTab }], active: ui.tab, onChange: (id) => { ui.tab = id; ctx.refresh(); }, label: 'Settings sections' }));
  }
};

function modifierDialog(ctx, settings, mod) {
  return db.getAll('inventoryItems').then((inv) => modal({
    title: mod ? `Edit ${mod.name}` : 'New modifier', size: 'md',
    content: (close) => {
      const active = inv.filter((i) => !i.archived).sort((a, b) => a.name.localeCompare(b.name));
      const r0 = mod?.recipe?.[0] || {};
      const form = h('form', null,
        h('div', { class: 'form-grid' },
          field({ label: 'Name', name: 'name', value: mod?.name || '', required: true, maxlength: '40' }).el,
          field({ label: 'Extra price (₹)', name: 'price', value: mod ? String((mod.pricePaise || 0) / 100) : '0', inputmode: 'decimal', required: true }).el,
          h('div', { class: 'span-2' }, checkGroup({ legend: 'Offered for', name: 'categories', options: ENUMS.menuCategories, values: mod?.categories || [] })),
          field({ label: 'Uses stock item (optional)', name: 'itemId', type: 'select', value: r0.itemId || '', options: [{ value: '', label: 'None' }, ...active.map((i) => ({ value: i.id, label: `${i.name} (${i.unit})` }))] }).el,
          field({ label: 'Quantity per item', name: 'qty', type: 'number', min: '1', step: '1', value: r0.qty ? String(r0.qty) : '' }).el),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => {
        const errors = {};
        const name = String(v.name || '').trim();
        const pricePaise = rupeesToPaise(v.price);
        if (name.length < 2) errors.name = 'Enter a name.';
        if (!Number.isFinite(pricePaise)) errors.price = 'Enter a price (0 for free).';
        if (!(v.categories || []).length) errors.categories = 'Choose at least one category.';
        const qty = Math.round(Number(v.qty));
        if (v.itemId && !(qty > 0)) errors.qty = 'Enter a whole quantity above zero.';
        if ((settings.modifiers || []).some((m) => m.id !== mod?.id && m.name.toLowerCase() === name.toLowerCase())) errors.name = 'Another modifier has this name.';
        if (Object.keys(errors).length) throw Object.assign(new Error('Please fix the highlighted fields.'), { fields: errors });
        const rec = { id: mod?.id || uid('mod'), name, pricePaise, categories: v.categories, recipe: v.itemId ? [{ itemId: v.itemId, qty }] : [] };
        const list = (settings.modifiers || []).filter((m) => m.id !== rec.id);
        await saveBillingSettings({ modifiers: mod ? (settings.modifiers || []).map((m) => (m.id === rec.id ? rec : m)) : [...list, rec] }, ctx.user);
        toast(`${name} saved.`);
        close(true);
      });
      return form;
    }
  }));
}

function tableDialog(ctx, t) {
  return modal({
    title: t ? `Edit ${t.name}` : 'New table', size: 'sm',
    content: (close) => {
      const form = h('form', null,
        field({ label: 'Name', name: 'name', value: t?.name || '', required: true, maxlength: '40', placeholder: 'e.g. Table 09' }).el,
        field({ label: 'Seats', name: 'seats', type: 'number', min: '1', max: '20', step: '1', value: String(t?.seats || 4), required: true }).el,
        field({ label: 'Zone', name: 'zone', value: t?.zone || 'Café floor', maxlength: '40' }).el,
        t ? h('label', { class: 'switch' }, h('input', { type: 'checkbox', name: 'active', checked: t.active !== false }), h('span', { class: 'switch-track', 'aria-hidden': 'true' }), 'In use (switch off to hide from the floor plan)') : null,
        t ? h('p', { class: 'hint' }, `Code ${t.code} — permanent.`) : h('p', { class: 'hint' }, 'A permanent code (TBL-…) is assigned automatically.'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => {
        const saved = await saveTable({ id: t?.id, name: v.name, seats: v.seats, zone: v.zone, active: t ? Boolean(v.active) : true }, ctx.user);
        toast(`${saved.name} (${saved.code}) saved.`);
        close(true);
      });
      return form;
    }
  });
}
