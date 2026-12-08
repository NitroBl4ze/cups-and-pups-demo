/**
 * Point of sale. Categories & search (left) · products (centre) · cart (right) on large
 * screens; category chips + cart column on tablets; product grid + cart sheet on phones.
 * The cart is saved to IndexedDB on every change, so a refresh never loses a sale.
 */
import * as db from '../../../shared/db.js';
import { h, clear, uid, formatMoney, rupeesToPaise, formatPhone, formatDate } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { ENUMS, label } from '../../../shared/config.js';
import { computeBill, normalizeLine, validateDiscount, saveOrder, sendToKitchen, cancelOrder, isOpenOrder, ordersOnTable } from '../../../shared/orders.js';
import { gamingBalance, effectiveMembershipStatus } from '../../../shared/transactions.js';
import { lookupMembership, searchCustomers, quickAddCustomer } from '../../../shared/identity.js';
import { toast, toastError, modal, confirmDialog, promptDialog, withBusy, emptyState, segmented, field, formSubmit } from '../../../shared/ui.js';
import { loadCatalog, modifiersFor, imageUrl } from '../services/catalog.js';
import { loadCart, persistCart, flushCart, newCart, cartFromOrder } from '../services/cart.js';
import { openCharge, showReceiptDialog } from '../charge.js';

let inst = null;
const SOURCES = [{ value: 'cafe', label: 'Café', icon: 'cup' }, { value: 'grooming', label: 'Grooming', icon: 'scissors' }, { value: 'gaming', label: 'Gaming', icon: 'gamepad' }, { value: 'passes', label: 'Passes', icon: 'card' }];
const CAT_TONE = { coffee: 'peach', tea: 'sage', cold: 'lavender', snacks: 'butter', sandwiches: 'sage', desserts: 'peach', meals: 'butter', specials: 'lavender' };
const hours = (s) => `${Math.round((s / 3600) * 10) / 10} h`;

export default {
  title: 'Sell',
  onData: (msg) => inst?.onData(msg),
  async render(ctx) {
    inst = await createPos(ctx);
    ctx.onCleanup(() => { flushCart(); inst?.destroy(); inst = null; });
    return inst.el;
  }
};

