/**
 * Menu management. The shared `menuItems` store feeds the POS, the kitchen display and the
 * website's table-ordering page, so edits appear everywhere (live across tabs).
 * Images are resized locally and stored as Blobs. Items are archived, never deleted.
 */
import * as db from '../../../shared/db.js';
import { h, clear, formatMoney, matchesQuery } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { ENUMS, label } from '../../../shared/config.js';
import { pageHeader, toast, toastError, modal, confirmDialog, emptyState, dataTable, searchBox, readOnlyNote, field, formSubmit } from '../../../shared/ui.js';
import { saveMenuItem, setAvailable, setArchived, processImage, imageUrl } from '../services/catalog.js';

let ui = { q: '', cat: 'all', show: 'active' };

export default {
  title: 'Menu',
  async render(ctx) {
    const [menu, inventory] = await Promise.all([db.getAll('menuItems'), db.getAll('inventoryItems')]);
    const invById = new Map(inventory.map((i) => [i.id, i]));
    let rows = menu.filter((m) => (ui.show === 'archived' ? m.archived : !m.archived) && (ui.cat === 'all' || m.category === ui.cat) && matchesQuery(m, ui.q, ['name', 'description']));
    rows.sort((a, b) => ENUMS.menuCategories.indexOf(a.category) - ENUMS.menuCategories.indexOf(b.category) || (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const can = ctx.canWrite;
    const thumb = (m) => imageUrl(m.image) ? h('img', { class: 'menu-thumb', src: imageUrl(m.image), alt: '' }) : h('span', { class: `menu-thumb tone-${m.category}`, 'aria-hidden': 'true' }, m.name.slice(0, 1));
    const columns = [
      { label: 'Item', render: (m) => h('span', { class: 'person' }, thumb(m), h('span', null, h('strong', null, m.name), h('span', { class: 'sub clamp' }, m.description || ''))) },
      { label: 'Category', render: (m) => label(m.category) },
      { label: 'Price', className: 'nowrap', render: (m) => formatMoney(m.pricePaise) },
      { label: 'Recipe', render: (m) => (m.recipe || []).length ? h('span', { class: 'sub' }, m.recipe.map((r) => `${invById.get(r.itemId)?.name || '?'} ${r.qty}${invById.get(r.itemId)?.unit || ''}`).join(', ')) : h('span', { class: 'hint' }, 'No stock deduction') },
      { label: 'Kitchen', render: (m) => (m.kitchen !== false ? 'Yes' : 'Counter') },
      {
        label: 'Available', render: (m) => m.archived ? h('span', { class: 'tag' }, 'Archived') : h('label', { class: 'switch' },
          h('input', { type: 'checkbox', checked: m.available, disabled: !can, 'aria-label': `${m.name} available`, onchange: async (e) => { try { await setAvailable(m.id, e.target.checked, ctx.user); toast(`${m.name} ${e.target.checked ? 'is back on' : 'marked sold out'}.`); } catch (err) { e.target.checked = !e.target.checked; toastError(err); } } }),
          h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', null, m.available ? 'On sale' : 'Sold out'))
      },
      {
        label: '', className: 'actions-col', render: (m) => can ? h('span', { class: 'btn-row' },
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => editDialog(ctx, m, inventory) }, icon('edit', { size: 16 }), 'Edit'),
          h('button', {
            class: 'btn btn-sm btn-ghost', type: 'button', 'aria-label': `${m.archived ? 'Restore' : 'Archive'} ${m.name}`,
            onclick: async () => {
              if (!m.archived && !(await confirmDialog({ title: `Archive ${m.name}?`, message: 'It disappears from the POS and the guest menu. Past orders and reports keep it. You can restore it any time.', confirmLabel: 'Archive' }))) return;
              try { await setArchived(m.id, !m.archived, ctx.user); toast(`${m.name} ${m.archived ? 'restored' : 'archived'}.`); } catch (err) { toastError(err); }
            }
          }, icon(m.archived ? 'refresh' : 'archive', { size: 16 }))) : null
      }
    ];
    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Menu', title: 'Menu', lede: 'One menu for the till, the kitchen and the guest QR page. Changes show up everywhere straight away.', actions: can ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => editDialog(ctx, null, inventory) }, icon('plus', { size: 18 }), 'Add item')] : [] }),
      can ? null : readOnlyNote(),
      h('div', { class: 'toolbar' },
        searchBox({ id: 'menu-q', value: ui.q, placeholder: 'Search the menu', onInput: (v) => { ui.q = v; ctx.refresh(); } }),
        h('label', { class: 'filter' }, 'Category', h('select', { onchange: (e) => { ui.cat = e.target.value; ctx.refresh(); } }, [h('option', { value: 'all' }, 'All'), ...ENUMS.menuCategories.map((c) => h('option', { value: c, selected: c === ui.cat }, label(c)))])),
        h('label', { class: 'filter' }, 'Show', h('select', { onchange: (e) => { ui.show = e.target.value; ctx.refresh(); } }, h('option', { value: 'active', selected: ui.show === 'active' }, 'Current menu'), h('option', { value: 'archived', selected: ui.show === 'archived' }, 'Archived')))),
      h('p', { class: 'result-count' }, `${rows.length} item${rows.length === 1 ? '' : 's'} · ${rows.filter((m) => !m.available && !m.archived).length} sold out`),
      h('section', { class: 'panel' }, dataTable({ columns, rows, caption: 'Menu items', rowAttrs: (m) => ({ class: m.archived ? 'is-archived' : '' }), empty: emptyState({ title: ui.q ? 'No items match' : 'Nothing here', text: ui.show === 'archived' ? 'Archived items appear here.' : 'Add your first menu item.', art: 'cup' }) })));
  }
};

