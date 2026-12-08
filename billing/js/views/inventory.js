/**
 * Inventory: items, stock movements (inward, outward, wastage, adjustment), a complete
 * ledger and low-stock alerts. Sales deduct recipes automatically at checkout; refunds can
 * return them. Quantities never go below zero.
 */
import * as db from '../../../shared/db.js';
import { h, formatMoney, formatDateTime, formatDate, matchesQuery } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { ENUMS, label } from '../../../shared/config.js';
import { pageHeader, toast, toastError, modal, confirmDialog, emptyState, dataTable, searchBox, readOnlyNote, field, formSubmit, tabs, segmented } from '../../../shared/ui.js';
import { isLow, saveItem, recordStock, setItemArchived } from '../services/inventory.js';

let ui = { tab: 'items', q: '', cat: 'all', ledgerItem: 'all', ledgerType: 'all', archived: false };
const KIND_LABEL = { inward: 'Inward (delivery)', outward: 'Outward (used / sent out)', wastage: 'Wastage', adjustment: 'Stock count adjustment' };

export default {
  title: 'Stock',
  async render(ctx) {
    if (ctx.query.get('tab')) ui.tab = ctx.query.get('tab');
    const [items, moves, users] = await Promise.all([db.getAll('inventoryItems'), db.getAll('stockMovements'), db.getAll('users')]);
    const byId = new Map(items.map((i) => [i.id, i]));
    const userById = new Map(users.map((u) => [u.id, u]));
    const can = ctx.canWrite;
    const low = items.filter(isLow);
    const qtyText = (it) => `${(it.quantity || 0).toLocaleString('en-IN')} ${it.unit}`;

    const itemsTab = () => {
      const rows = items.filter((i) => (ui.archived ? i.archived : !i.archived) && (ui.cat === 'all' || i.category === ui.cat) && matchesQuery(i, ui.q, ['name', 'sku', 'supplier']))
        .sort((a, b) => a.name.localeCompare(b.name));
      return h('div', null,
        h('div', { class: 'toolbar' },
          searchBox({ id: 'inv-q', value: ui.q, placeholder: 'Name, SKU or supplier', onInput: (v) => { ui.q = v; ctx.refresh(); } }),
          h('label', { class: 'filter' }, 'Category', h('select', { onchange: (e) => { ui.cat = e.target.value; ctx.refresh(); } }, [h('option', { value: 'all' }, 'All'), ...ENUMS.inventoryCategories.map((c) => h('option', { value: c, selected: c === ui.cat }, label(c)))])),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ui.archived, onchange: (e) => { ui.archived = e.target.checked; ctx.refresh(); } }), 'Show archived')),
        h('section', { class: 'panel' }, dataTable({
          caption: 'Inventory items', rows,
          rowAttrs: (i) => ({ class: i.archived ? 'is-archived' : isLow(i) ? 'is-low' : '' }),
          empty: emptyState({ title: ui.q ? 'No items match' : 'No stock items', text: 'Add ingredients, packaging and supplies to track them.', art: 'inbox' }),
          columns: [
            { label: 'Item', render: (i) => h('span', null, h('strong', null, i.name), h('span', { class: 'sub mono' }, i.sku)) },
            { label: 'Category', render: (i) => label(i.category) },
            { label: 'In stock', className: 'nowrap', render: (i) => h('span', { class: isLow(i) ? 'qty-low' : 'strong' }, qtyText(i), isLow(i) ? h('span', { class: 'sub' }, `Reorder at ${i.reorderLevel} ${i.unit}`) : null) },
            { label: 'Reorder', className: 'nowrap', render: (i) => `${i.reorderLevel} ${i.unit}` },
            { label: 'Unit cost', className: 'nowrap', render: (i) => (i.unitCostPaise ? `${formatMoney(i.unitCostPaise)}/${i.unit}` : '—') },
            { label: 'Supplier', render: (i) => i.supplier || '—' },
            { label: 'Updated', className: 'nowrap', render: (i) => formatDate(i.updatedAt) },
            {
              label: '', className: 'actions-col', render: (i) => h('span', { class: 'btn-row' },
                can && !i.archived ? h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: () => moveDialog(ctx, i, 'inward') }, icon('plus', { size: 16 }), 'Inward') : null,
                can && !i.archived ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => moveDialog(ctx, i, 'outward') }, icon('minus', { size: 16 }), 'Use / waste') : null,
                h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => { ui.tab = 'ledger'; ui.ledgerItem = i.id; ctx.refresh(); } }, icon('list', { size: 16 }), 'Ledger'),
                can ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': `Edit ${i.name}`, onclick: () => itemDialog(ctx, i) }, icon('edit', { size: 16 })) : null,
                can ? h('button', {
                  class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': `${i.archived ? 'Restore' : 'Archive'} ${i.name}`,
                  onclick: async () => {
                    if (!i.archived && !(await confirmDialog({ title: `Archive ${i.name}?`, message: 'It stops appearing in stock lists and recipes skip it. The ledger is kept. You can restore it later.', confirmLabel: 'Archive' }))) return;
                    try { await setItemArchived(i.id, !i.archived, ctx.user); toast(`${i.name} ${i.archived ? 'restored' : 'archived'}.`); } catch (err) { toastError(err); }
                  }
                }, icon(i.archived ? 'refresh' : 'archive', { size: 16 })) : null)
            }
          ]
        })));
    };

    const ledgerTab = () => {
      let rows = moves.filter((m) => (ui.ledgerItem === 'all' || m.itemId === ui.ledgerItem) && (ui.ledgerType === 'all' || (m.type || 'opening') === ui.ledgerType));
      rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const total = rows.length;
      rows = rows.slice(0, 300);
      return h('div', null,
        h('div', { class: 'toolbar' },
          h('label', { class: 'filter' }, 'Item', h('select', { id: 'ledger-item', onchange: (e) => { ui.ledgerItem = e.target.value; ctx.refresh(); } }, [h('option', { value: 'all' }, 'All items'), ...items.slice().sort((a, b) => a.name.localeCompare(b.name)).map((i) => h('option', { value: i.id, selected: i.id === ui.ledgerItem }, i.name))])),
          h('label', { class: 'filter' }, 'Type', h('select', { onchange: (e) => { ui.ledgerType = e.target.value; ctx.refresh(); } }, [h('option', { value: 'all' }, 'All types'), ...ENUMS.stockReasons.map((r) => h('option', { value: r, selected: r === ui.ledgerType }, label(r)))]))),
        h('p', { class: 'result-count' }, `${total} movement${total === 1 ? '' : 's'}${total > rows.length ? ` · latest ${rows.length} shown` : ''}. The ledger is append-only — corrections are new entries.`),
        h('section', { class: 'panel' }, dataTable({
          caption: 'Stock ledger', rows, empty: emptyState({ title: 'No movements', text: 'Deliveries, sales, wastage and counts appear here.', art: 'inbox' }),
          columns: [
            { label: 'When', className: 'nowrap', render: (m) => formatDateTime(m.createdAt) },
            { label: 'Item', render: (m) => byId.get(m.itemId)?.name || m.itemId },
            { label: 'Type', render: (m) => h('span', { class: `tag ${m.delta > 0 ? 'tag-sage' : m.type === 'wastage' ? 'tag-danger' : 'tag-butter'}` }, label(m.type || 'opening')) },
            { label: 'Change', className: 'nowrap', render: (m) => h('strong', { class: m.delta > 0 ? 'qty-in' : 'qty-out' }, `${m.delta > 0 ? '+' : '−'}${Math.abs(m.delta).toLocaleString('en-IN')} ${byId.get(m.itemId)?.unit || ''}`) },
            { label: 'Balance', className: 'nowrap', render: (m) => (m.balanceAfter != null ? `${m.balanceAfter.toLocaleString('en-IN')} ${byId.get(m.itemId)?.unit || ''}` : '—') },
            { label: 'Reason', render: (m) => m.reason || '—' },
            { label: 'By', render: (m) => userById.get(m.actorId)?.name?.split(' ')[0] || (m.type === 'sale' ? 'Checkout' : '—') }
          ]
        })));
    };

    const lowTab = () => h('section', { class: 'panel' }, low.length ? h('ul', { class: 'low-list' }, low.map((i) => h('li', null,
      h('span', null, h('strong', null, i.name), h('span', { class: 'sub' }, `${qtyText(i)} left · reorder at ${i.reorderLevel} ${i.unit}${i.supplier ? ` · ${i.supplier}` : ''}`)),
      h('meter', { min: '0', max: String(Math.max(1, i.reorderLevel * 2)), low: String(i.reorderLevel), optimum: String(i.reorderLevel * 2), value: String(i.quantity || 0), 'aria-label': `${i.name} stock level` }),
      can ? h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: () => moveDialog(ctx, i, 'inward') }, icon('plus', { size: 16 }), 'Record delivery') : null)))
      : emptyState({ title: 'Nothing is running low', text: 'Items at or below their reorder level appear here.', art: 'pup' }));

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Inventory', title: 'Stock', lede: 'Grams, millilitres and pieces. Every change is a ledger entry; stock can’t go below zero.', actions: can ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => itemDialog(ctx, null) }, icon('plus', { size: 18 }), 'Add item')] : [] }),
      can ? null : readOnlyNote(),
      low.length ? h('p', { class: 'note note-warn', role: 'status' }, icon('alert', { size: 16 }), `${low.length} item${low.length === 1 ? ' is' : 's are'} at or below the reorder level: ${low.map((i) => i.name).join(', ')}.`) : null,
      tabs({
        items: [
          { id: 'items', label: 'Items', icon: 'box', count: items.filter((i) => !i.archived).length, render: itemsTab },
          { id: 'ledger', label: 'Ledger', icon: 'list', render: ledgerTab },
          { id: 'low', label: 'Low stock', icon: 'alert', count: low.length, render: lowTab }
        ], active: ui.tab, onChange: (id) => { ui.tab = id; ctx.refresh(); }, label: 'Stock sections'
      }));
  }
};

