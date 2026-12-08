/**
 * Guest lookup at the counter: one shared customer identity with the CRM. Search by name,
 * phone or email, see passes and recent bills, start a sale for them, or add someone new
 * (duplicate-checked; never silently merged).
 */
import * as db from '../../../shared/db.js';
import { h, clear, formatMoney, formatPhone, formatDate, formatDateTime } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { effectiveMembershipStatus, gamingBalance } from '../../../shared/transactions.js';
import { searchCustomers, quickAddCustomer, lookupMembership } from '../../../shared/identity.js';
import { pageHeader, statusTag, toast, modal, emptyState, field, formSubmit, readOnlyNote, interestTags } from '../../../shared/ui.js';
import { openInPos } from '../pos-bridge.js';

let ui = { q: '', selected: null };

export default {
  title: 'Guests',
  async render(ctx) {
    const can = ctx.canWrite;
    const list = h('ul', { class: 'guest-list', 'aria-live': 'polite' });
    const detail = h('div', { class: 'guest-detail' });
    const input = h('input', { type: 'search', id: 'guest-q', value: ui.q, placeholder: 'Name, mobile, email — or a pass code', autocomplete: 'off', 'aria-label': 'Search guests' });

    async function showDetail(c) {
      ui.selected = c.id;
      const [ms, invoices, types] = await Promise.all([db.getAllByIndex('memberships', 'customerId', c.id), db.getAllByIndex('invoices', 'customerId', c.id), db.get('settings', 'membershipTypes')]);
      const typeName = (k) => (types?.items || []).find((t) => t.key === k)?.name || k;
      for (const li of list.querySelectorAll('.pick')) li.classList.toggle('is-on', li.dataset.id === c.id);
      clear(detail).append(h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, c.name), interestTags(c.interests || [])),
        h('p', { class: 'pad' }, [c.phone ? formatPhone(c.phone) : null, c.email].filter(Boolean).join(' · ') || 'No contact details', h('span', { class: 'sub' }, `Customer since ${formatDate(c.registeredAt || c.createdAt)} · consent to WhatsApp: ${c.consent?.whatsapp ? 'yes' : 'no'}`)),
        h('h3', { class: 'h-small pad' }, 'Passes'),
        ms.length ? h('ul', { class: 'mini-list pad' }, ms.map((m) => h('li', null, h('span', null, h('strong', { class: 'mono' }, m.code), ` · ${typeName(m.type)}`, h('span', { class: 'sub' }, `${m.stamps || 0} stamps · ${Math.round(gamingBalance(m).available / 360) / 10} h gaming · until ${formatDate(m.expiresAt)}`)), statusTag(effectiveMembershipStatus(m))))) : h('p', { class: 'pad hint' }, 'No pass yet — sell one from the POS “Passes” tab.'),
        h('h3', { class: 'h-small pad' }, 'Recent bills'),
        invoices.length ? h('ul', { class: 'mini-list pad' }, invoices.sort((a, b) => (b.paidAt || '').localeCompare(a.paidAt || '')).slice(0, 6).map((i) => h('li', null, h('span', null, `${i.invoiceNumber} · ${formatDateTime(i.paidAt)}`), h('span', null, statusTag(i.status), ' ', formatMoney(i.totalPaise))))) : h('p', { class: 'pad hint' }, 'No bills yet.'),
        can && ctx.can('pos') ? h('div', { class: 'btn-row pad' },
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { const m = ms.find((x) => effectiveMembershipStatus(x) === 'active'); openInPos(ctx, { customerId: c.id, membershipId: m?.id || null }); } }, icon('cash', { size: 18 }), 'Start a sale for them')) : null));
    }

    async function run() {
      ui.q = input.value;
      const code = /^\s*cp[-\s]?[a-z0-9]{4}/i.test(ui.q) || /code=/i.test(ui.q) ? await lookupMembership(ui.q) : null;
      if (code && code.customer) { clear(list).append(h('li', null, h('button', { class: 'pick', type: 'button', dataset: { id: code.customer.id }, onclick: () => showDetail(code.customer) }, h('strong', null, code.customer.name), h('span', null, `Pass ${code.code} · ${code.status === 'ok' ? 'active' : code.status}`)))); showDetail(code.customer); return; }
      const found = await searchCustomers(ui.q, { limit: 20 });
      clear(list).append(...(found.length ? found.map((c) => h('li', null, h('button', { class: 'pick', type: 'button', dataset: { id: c.id }, onclick: () => showDetail(c) },
        h('strong', null, c.name), h('span', null, [c.phone ? formatPhone(c.phone) : null, c.email].filter(Boolean).join(' · ') || '—'), c.membershipStatus === 'active' ? h('span', { class: 'tag tag-sage' }, 'Pass') : null))) : [h('li', { class: 'hint pad' }, ui.q ? 'No match. Check the spelling or add them as new.' : 'No customers yet.')]));
      if (ui.selected) { const c = found.find((x) => x.id === ui.selected); if (c) showDetail(c); }
    }
    input.addEventListener('input', run);
    await run();
    if (!ui.selected) detail.append(emptyState({ title: 'Pick a guest', text: 'Search on the left. Customer records are shared with the CRM — one identity, no silent merges.', art: 'pup' }));

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Guests', title: 'Customer lookup', lede: 'Find a guest, check their pass, or add a new customer at the counter.', actions: can ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => addDialog(ctx, (c) => { ui.q = c.name; ui.selected = c.id; ctx.refresh(); }) }, icon('plus', { size: 18 }), 'New customer')] : [] }),
      can ? null : readOnlyNote(),
      h('div', { class: 'guest-layout' },
        h('section', { class: 'panel guest-search' }, h('div', { class: 'searchbox wide' }, icon('search', { size: 18 }), input), list),
        detail));
  }
};

function addDialog(ctx, done) {
  return modal({
    title: 'New customer', size: 'md',
    content: (close) => {
      let allowDup = false;
      const form = h('form', null,
        h('div', { class: 'form-grid' },
          field({ label: 'Name', name: 'name', required: true, maxlength: '80' }).el,
          field({ label: 'Mobile', name: 'phone', type: 'tel', inputmode: 'tel', hint: '10-digit Indian mobile' }).el,
          field({ label: 'Email', name: 'email', type: 'email' }).el,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consentWhatsapp' }), 'Agrees to WhatsApp updates')),
        h('p', { class: 'hint' }, 'Fictional demo data only. The record is created in the shared customer list the CRM uses.'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Add customer')));
      formSubmit(form, async (v, { banner }) => {
        try {
          const c = await quickAddCustomer({ ...v, source: 'walk_in' }, ctx.user, { allowDuplicate: allowDup });
          toast(`${c.name} added.`);
          close(true);
          done(c);
        } catch (err) {
          if (err.code === 'duplicate' && err.matches?.length) {
            banner.hidden = false;
            clear(banner).append(icon('alert', { size: 18 }), h('span', null, `Already in the system: ${err.matches.map((m) => `${m.customer.name} (same ${m.on})`).join(', ')}.`),
              h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { close(true); done(err.matches[0].customer); } }, `Open ${err.matches[0].customer.name}`),
              h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => { allowDup = true; form.requestSubmit(); } }, 'It’s a different person — add anyway'));
            throw Object.assign(new Error('dup'), { code: 'duplicate_handled' });
          }
          throw err;
        }
      });
      return form;
    }
  });
}