function editDialog(ctx, item, inventory) {
  const active = inventory.filter((i) => !i.archived).sort((a, b) => a.name.localeCompare(b.name));
  return modal({
    title: item ? `Edit ${item.name}` : 'New menu item', size: 'lg',
    content: (close) => {
      let image = item?.image || null;
      let imageChanged = false;
      const preview = h('div', { class: 'img-preview' });
      const drawPreview = () => clear(preview).append(image ? h('img', { src: URL.createObjectURL(image), alt: 'Item photo preview' }) : h('span', { class: 'hint' }, 'No photo — the POS shows the item’s initials.'));
      drawPreview();
      const file = h('input', { type: 'file', id: 'menu-img', accept: 'image/png,image/jpeg,image/webp,image/gif' });
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        try { image = await processImage(f); imageChanged = true; drawPreview(); } catch (err) { toastError(err); file.value = ''; }
      });
      const recipe = h('div', { class: 'recipe-rows' });
      const addRow = (r = { itemId: '', qty: '' }) => {
        const sel = h('select', { 'aria-label': 'Ingredient', name: 'r-item' }, [h('option', { value: '' }, 'Choose ingredient…'), ...active.map((i) => h('option', { value: i.id, selected: i.id === r.itemId }, `${i.name} (${i.unit})`))]);
        const qty = h('input', { type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': 'Quantity per item', name: 'r-qty', value: r.qty });
        const row = h('div', { class: 'recipe-row' }, sel, qty, h('button', { class: 'btn btn-ghost btn-sm btn-icon', type: 'button', 'aria-label': 'Remove ingredient', onclick: () => row.remove() }, icon('x', { size: 16 })));
        recipe.append(row);
      };
      for (const r of item?.recipe || []) addRow(r);
      const form = h('form', null,
        h('div', { class: 'form-grid' },
          field({ label: 'Name', name: 'name', value: item?.name || '', required: true, maxlength: '80' }).el,
          field({ label: 'Category', name: 'category', type: 'select', value: item?.category || 'coffee', options: ENUMS.menuCategories, required: true }).el,
          field({ label: 'Price (₹, before tax)', name: 'price', value: item ? String(item.pricePaise / 100) : '', inputmode: 'decimal', required: true }).el,
          h('div', { class: 'field' }, h('span', { class: 'label' }, 'Flags'),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'available', checked: item ? item.available : true }), 'On sale now'),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'kitchen', checked: item ? item.kitchen !== false : true }), 'Goes to the kitchen (else served at the counter)'),
            h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'vegetarian', checked: item ? item.vegetarian !== false : true }), 'Vegetarian')),
          h('div', { class: 'span-2' }, field({ label: 'Description', name: 'description', type: 'textarea', value: item?.description || '', maxlength: '220', rows: 2 }).el),
          h('div', { class: 'field span-2' }, h('label', { for: 'menu-img' }, 'Photo (stored on this device)'), file, preview,
            image ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: (e) => { image = null; imageChanged = true; file.value = ''; drawPreview(); e.currentTarget.remove(); } }, 'Remove photo') : null),
          h('fieldset', { class: 'field span-2', dataset: { field: 'recipe' } }, h('legend', null, 'Recipe — deducted from stock on each sale'),
            h('span', { class: 'hint' }, 'Whole grams, millilitres or pieces per item. Leave empty for no deduction.'),
            recipe,
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => addRow() }, icon('plus', { size: 16 }), 'Add ingredient'),
            h('span', { class: 'error-text', role: 'alert' }))),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, item ? 'Save changes' : 'Add to menu')));
      formSubmit(form, async (v) => {
        const rows = [...recipe.querySelectorAll('.recipe-row')].map((r) => ({ itemId: r.querySelector('select').value, qty: r.querySelector('input').value })).filter((r) => r.itemId || r.qty);
        if (rows.some((r) => !r.itemId)) throw Object.assign(new Error('Choose an ingredient on every recipe row.'), { fields: { recipe: 'Choose an ingredient on every recipe row (or remove it).' } });
        const saved = await saveMenuItem({ id: item?.id, name: v.name, category: v.category, price: v.price, description: v.description, available: v.available, kitchen: v.kitchen, vegetarian: v.vegetarian, recipe: rows, image: imageChanged ? image : undefined }, ctx.user);
        toast(`${saved.name} ${item ? 'updated' : 'added to the menu'}.`);
        close(true);
      });
      return form;
    }
  });
}