function itemDialog(ctx, item) {
  return modal({
    title: item ? `Edit ${item.name}` : 'New stock item', size: 'md',
    content: (close) => {
      const form = h('form', null,
        h('div', { class: 'form-grid' },
          field({ label: 'Name', name: 'name', value: item?.name || '', required: true, maxlength: '80' }).el,
          field({ label: 'SKU', name: 'sku', value: item?.sku || '', required: true, maxlength: '24', autocapitalize: 'characters', hint: 'Letters, numbers, dashes' }).el,
          field({ label: 'Category', name: 'category', type: 'select', value: item?.category || 'ingredients', options: ENUMS.inventoryCategories, required: true }).el,
          item ? h('div', { class: 'field' }, h('span', { class: 'label' }, 'Unit'), h('p', { class: 'hint' }, `${label(item.unit)} — fixed once created so the ledger stays consistent.`))
            : field({ label: 'Unit', name: 'unit', type: 'select', value: 'g', options: [{ value: 'g', label: 'grams (g)' }, { value: 'ml', label: 'millilitres (ml)' }, { value: 'pcs', label: 'pieces (pcs)' }], required: true }).el,
          field({ label: 'Reorder level', name: 'reorderLevel', type: 'number', value: item ? String(item.reorderLevel) : '0', min: '0', step: '1', required: true }).el,
          field({ label: 'Unit cost (₹ per unit)', name: 'unitCost', value: item?.unitCostPaise ? String(item.unitCostPaise / 100) : '', inputmode: 'decimal', hint: 'Optional, e.g. 0.12 per gram' }).el,
          field({ label: 'Supplier', name: 'supplier', value: item?.supplier || '', maxlength: '80' }).el,
          item ? null : field({ label: 'Opening stock', name: 'openingQty', type: 'number', value: '0', min: '0', step: '1', hint: 'Recorded as an “opening” ledger entry' }).el),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, item ? 'Save' : 'Add item')));
      formSubmit(form, async (v) => {
        const saved = await saveItem({ ...v, id: item?.id }, ctx.user);
        toast(`${saved.name} ${item ? 'updated' : 'added'}.`);
        close(true);
      });
      return form;
    }
  });
}