async function createPos(ctx) {
  const { user } = ctx;
  const canSell = ctx.canWrite;
  const s = {
    cart: await loadCart(user), cat: null, tables: [], orders: [], tickets: [],
    source: 'cafe', category: 'all', query: '', sheet: false, customer: null, membership: null, mtype: null, changedElsewhere: null
  };

  async function loadData() {
    const [cat, snap] = await Promise.all([loadCatalog(), db.snapshot(['tables', 'orders'])]);
    s.cat = cat;
    s.tables = snap.tables.filter((t) => t.active !== false).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    s.orders = snap.orders;
    await loadPeople();
  }
  async function loadPeople() {
    s.customer = s.cart.customerId ? await db.get('customers', s.cart.customerId) : null;
    s.membership = s.cart.membershipId ? await db.get('memberships', s.cart.membershipId) : null;
    s.mtype = s.membership ? s.cat.membershipTypes.find((t) => t.key === s.membership.type) || null : null;
  }
  await loadData();

  /* ---------- cart mutations ---------- */

  function commit({ people = false } = {}) {
    try { s.cart.lines = s.cart.lines.map(normalizeLine); } catch (err) { toastError(err); }
    if (s.cart.orderId) s.cart.dirty = true;
    persistCart(user, s.cart);
    if (people) return loadPeople().then(() => { renderCart(); renderProducts(); });
    renderCart();
    return Promise.resolve();
  }
  function setCart(cart) {
    s.cart = cart;
    s.changedElsewhere = null;
    persistCart(user, s.cart);
    loadPeople().then(() => { renderCart(); renderProducts(); });
  }
  const bill = () => {
    try { return computeBill(s.cart.lines.map(normalizeLine), { discount: s.cart.discount, taxBps: s.cat.settings.taxBps, roundOff: s.cat.settings.roundOff }); } catch { return computeBill([], {}); }
  };

  function guardWrite() {
    if (!canSell) { toast('Your role can view the POS but not sell (demo permissions).', { type: 'info' }); return false; }
    return true;
  }

  function addMenu(m) {
    if (!guardWrite()) return;
    if (!m.available) { toast(`${m.name} is marked sold out.`, { type: 'info' }); return; }
    const same = s.cart.lines.find((l) => l.itemType === 'menuItem' && l.refId === m.id && !(l.modifiers || []).length && !l.note && !l.sentQty);
    if (same) { if (same.qty >= 99) return; same.qty += 1; } else {
      s.cart.lines.push({ lineId: uid('ln'), itemType: 'menuItem', refId: m.id, name: m.name, category: m.category, qty: 1, basePaise: m.pricePaise, modifiers: [], note: '', kitchen: m.kitchen !== false, sentQty: 0, meta: {} });
    }
    commit();
    pulse(m.id);
  }
  function addService(svc) {
    if (!guardWrite()) return;
    const same = s.cart.lines.find((l) => l.itemType === 'groomingService' && l.refId === svc.id);
    if (same) same.qty += 1; else s.cart.lines.push({ lineId: uid('ln'), itemType: 'groomingService', refId: svc.id, name: svc.name, qty: 1, basePaise: svc.pricePaise, modifiers: [], note: '', kitchen: false, meta: {} });
    commit();
    pulse(svc.id);
  }
  async function addPackage(pkg) {
    if (!guardWrite()) return;
    if (!s.membership) { toast('Gaming time goes onto a member’s pass — look up the pass first.', { type: 'info' }); const ok = await passDialog(); if (!ok) return; }
    if (effectiveMembershipStatus(s.membership) !== 'active') { toast('That pass isn’t active, so gaming time can’t be added. Renew it first.', { type: 'error' }); return; }
    let seconds = pkg.seconds; let price = pkg.pricePaise; let name = `${pkg.name} · ${hours(pkg.seconds || 0)}`;
    if (pkg.custom) {
      const v = await promptDialog({ title: 'Custom gaming hours', label: `Hours (1–50) at ${formatMoney(pkg.pricePerHourPaise || pkg.pricePaise)}/h`, confirmLabel: 'Add', value: '2' });
      if (v == null) return;
      const hrs = Math.round(Number(v));
      if (!(hrs >= 1 && hrs <= 50)) { toast('Enter whole hours between 1 and 50.', { type: 'error' }); return; }
      seconds = hrs * 3600; price = (pkg.pricePerHourPaise || pkg.pricePaise) * hrs; name = `Custom gaming · ${hrs} h`;
    }
    s.cart.lines.push({ lineId: uid('ln'), itemType: 'gamingPackage', refId: pkg.id, name: `${name} → ${s.membership.code}`, qty: 1, basePaise: price, modifiers: [], note: '', kitchen: false, meta: { membershipId: s.membership.id, seconds, code: s.membership.code } });
    commit();
  }
  async function addPass(type, mode) {
    if (!guardWrite()) return;
    if (s.cart.lines.some((l) => l.itemType === 'membership')) { toast('One pass per bill, please — charge this one first.', { type: 'info' }); return; }
    if (mode === 'new') {
      if (!s.customer) { toast('Choose who the pass is for.', { type: 'info' }); const ok = await customerDialog(); if (!ok) return; }
      s.cart.lines.push({ lineId: uid('ln'), itemType: 'membership', refId: type.key, name: `${type.name} pass (new)`, qty: 1, basePaise: type.pricePaise, modifiers: [], note: '', kitchen: false, meta: { mode: 'new', typeKey: type.key } });
    } else {
      if (s.membership.status === 'suspended') { toast('This pass is suspended — reactivate it in the CRM before renewing.', { type: 'error' }); return; }
      s.cart.lines.push({ lineId: uid('ln'), itemType: 'membership', refId: type.key, name: `Renew ${type.name} · ${s.membership.code}`, qty: 1, basePaise: type.pricePaise, modifiers: [], note: '', kitchen: false, meta: { mode: 'renew', typeKey: type.key, membershipId: s.membership.id, code: s.membership.code } });
    }
    commit();
  }

  function changeQty(line, d) {
    if (!guardWrite()) return;
    if (line.itemType === 'membership' || line.itemType === 'gamingPackage') {
      if (d < 0) removeLine(line); else toast('Add another package as a separate line.', { type: 'info' });
      return;
    }
    const next = line.qty + d;
    if (next < (line.sentQty || 0)) { toast(`${line.sentQty} already went to the kitchen. Cancel that ticket on the kitchen display to remove it.`, { type: 'error' }); return; }
    if (next > 99) return;
    if (next <= 0) { removeLine(line); return; }
    line.qty = next;
    commit();
  }
  function removeLine(line) {
    if (line.sentQty) { toast('This item already went to the kitchen — it can’t be removed here.', { type: 'error' }); return; }
    s.cart.lines = s.cart.lines.filter((l) => l !== line);
    commit();
  }

  /* ---------- dialogs ---------- */

  function lineDialog(line) {
    const mods = line.itemType === 'menuItem' ? modifiersFor(line.category, s.cat.settings) : [];
    return modal({
      title: line.name, size: 'sm',
      content: (close) => {
        const qty = field({ label: 'Quantity', name: 'qty', type: 'number', value: String(line.qty), min: String(Math.max(1, line.sentQty || 0)), max: '99', inputmode: 'numeric', hint: line.sentQty ? `${line.sentQty} already sent to the kitchen (can’t go lower).` : null });
        const note = field({ label: 'Note for the kitchen', name: 'note', value: line.note || '', maxlength: '200', placeholder: 'e.g. extra hot, no onions' });
        const sent = Boolean(line.sentQty);
        const form = h('form', null,
          mods.length ? h('fieldset', { class: 'field' }, h('legend', null, 'Options'),
            sent ? h('p', { class: 'hint' }, 'Options are locked once an item has gone to the kitchen — add a new line instead.') : null,
            h('div', { class: 'mod-list' }, mods.map((m) => h('label', { class: 'check mod' },
              h('input', { type: 'checkbox', name: 'mods', value: m.id, checked: (line.modifiers || []).some((x) => x.id === m.id), disabled: sent }),
              h('span', null, m.name), h('span', { class: 'mod-price' }, m.pricePaise ? `+${formatMoney(m.pricePaise)}` : 'free'))))) : null,
          qty.el, line.itemType === 'menuItem' ? note.el : null,
          h('div', { class: 'modal-actions' },
            h('button', { class: 'btn btn-danger', type: 'button', disabled: sent, onclick: () => { removeLine(line); close(); } }, icon('trash', { size: 16 }), 'Remove'),
            h('button', { class: 'btn btn-primary', type: 'submit' }, 'Update')));
        formSubmit(form, async (v) => {
          const n = Math.floor(Number(v.qty));
          if (!(n >= 1 && n <= 99)) throw Object.assign(new Error('Quantity must be 1–99.'), { fields: { qty: 'Quantity must be 1–99.' } });
          if (n < (line.sentQty || 0)) throw Object.assign(new Error('Too low.'), { fields: { qty: `At least ${line.sentQty} (already sent).` } });
          if (!sent && mods.length) {
            const ids = [...form.querySelectorAll('input[name=mods]:checked')].map((x) => x.value);
            line.modifiers = mods.filter((m) => ids.includes(m.id)).map((m) => ({ id: m.id, name: m.name, pricePaise: m.pricePaise }));
          }
          line.qty = n;
          if (line.itemType === 'menuItem' && !sent) line.note = String(v.note || '').trim().slice(0, 200);
          commit();
          close(true);
        });
        return form;
      }
    });
  }

  function discountDialog() {
    if (!guardWrite()) return;
    const b = bill();
    return modal({
      title: 'Discount', size: 'sm',
      content: (close) => {
        let type = s.cart.discount?.type || 'percent';
        const val = field({ label: 'Value', name: 'value', value: s.cart.discount ? (s.cart.discount.type === 'amount' ? String(s.cart.discount.value / 100) : String(s.cart.discount.value)) : '', inputmode: 'decimal', required: true, hint: `Subtotal ${formatMoney(b.subtotalPaise)}. Percent: up to 100 (2 decimals). Amount: rupees, up to the subtotal.` });
        const reason = field({ label: 'Reason', name: 'reason', value: s.cart.discount?.reason || '', required: true, maxlength: '120', placeholder: 'e.g. Staff meal, loyalty reward, service recovery' });
        const form = h('form', null,
          segmented({ name: 'dtype', label: 'Discount type', value: type, options: [{ value: 'percent', label: 'Percent %' }, { value: 'amount', label: 'Amount ₹' }], onChange: (v) => { type = v; } }),
          h('div', { style: { height: '.8rem' } }), val.el, reason.el,
          h('div', { class: 'modal-actions' },
            s.cart.discount ? h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { s.cart.discount = null; commit(); close(); } }, 'Remove discount') : null,
            h('button', { class: 'btn btn-primary', type: 'submit' }, 'Apply')));
        formSubmit(form, async (v) => {
          const raw = String(v.value).trim();
          const value = type === 'amount' ? rupeesToPaise(raw) : Number(raw);
          if (!Number.isFinite(value) || value <= 0) throw Object.assign(new Error('Enter a value above zero.'), { fields: { value: 'Enter a value above zero.' } });
          if (String(v.reason || '').trim().length < 3) throw Object.assign(new Error('Add a short reason.'), { fields: { reason: 'Add a short reason (3+ characters).' } });
          try { s.cart.discount = validateDiscount({ type, value, reason: v.reason }, b.subtotalPaise); } catch (err) { throw Object.assign(err, { fields: { value: err.message } }); }
          commit();
          close(true);
        });
        return form;
      }
    });
  }

  function customerDialog() {
    return modal({
      title: 'Customer', size: 'md',
      content: (close) => {
        const results = h('ul', { class: 'pick-list', 'aria-live': 'polite' });
        const q = h('input', { type: 'search', id: 'cust-q', placeholder: 'Name, phone or email', autocomplete: 'off', 'aria-label': 'Search customers' });
        async function run() {
          const list = await searchCustomers(q.value, { limit: 8 });
          clear(results).append(...(list.length ? list.map((c) => h('li', null, h('button', { class: 'pick', type: 'button', onclick: () => choose(c) },
            h('strong', null, c.name), h('span', null, [c.phone ? formatPhone(c.phone) : null, c.email].filter(Boolean).join(' · ') || 'No contact details'),
            c.membershipStatus === 'active' ? h('span', { class: 'tag tag-sage' }, 'Pass') : null))) : [h('li', { class: 'hint' }, q.value ? 'No match — add them below.' : 'No customers yet.')]));
        }
        async function choose(c) {
          s.cart.customerId = c.id;
          if (!s.cart.membershipId) {
            const ms = (await db.getAllByIndex('memberships', 'customerId', c.id)).filter((m) => effectiveMembershipStatus(m) === 'active');
            if (ms.length === 1) { s.cart.membershipId = ms[0].id; toast(`Attached ${c.name.split(' ')[0]}’s pass ${ms[0].code}.`, { type: 'info' }); }
          } else if (s.membership && s.membership.customerId !== c.id) {
            s.cart.membershipId = null;
            toast('Removed the pass — it belongs to someone else.', { type: 'info' });
          }
          await commit({ people: true });
          close(true);
        }
        q.addEventListener('input', run);
        const add = h('form', { class: 'quick-add' },
          h('h3', { class: 'h-small' }, 'New customer'),
          h('div', { class: 'form-grid' },
            field({ label: 'Name', name: 'name', required: true, maxlength: '80', autocomplete: 'off' }).el,
            field({ label: 'Mobile', name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'off', hint: '10-digit Indian mobile' }).el,
            field({ label: 'Email', name: 'email', type: 'email', autocomplete: 'off' }).el,
            h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consentWhatsapp' }), 'Agrees to WhatsApp updates')),
          h('div', { class: 'modal-actions start' }, h('button', { class: 'btn btn-sage', type: 'submit' }, icon('plus', { size: 16 }), 'Add customer')));
        let allowDup = false;
        formSubmit(add, async (v, { banner }) => {
          try {
            const c = await quickAddCustomer({ ...v, source: 'walk_in' }, user, { allowDuplicate: allowDup });
            toast(`${c.name} added to customers.`);
            await choose(c);
          } catch (err) {
            if (err.code === 'duplicate' && err.matches?.length) {
              banner.hidden = false;
              clear(banner).append(icon('alert', { size: 18 }), h('span', null, 'This looks like an existing customer. Use them, or add anyway if it’s really someone else:'),
                h('ul', null, err.matches.map(({ customer: m, on }) => h('li', null, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => choose(m) }, `Use ${m.name}${m.phone ? ` · ${formatPhone(m.phone)}` : ''} (same ${on})`)))),
                h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => { allowDup = true; add.requestSubmit(); } }, 'Add as a new person anyway'));
              throw Object.assign(new Error('dup'), { code: 'duplicate_handled' });
            }
            throw err;
          }
        });
        run();
        return h('div', null,
          h('div', { class: 'searchbox wide' }, icon('search', { size: 18 }), q), results,
          h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { s.cart.customerId = null; s.cart.membershipId = null; commit({ people: true }); close(true); } }, 'Walk-in (no customer)')),
          h('hr'), add);
      }
    });
  }

  function passDialog() {
    return modal({
      title: 'Membership pass', size: 'sm',
      content: (close) => {
        const out = h('div', { 'aria-live': 'polite' });
        const form = h('form', null,
          field({ label: 'Pass code', name: 'code', required: true, autocomplete: 'off', placeholder: 'CP-XXXX-XXXX or pass link', hint: 'Type it, paste a pass link, or use a USB/Bluetooth scanner that types into this box.' }).el,
          out,
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-primary', type: 'submit' }, icon('scan', { size: 18 }), 'Look up')));
        formSubmit(form, async (v) => {
          const r = await lookupMembership(v.code);
          clear(out);
          const msg = { invalid_format: 'That doesn’t look like a pass code (CP-XXXX-XXXX).', not_found: `No pass found for ${r.code}.`, suspended: `${r.code} is suspended — ask a manager.`, expired: `${r.code} expired on ${formatDate(r.membership?.expiresAt)}.` }[r.status];
          if (r.status === 'invalid_format' || r.status === 'not_found' || r.status === 'suspended') throw Object.assign(new Error(msg), { fields: { code: msg } });
          const attach = async () => {
            if (s.cart.customerId && s.cart.customerId !== r.customer?.id) toast(`Customer switched to ${r.customer?.name || 'the pass holder'}.`, { type: 'info' });
            s.cart.membershipId = r.membership.id;
            s.cart.customerId = r.customer?.id || null;
            await commit({ people: true });
            close(true);
          };
          if (r.status === 'expired') {
            out.append(h('p', { class: 'note' }, icon('alert', { size: 16 }), `${msg} You can attach it to sell a renewal.`), h('button', { class: 'btn btn-sage', type: 'button', onclick: attach }, 'Attach for renewal'));
            return;
          }
          await attach();
          toast(`${r.type?.name || 'Pass'} · ${r.customer?.name || ''} attached.`);
        });
        return form;
      }
    });
  }

  function heldDialog() {
    const held = s.orders.filter((o) => isOpenOrder(o) && o.held).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return modal({
      title: 'Held sales', size: 'md',
      content: (close) => held.length ? h('ul', { class: 'pick-list' }, held.map((o) => h('li', null, h('button', {
        class: 'pick', type: 'button',
        onclick: async () => {
          if (s.cart.lines.length && (!s.cart.orderId || s.cart.dirty) && !(await confirmDialog({ title: 'Replace the current sale?', message: 'The sale on screen isn’t saved. Resuming will clear it.', confirmLabel: 'Clear and resume', danger: true }))) return;
          setCart(cartFromOrder(o));
          close(true);
        }
      }, h('strong', null, `${o.orderNumber} · ${o.heldLabel || 'Held'}`), h('span', null, `${o.lines.length} line${o.lines.length === 1 ? '' : 's'} · ${formatMoney(o.totalPaise)} · ${label(o.channel)}`))))) : emptyState({ title: 'Nothing on hold', text: 'Use “Hold” to park a sale while a guest decides.', art: 'cup' })
    });
  }

  /* ---------- order actions ---------- */

  const cartForSave = () => ({ ...s.cart, lines: s.cart.lines.map(normalizeLine) });

  async function doHold(btn) {
    if (!guardWrite() || !s.cart.lines.length) return;
    const lbl = await promptDialog({ title: 'Hold this sale', label: 'Label (who or why)', placeholder: 'e.g. Riya — waiting for a friend', confirmLabel: 'Hold sale', required: false, value: s.cart.heldLabel || s.customer?.name || '' });
    if (lbl == null) return;
    await withBusy(btn, async () => {
      try {
        const o = await saveOrder({ ...cartForSave(), held: true, heldLabel: lbl || 'Held sale' }, user);
        toast(`${o.orderNumber} is on hold.`, { action: { label: 'Resume', onClick: () => setCart(cartFromOrder(o)) } });
        setCart(newCart());
      } catch (err) { toastError(err); }
    });
  }

  async function doSend(btn) {
    if (!guardWrite()) return;
    await withBusy(btn, async () => {
      try {
        const { order, ticket } = await sendToKitchen({ cart: cartForSave(), actor: user });
        toast(ticket ? `${ticket.kotNumber} sent to the kitchen.` : `${order.orderNumber} saved.`);
        if (order.tableId) setCart(newCart({ channel: s.cart.channel === 'qr' ? 'dine_in' : s.cart.channel }));
        else setCart(cartFromOrder(order));
      } catch (err) { toastError(err); }
    });
  }

  async function doCharge() {
    if (!guardWrite() || !s.cart.lines.length) return;
    let totalPaise;
    try { totalPaise = bill().totalPaise; s.cart.lines.map(normalizeLine); } catch (err) { toastError(err); return; }
    const res = await openCharge({ cart: cartForSave(), totalPaise, user, hasMembership: Boolean(s.cart.membershipId), title: s.cart.orderNumber ? `Charge ${s.cart.orderNumber}` : 'Charge' });
    if (!res) return;
    setCart(newCart({ channel: s.cart.channel === 'qr' ? 'dine_in' : s.cart.channel }));
    s.sheet = false;
    syncSheet();
    if (res.alreadyPaid) toast('This order was already paid — showing its receipt. Nothing was charged twice.', { type: 'info' });
    await showReceiptDialog(res.invoice.id, { changePaise: res.changePaise, afterSale: !res.alreadyPaid, reprint: res.alreadyPaid });
    el.querySelector('#pos-search')?.focus();
  }

  async function doNew() {
    if (s.cart.lines.length && (!s.cart.orderId || s.cart.dirty)) {
      const ok = await confirmDialog({ title: s.cart.orderId ? 'Discard your changes?' : 'Clear this sale?', message: s.cart.orderId ? `Unsaved changes to ${s.cart.orderNumber} will be lost. The saved order stays as it was.` : 'The items in the cart will be removed. Nothing has been charged.', confirmLabel: s.cart.orderId ? 'Discard changes' : 'Clear sale', danger: true });
      if (!ok) return;
    }
    setCart(newCart({ channel: s.cart.channel === 'qr' ? 'dine_in' : s.cart.channel }));
  }

  async function doCancelOrder() {
    if (!guardWrite() || !s.cart.orderId) return;
    const reason = await promptDialog({ title: `Cancel ${s.cart.orderNumber}?`, label: 'Reason (kept in the audit log)', confirmLabel: 'Cancel order' });
    if (!reason) return;
    try {
      await cancelOrder({ orderId: s.cart.orderId, reason, actor: user });
      toast(`${s.cart.orderNumber} cancelled. Open kitchen tickets were cancelled too.`);
      setCart(newCart());
    } catch (err) { toastError(err); }
  }

  /* ---------- rendering ---------- */

  const el = h('div', { class: 'pos' });
  const sideCats = h('nav', { class: 'pos-cats', 'aria-label': 'Categories' });
  const prodHead = h('div', { class: 'pos-prod-head' });
  const grid = h('div', { class: 'pos-grid', 'data-keep-scroll': 'grid' });
  const cartEl = h('aside', { class: 'pos-cart', 'aria-label': 'Current sale', id: 'pos-cart' });
  const cartBar = h('div', { class: 'pos-cartbar' });
  el.append(sideCats, h('section', { class: 'pos-products', 'aria-label': 'Products' }, prodHead, grid), cartEl, cartBar);

  const search = h('input', { type: 'search', id: 'pos-search', placeholder: 'Search the menu  ( / )', autocomplete: 'off', 'aria-label': 'Search products' });
  search.addEventListener('input', () => { s.query = search.value; renderProducts(); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = grid.querySelector('.tile:not([disabled])'); if (first) { e.preventDefault(); first.click(); search.select(); } }
  });

  function catsFor() {
    const present = new Set(s.cat.menu.filter((m) => !m.archived).map((m) => m.category));
    return [{ key: 'all', label: 'All' }, ...ENUMS.menuCategories.filter((c) => present.has(c)).map((c) => ({ key: c, label: label(c) }))];
  }

  function renderHead() {
    const cats = catsFor();
    const pick = (key) => { s.category = key; renderHead(); renderProducts(); };
    clear(sideCats).append(
      h('div', { class: 'searchbox' }, icon('search', { size: 18 }), search),
      s.source === 'cafe' ? h('ul', { class: 'cat-list' }, cats.map((c) => h('li', null, h('button', { class: `cat ${s.category === c.key ? 'is-on' : ''}`, type: 'button', 'aria-pressed': String(s.category === c.key), onclick: () => pick(c.key) }, c.key !== 'all' ? h('span', { class: `cat-dot tone-${CAT_TONE[c.key] || 'butter'}`, 'aria-hidden': 'true' }) : null, c.label)))) : null);
    clear(prodHead).append(
      segmented({ name: 'pos-source', label: 'What are you selling?', value: s.source, options: SOURCES, onChange: (v) => { s.source = v; s.category = 'all'; renderHead(); renderProducts(); } }),
      s.source === 'cafe' ? h('div', { class: 'cat-chips', role: 'group', 'aria-label': 'Categories' }, cats.map((c) => h('button', { class: `chip-cat ${s.category === c.key ? 'is-on' : ''}`, type: 'button', 'aria-pressed': String(s.category === c.key), onclick: () => pick(c.key) }, c.label))) : null,
      h('div', { class: 'searchbox pos-search-inline' }, icon('search', { size: 18 }), searchInline()));
  }
  let inlineSearch;
  function searchInline() {
    if (!inlineSearch) {
      inlineSearch = h('input', { type: 'search', id: 'pos-search-m', placeholder: 'Search the menu', autocomplete: 'off', 'aria-label': 'Search products' });
      inlineSearch.addEventListener('input', () => { s.query = inlineSearch.value; search.value = inlineSearch.value; renderProducts(); });
    }
    return inlineSearch;
  }

  function qtyInCart(type, id) { return s.cart.lines.filter((l) => l.itemType === type && l.refId === id).reduce((n, l) => n + l.qty, 0); }

  function tile({ id, name, sub, price, onClick, disabled = false, badge = null, img = null, tone = 'butter', type }) {
    const n = qtyInCart(type, id);
    return h('button', { class: `tile tone-${tone}`, type: 'button', disabled, dataset: { id }, onclick: onClick, 'aria-label': `${name}, ${formatMoney(price)}${disabled ? ', unavailable' : ''}${n ? `, ${n} in cart` : ''}` },
      img ? h('img', { class: 'tile-img', src: img, alt: '' }) : h('span', { class: 'tile-art', 'aria-hidden': 'true' }, name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()),
      h('span', { class: 'tile-name' }, name),
      sub ? h('span', { class: 'tile-sub' }, sub) : null,
      h('span', { class: 'tile-price' }, formatMoney(price)),
      badge ? h('span', { class: 'tile-badge' }, badge) : null,
      n ? h('span', { class: 'tile-count', 'aria-hidden': 'true' }, String(n)) : null);
  }

  function renderProducts() {
    const q = s.query.trim().toLowerCase();
    const match = (txt) => !q || txt.toLowerCase().includes(q);
    let tiles = [];
    if (s.source === 'cafe') {
      const items = s.cat.menu.filter((m) => !m.archived && (s.category === 'all' || m.category === s.category) && match(`${m.name} ${m.description || ''} ${label(m.category)}`));
      tiles = items.map((m) => tile({ type: 'menuItem', id: m.id, name: m.name, sub: m.vegetarian === false ? 'Non-veg' : null, price: m.pricePaise, disabled: !m.available, badge: m.available ? null : 'Sold out', img: imageUrl(m.image), tone: CAT_TONE[m.category], onClick: () => addMenu(m) }));
    } else if (s.source === 'grooming') {
      tiles = s.cat.services.filter((x) => match(x.name)).map((x) => tile({ type: 'groomingService', id: x.id, name: x.name, sub: `${x.durationMin} min`, price: x.pricePaise, tone: 'sage', onClick: () => addService(x) }));
    } else if (s.source === 'gaming') {
      tiles = s.cat.packages.filter((x) => match(x.name)).map((x) => tile({ type: 'gamingPackage', id: x.id, name: x.name, sub: x.custom ? 'Choose hours' : hours(x.seconds), price: x.custom ? (x.pricePerHourPaise || x.pricePaise) : x.pricePaise, badge: x.custom ? 'per hour' : null, tone: 'lavender', onClick: () => addPackage(x) }));
    } else {
      tiles = s.cat.membershipTypes.filter((t) => match(t.name)).map((t) => tile({ type: 'membership', id: t.key, name: `${t.name}`, sub: t.perk, price: t.pricePaise, tone: t.accent || 'peach', badge: 'New pass', onClick: () => addPass(t, 'new') }));
      if (s.membership && s.mtype) tiles.unshift(tile({ type: 'membership-renew', id: `renew-${s.membership.id}`, name: `Renew ${s.mtype.name}`, sub: `${s.membership.code} · until ${formatDate(s.membership.expiresAt)}`, price: s.mtype.pricePaise, tone: 'butter', badge: 'Renewal', onClick: () => addPass(s.mtype, 'renew') }));
    }
    const note = s.source === 'gaming' ? h('p', { class: 'note pos-note' }, icon('info', { size: 16 }), s.membership ? `Hours go onto ${s.membership.code} (${hours(gamingBalance(s.membership).available)} left) when the bill is paid.` : 'Gaming time is credited to a member’s pass when paid — attach a pass first.')
      : s.source === 'passes' ? h('p', { class: 'note pos-note' }, icon('info', { size: 16 }), 'The pass is issued (or renewed) in the CRM records the moment the bill is paid — once only, even if Charge is tapped twice.')
        : s.source === 'grooming' ? h('p', { class: 'note pos-note' }, icon('info', { size: 16 }), 'Booked appointments arrive from the CRM as handoffs under Orders. Use this for walk-in add-ons.') : null;
    clear(grid).append(note || '', ...(tiles.length ? tiles : [emptyState({ title: q ? 'Nothing matches that search' : 'Nothing here yet', text: q ? 'Try another word, or clear the search.' : 'Add items in Menu.', art: 'cup' })]));
  }

  function pulse(id) {
    renderProducts();
    const again = grid.querySelector(`[data-id="${CSS.escape(id)}"]`);
    again?.classList.add('is-added');
    setTimeout(() => again?.classList.remove('is-added'), 300);
    if (document.activeElement === document.body) again?.focus({ preventScroll: true });
  }

  function tableOptions() {
    const busy = new Set();
    for (const t of s.tables) {
      const held = ordersOnTable(s.orders, t.id).filter((o) => o.id !== s.cart.orderId);
      if (held.length) busy.add(t.id);
    }
    return [h('option', { value: '' }, 'Choose table…'), ...s.tables.map((t) => h('option', { value: t.id, selected: t.id === s.cart.tableId, disabled: busy.has(t.id) && t.id !== s.cart.tableId }, `${t.name}${busy.has(t.id) ? ' — busy' : ''}`))];
  }

  function renderCart() {
    const b = bill();
    const lines = s.cart.lines;
    const count = lines.reduce((n, l) => n + l.qty, 0);
    const unsentKitchen = lines.some((l) => l.kitchen && l.qty > (l.sentQty || 0));
    const isQr = s.cart.channel === 'qr';
    const head = h('div', { class: 'cart-head' },
      h('div', { class: 'cart-title' },
        h('h2', null, s.cart.orderNumber ? s.cart.orderNumber : 'New sale'),
        s.cart.orderId ? h('span', { class: 'tag tag-lavender' }, s.cart.dirty ? 'Editing · unsaved' : 'Saved order') : null,
        h('button', { class: 'btn btn-ghost btn-sm cart-close', type: 'button', onclick: () => { s.sheet = false; syncSheet(); }, 'aria-label': 'Close cart' }, icon('chevronDown', { size: 18 }))),
      h('div', { class: 'cart-tools' },
        isQr ? h('span', { class: 'tag tag-peach' }, icon('qr', { size: 14 }), 'Table QR order')
          : segmented({ name: 'pos-channel', label: 'Order type', value: s.cart.channel, options: [{ value: 'takeaway', label: 'Takeaway' }, { value: 'dine_in', label: 'Dine-in' }], onChange: (v) => { if (!guardWrite()) return; s.cart.channel = v; if (v !== 'dine_in') s.cart.tableId = null; commit(); } }),
        s.cart.channel === 'dine_in' || isQr ? h('select', { class: 'table-pick', 'aria-label': 'Table', disabled: isQr, onchange: (e) => { s.cart.tableId = e.target.value || null; commit(); } }, tableOptions()) : null,
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: heldDialog }, icon('hold', { size: 16 }), `Held (${s.orders.filter((o) => isOpenOrder(o) && o.held).length})`)),
      h('div', { class: 'cart-people' },
        h('button', { class: `person-chip ${s.customer ? 'is-set' : ''}`, type: 'button', onclick: () => guardWrite() && customerDialog() }, icon('user', { size: 16 }),
          s.customer ? h('span', null, h('strong', null, s.customer.name), s.customer.phone ? h('span', null, formatPhone(s.customer.phone)) : null) : h('span', null, s.cart.guestName ? `Guest: ${s.cart.guestName}` : 'Walk-in · add customer')),
        h('button', { class: `person-chip ${s.membership ? 'is-set' : ''}`, type: 'button', onclick: () => guardWrite() && passDialog() }, icon('scan', { size: 16 }),
          s.membership ? h('span', null, h('strong', null, `${s.mtype?.name || 'Pass'} · ${s.membership.code}`), h('span', null, `${effectiveMembershipStatus(s.membership) === 'active' ? `${s.membership.stamps || 0}/${s.mtype?.stampGoal || 10} stamps · ${hours(gamingBalance(s.membership).available)} gaming` : label(effectiveMembershipStatus(s.membership))}`)) : h('span', null, 'Scan pass')),
        s.membership ? h('button', { class: 'btn btn-ghost btn-sm btn-icon', type: 'button', 'aria-label': 'Remove pass', onclick: () => { if (s.cart.lines.some((l) => l.meta?.membershipId === s.membership.id)) { toast('Remove the gaming/renewal lines for this pass first.', { type: 'error' }); return; } s.cart.membershipId = null; commit({ people: true }); } }, icon('x', { size: 14 })) : null));

    const conflict = s.changedElsewhere ? h('div', { class: 'cart-conflict', role: 'alert' }, icon('alert', { size: 16 }),
      h('span', null, s.changedElsewhere),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: reloadFromOrder }, 'Load latest')) : null;

    const list = lines.length ? h('ul', { class: 'cart-lines', 'data-keep-scroll': 'cart' }, lines.map((l) => {
      let total = 0; try { total = normalizeLine(l).totalPaise; } catch { /* invalid */ }
      return h('li', { class: 'cart-line' },
        h('button', { class: 'cl-main', type: 'button', onclick: () => lineDialog(l), 'aria-label': `${l.name}, ${l.qty} — edit options, note or quantity` },
          h('span', { class: 'cl-name' }, l.name),
          (l.modifiers || []).length ? h('span', { class: 'cl-sub' }, l.modifiers.map((m) => m.name).join(', ')) : null,
          l.note ? h('span', { class: 'cl-sub' }, `“${l.note}”`) : null,
          l.sentQty ? h('span', { class: 'cl-sent' }, icon('flame', { size: 12 }), `${l.sentQty} sent`) : null),
        h('div', { class: 'qty', role: 'group', 'aria-label': `Quantity of ${l.name}` },
          h('button', { class: 'qty-btn', type: 'button', 'aria-label': `One less ${l.name}`, onclick: () => changeQty(l, -1) }, icon(l.qty === 1 && !l.sentQty ? 'trash' : 'minus', { size: 16 })),
          h('span', { class: 'qty-n', 'aria-live': 'polite' }, String(l.qty)),
          h('button', { class: 'qty-btn', type: 'button', 'aria-label': `One more ${l.name}`, onclick: () => changeQty(l, 1) }, icon('plus', { size: 16 }))),
        h('span', { class: 'cl-total' }, formatMoney(total)));
    })) : h('div', { class: 'cart-empty' }, emptyState({ title: 'The cart is empty', text: 'Tap a product to start. Enter in the search box adds the first match.', art: 'cup' }));

    const totals = h('dl', { class: 'cart-totals' },
      h('div', null, h('dt', null, `Subtotal · ${count} item${count === 1 ? '' : 's'}`), h('dd', null, formatMoney(b.subtotalPaise))),
      h('div', null, h('dt', null, h('button', { class: 'link-btn disc-btn', type: 'button', onclick: discountDialog, disabled: !lines.length }, icon('percent', { size: 14 }), s.cart.discount ? `Discount${s.cart.discount.type === 'percent' ? ` ${s.cart.discount.value}%` : ''}` : 'Add discount')), h('dd', null, b.discountPaise ? `− ${formatMoney(b.discountPaise)}` : '—')),
      h('div', null, h('dt', null, `${s.cat.settings.taxLabel || 'Tax'} ${(s.cat.settings.taxBps / 100).toFixed(2).replace(/\.?0+$/, '')}%`), h('dd', null, formatMoney(b.taxPaise))),
      b.roundOffPaise ? h('div', null, h('dt', null, 'Round off'), h('dd', null, `${b.roundOffPaise > 0 ? '+' : '−'} ${formatMoney(Math.abs(b.roundOffPaise))}`)) : null,
      h('div', { class: 'grand' }, h('dt', null, 'Total'), h('dd', null, formatMoney(b.totalPaise))));

    const actions = h('div', { class: 'cart-actions' },
      h('button', { class: 'btn', type: 'button', disabled: !lines.length || !canSell, onclick: (e) => doHold(e.currentTarget) }, icon('hold', { size: 18 }), 'Hold'),
      h('button', { class: 'btn btn-lavender', type: 'button', disabled: !unsentKitchen || !canSell, onclick: (e) => doSend(e.currentTarget), title: unsentKitchen ? 'Send new items to the kitchen' : 'Nothing new for the kitchen' }, icon('flame', { size: 18 }), 'Send to kitchen'),
      h('button', { class: 'btn btn-primary charge-btn', type: 'button', disabled: !lines.length || !canSell, onclick: doCharge }, icon('cash', { size: 20 }), `Charge ${formatMoney(b.totalPaise)}`),
      h('div', { class: 'cart-minor' },
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: doNew, disabled: !lines.length && !s.cart.orderId }, icon('plus', { size: 16 }), 'New sale'),
        s.cart.orderId ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: doCancelOrder }, icon('x', { size: 16 }), 'Cancel order') : null));

    clear(cartEl).append(head, conflict || '', list, totals, actions, canSell ? '' : h('p', { class: 'note note-readonly' }, icon('info', { size: 16 }), 'View only for your role.'));
    clear(cartBar).append(h('button', { class: 'btn btn-primary btn-block', type: 'button', 'aria-controls': 'pos-cart', 'aria-expanded': String(s.sheet), onclick: () => { s.sheet = true; syncSheet(); } },
      icon('receipt', { size: 18 }), count ? `Review order · ${count} item${count === 1 ? '' : 's'} · ${formatMoney(b.totalPaise)}` : 'Cart is empty'));
    syncSheet();
  }

  function syncSheet() {
    el.classList.toggle('sheet-open', s.sheet);
    document.body.classList.toggle('pos-sheet-lock', s.sheet);
  }

  async function reloadFromOrder() {
    const o = s.cart.orderId ? await db.get('orders', s.cart.orderId) : null;
    if (!o || !isOpenOrder(o)) { setCart(newCart()); return; }
    setCart(cartFromOrder(o));
    toast(`Loaded the latest ${o.orderNumber}.`, { type: 'info' });
  }

  /* ---------- live updates ---------- */

  async function onData(msg) {
    const st = msg.stores;
    const all = st.includes('*');
    if (all || st.some((x) => ['menuItems', 'settings', 'tables', 'groomingServices', 'gamingPackages', 'orders', 'memberships', 'customers'].includes(x))) {
      await loadData();
      if (s.cart.orderId && (all || st.includes('orders'))) {
        const o = s.orders.find((x) => x.id === s.cart.orderId);
        if (!o || !isOpenOrder(o)) {
          const num = s.cart.orderNumber || 'That order';
          s.changedElsewhere = `${num} was ${o?.status === 'paid' ? 'paid' : 'closed'} on another screen.`;
          if (!s.cart.dirty) { setCart(newCart()); toast(`${num} was ${o?.status === 'paid' ? 'paid' : 'closed'} elsewhere — started a new sale.`, { type: 'info' }); return; }
        } else if (o.updatedAt !== s.cart.baseUpdatedAt) {
          if (!s.cart.dirty) { setCart(cartFromOrder(o)); return; }
          s.changedElsewhere = `${o.orderNumber} changed on another screen (kitchen, table QR or another till).`;
        }
      }
      renderHead();
      renderProducts();
      renderCart();
    }
  }

  const onKey = (e) => {
    if (e.key === '/' && !e.target.closest('input, textarea, select, dialog')) { e.preventDefault(); (getComputedStyle(sideCats).display === 'none' ? inlineSearch : search)?.focus(); }
    if (e.key === 'Escape' && s.sheet && !document.querySelector('dialog[open]')) { s.sheet = false; syncSheet(); cartBar.querySelector('button')?.focus(); }
  };
  document.addEventListener('keydown', onKey);

  renderHead();
  renderProducts();
  renderCart();
  if (ctx.query.get('scan') === '1') setTimeout(() => passDialog(), 50);
  if (ctx.query.get('customer') === '1') setTimeout(() => customerDialog(), 50);

  return {
    el, onData,
    destroy() { document.removeEventListener('keydown', onKey); document.body.classList.remove('pos-sheet-lock'); }
  };
}