function moveDialog(ctx, item, kind0) {
  return modal({
    title: `${item.name} · ${(item.quantity || 0).toLocaleString('en-IN')} ${item.unit} in stock`, size: 'md',
    content: (close) => {
      let kind = kind0;
      const body = h('div');
      const draw = () => {
        const form = h('form', null,
          segmented({ name: 'mv-kind', label: 'Movement type', value: kind, options: Object.keys(KIND_LABEL).map((k) => ({ value: k, label: KIND_LABEL[k].split(' (')[0] })), onChange: (v) => { kind = v; draw(); } }),
          h('p', { class: 'hint' }, KIND_LABEL[kind]),
          h('div', { class: 'form-grid' },
            kind === 'adjustment'
              ? field({ label: `Counted quantity (${item.unit})`, name: 'countedQty', type: 'number', min: '0', step: '1', required: true, hint: `System says ${item.quantity} ${item.unit}. The difference is recorded.` }).el
              : field({ label: `Quantity (${item.unit})`, name: 'qty', type: 'number', min: '1', step: '1', required: true }).el,
            kind === 'inward' ? field({ label: 'Unit cost (₹ per unit)', name: 'unitCost', inputmode: 'decimal', value: item.unitCostPaise ? String(item.unitCostPaise / 100) : '' }).el : null,
            kind === 'inward' ? field({ label: 'Supplier', name: 'supplier', value: item.supplier || '', maxlength: '80' }).el : null,
            h('div', { class: kind === 'inward' ? '' : 'span-2' }, field({ label: kind === 'inward' ? 'Note (optional)' : 'Reason', name: 'reason', required: kind !== 'inward', maxlength: '200', placeholder: kind === 'wastage' ? 'e.g. Milk past date' : kind === 'adjustment' ? 'e.g. Weekly count' : kind === 'outward' ? 'e.g. Staff meal, sent to grooming' : 'Invoice no. or note' }).el)),
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: `btn ${kind === 'wastage' ? 'btn-danger' : 'btn-primary'}`, type: 'submit' }, `Record ${label(kind).toLowerCase()}`)));
        formSubmit(form, async (v) => {
          const { item: after } = await recordStock({ itemId: item.id, kind, ...v }, ctx.user);
          toast(`${item.name}: now ${after.quantity.toLocaleString('en-IN')} ${item.unit}.`);
          close(true);
        });
        body.replaceChildren(form);
        form.querySelector('input[type=number]')?.focus();
      };
      draw();
      return body;
    }
  });
}

