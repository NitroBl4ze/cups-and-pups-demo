/**
 * Shared UI primitives (used by /crm/, /billing/ and /kitchen/): toasts, native <dialog> modals, confirmations, form fields
 * with inline validation, busy buttons (duplicate-submit guard), tags, empty states.
 * All text goes through textContent via h().
 */
import { h, clear } from './utils.js';
import { icon, illustration } from './icons.js';
import { label } from './config.js';

/* ---------- toasts ---------- */

let toastRegion;
function region() {
  if (!toastRegion) {
    toastRegion = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastRegion);
  }
  return toastRegion;
}

export function toast(message, { type = 'success', action = null, timeout = 4200 } = {}) {
  const t = h('div', { class: `toast toast-${type}` },
    icon(type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check', { size: 18 }),
    h('span', { class: 'toast-text' }, message),
    action ? h('button', { class: 'btn btn-sm btn-ghost toast-action', type: 'button', onclick: () => { action.onClick(); t.remove(); } }, action.label) : null,
    h('button', { class: 'btn btn-sm btn-ghost btn-icon', type: 'button', 'aria-label': 'Dismiss', onclick: () => t.remove() }, icon('x', { size: 16 })));
  region().appendChild(t);
  if (timeout) setTimeout(() => t.remove(), action ? timeout + 3000 : timeout);
  return t;
}

export function toastError(err) {
  console.warn('[crm]', err);
  toast(err?.message || 'Something went wrong. Nothing was saved.', { type: 'error', timeout: 6500 });
}

/* ---------- dialogs ---------- */

let openDialogs = 0;
export const dialogOpen = () => openDialogs > 0;
const afterCloseQueue = [];
export function whenDialogsClosed(fn) {
  if (openDialogs === 0) fn(); else afterCloseQueue.push(fn);
}

/**
 * Opens a modal. `content(close)` returns the body. Resolves with the value
 * passed to close(value) (undefined on Esc/backdrop).
 */
export function modal({ title, content, size = 'md', className = '', describedBy = null }) {
  return new Promise((resolve) => {
    const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
    const dlg = h('dialog', { class: `modal modal-${size} ${className}`, 'aria-labelledby': titleId, 'aria-describedby': describedBy });
    let result;
    let finished = false;
    // Clean up and resolve exactly once. Called directly from close() as well as from the
    // dialog's 'close' event (Esc key): Chrome only dispatches that event during a rendering
    // step, which never happens while the tab is in the background — a cashier with the
    // kitchen display in front would otherwise be left without a receipt.
    const finish = () => {
      if (finished) return;
      finished = true;
      dlg.remove();
      openDialogs--;
      if (opener && opener.isConnected) opener.focus();
      resolve(result);
      if (openDialogs === 0) while (afterCloseQueue.length) afterCloseQueue.shift()();
    };
    const close = (value) => { result = value; if (dlg.open) dlg.close(); finish(); };
    const head = h('header', { class: 'modal-head' },
      h('h2', { id: titleId }, title),
      h('button', { class: 'btn btn-ghost btn-icon', type: 'button', 'aria-label': 'Close dialog', onclick: () => close(undefined) }, icon('x')));
    const body = h('div', { class: 'modal-body' });
    dlg.append(head, body);
    document.body.appendChild(dlg);
    openDialogs++;
    const opener = document.activeElement;
    dlg.addEventListener('close', finish);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(undefined); });
    Promise.resolve(content(close, dlg)).then((node) => {
      body.appendChild(node);
      dlg.showModal();
      const first = body.querySelector('[autofocus], input:not([type=hidden]):not([disabled]), select, textarea, button.btn-primary');
      if (first) first.focus();
    });
  });
}

export function confirmDialog({ title = 'Are you sure?', message, confirmLabel = 'Confirm', danger = false, requireText = null }) {
  return modal({
    title, size: 'sm',
    content: (close) => {
      const input = requireText ? h('input', { type: 'text', id: 'confirm-text', autocomplete: 'off', 'aria-describedby': 'confirm-hint' }) : null;
      const ok = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit', disabled: Boolean(requireText) }, confirmLabel);
      if (input) input.addEventListener('input', () => { ok.disabled = input.value.trim() !== requireText; });
      return h('form', { onsubmit: (e) => { e.preventDefault(); if (!ok.disabled) close(true); } },
        h('p', null, message),
        input ? h('div', { class: 'field' }, h('label', { for: 'confirm-text' }, `Type ${requireText} to confirm`), input, h('span', { class: 'hint', id: 'confirm-hint' }, 'This protects against accidental clicks.')) : null,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close(false) }, 'Cancel'), ok));
    }
  }).then((v) => v === true);
}

export function promptDialog({ title, label: lbl, placeholder = '', confirmLabel = 'Save', required = true, value = '' }) {
  return modal({
    title, size: 'sm',
    content: (close) => {
      const input = h('input', { type: 'text', id: 'prompt-input', placeholder, value, maxlength: '200' });
      const err = h('span', { class: 'error-text', role: 'alert' });
      return h('form', {
        onsubmit: (e) => {
          e.preventDefault();
          if (required && input.value.trim().length < 2) { err.textContent = 'Please write a short reason.'; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
          close(input.value.trim());
        }
      }, h('div', { class: 'field' }, h('label', { for: 'prompt-input' }, lbl), input, err),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, confirmLabel)));
    }
  });
}

/* ---------- forms ---------- */

let fieldSeq = 0;
/** field({ label, name, type, value, options, hint, required, ...attrs }) → { el, input } */
export function field({ label: lbl, name, type = 'text', value = '', options = null, hint = null, required = false, rows = 3, ...attrs }) {
  const id = attrs.id || `f-${name}-${++fieldSeq}`;
  delete attrs.id;
  let input;
  if (type === 'select') {
    input = h('select', { id, name, required, ...attrs },
      (options || []).map((o) => {
        const opt = typeof o === 'object' ? o : { value: o, label: label(o) };
        return h('option', { value: opt.value, selected: String(opt.value) === String(value), disabled: opt.disabled }, opt.label);
      }));
  } else if (type === 'textarea') {
    input = h('textarea', { id, name, rows: String(rows), required, ...attrs });
    input.value = value || '';
  } else {
    input = h('input', { id, name, type, value: value ?? '', required, ...attrs });
  }
  const hintId = `${id}-hint`; const errId = `${id}-err`;
  const describedBy = [hint ? hintId : null, errId].filter(Boolean).join(' ');
  input.setAttribute('aria-describedby', describedBy);
  const el = h('div', { class: 'field', dataset: { field: name } },
    h('label', { for: id }, lbl, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    input,
    hint ? h('span', { class: 'hint', id: hintId }, hint) : null,
    h('span', { class: 'error-text', id: errId, role: 'alert' }));
  return { el, input };
}

export function checkGroup({ legend, name, options, values = [], hint = null }) {
  const errId = `cg-${name}-${++fieldSeq}-err`;
  return h('fieldset', { class: 'field', dataset: { field: name }, 'aria-describedby': errId },
    h('legend', null, legend),
    hint ? h('span', { class: 'hint' }, hint) : null,
    h('div', { class: 'chip-row' }, options.map((o) => {
      const opt = typeof o === 'object' ? o : { value: o, label: label(o) };
      return h('label', { class: 'chip-check' }, h('input', { type: 'checkbox', name, value: opt.value, checked: values.includes(opt.value) }), h('span', null, opt.label));
    })),
    h('span', { class: 'error-text', id: errId, role: 'alert' }));
}

export function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      const group = form.querySelectorAll(`input[type=checkbox][name="${el.name}"]`);
      if (group.length > 1 || el.closest('.chip-row')) {
        out[el.name] = out[el.name] || [];
        if (el.checked) out[el.name].push(el.value);
      } else {
        out[el.name] = el.checked;
      }
    } else if (el.type === 'radio') {
      if (el.checked) out[el.name] = el.value;
    } else {
      out[el.name] = el.value;
    }
  }
  return out;
}

export function showFieldErrors(form, errors = {}) {
  for (const wrap of form.querySelectorAll('[data-field]')) {
    const name = wrap.dataset.field;
    const msg = errors[name] || '';
    const errEl = wrap.querySelector('.error-text');
    if (errEl) errEl.textContent = msg;
    for (const input of wrap.querySelectorAll('input, select, textarea')) {
      if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
  }
  const first = Object.keys(errors)[0];
  if (first) {
    const target = form.querySelector(`[data-field="${first}"] input, [data-field="${first}"] select, [data-field="${first}"] textarea`);
    if (target) target.focus();
  }
}

/** Runs fn with the button disabled + spinner; prevents double submission. */
export async function withBusy(button, fn) {
  if (!button || button.dataset.busy === '1') return undefined;
  button.dataset.busy = '1';
  button.classList.add('is-busy');
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  try {
    return await fn();
  } finally {
    if (button.isConnected) {
      button.dataset.busy = '0';
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }
}

/** Standard submit handler: validation errors inline, other errors in a banner. */
export function formSubmit(form, handler) {
  const banner = h('div', { class: 'form-banner', role: 'alert', tabindex: '-1', hidden: true });
  form.prepend(banner);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || form.querySelector('button[type=submit]');
    banner.hidden = true;
    clear(banner);
    showFieldErrors(form, {});
    await withBusy(btn, async () => {
      try {
        await handler(readForm(form), { banner, button: btn });
      } catch (err) {
        if (err?.fields) showFieldErrors(form, err.fields);
        if (err?.code !== 'duplicate_handled') {
          banner.hidden = false;
          banner.append(icon('alert', { size: 18 }), h('span', null, err?.message || 'Something went wrong — nothing was saved.'));
          if (err?.details) banner.append(h('ul', null, err.details.map((d) => h('li', null, d))));
          if (!err?.fields) banner.focus?.();
        }
        console.warn('[crm] form error', err);
      }
    });
  });
  return banner;
}

/* ---------- display helpers ---------- */

const STATUS_TONE = {
  active: 'sage', confirmed: 'sage', completed: 'sage', sent: 'sage', paid: 'sage', converted: 'sage', checked_in: 'sage', ok: 'sage',
  pending: 'butter', scheduled: 'butter', open: 'butter', follow_up: 'butter', paused: 'butter', registered: 'butter', booked: 'lavender',
  in_progress: 'lavender', contacted: 'lavender', new: 'peach',
  expired: 'danger', suspended: 'danger', failed: 'danger', cancelled: 'ink-soft', lost: 'ink-soft', skipped: 'ink-soft', no_show: 'danger', ended: 'ink-soft', refunded: 'ink-soft',
  // billing & kitchen
  captured: 'sage', served: 'sage', available: 'sage', simulated: 'lavender', processed: 'sage', issued: 'butter', void: 'ink-soft',
  accepted: 'lavender', preparing: 'lavender', ready: 'peach', occupied: 'butter', order_pending: 'peach', bill_pending: 'danger',
  sent_to_kitchen: 'lavender', billed: 'butter'
};

export function statusTag(status, text = null) {
  const tone = STATUS_TONE[status] || '';
  return h('span', { class: `tag ${tone && tone !== 'ink-soft' ? `tag-${tone}` : ''}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), text || label(status));
}

export function interestTags(list = []) {
  const tone = { cafe: 'butter', grooming: 'sage', gaming: 'lavender', events: 'peach', membership: 'ink' };
  return h('span', { class: 'tag-row' }, list.map((i) => h('span', { class: `tag tag-${tone[i] || ''}` }, label(i))));
}

export function avatar(name, tone = 'peach') {
  const parts = String(name || '?').trim().split(/\s+/);
  const ini = (parts[0]?.[0] || '?') + (parts[1]?.[0] || '');
  return h('span', { class: `avatar avatar-${tone}`, 'aria-hidden': 'true' }, ini.toUpperCase());
}

export function emptyState({ title, text = '', art = 'pup', action = null }) {
  return h('div', { class: 'empty' },
    illustration(art),
    h('h3', null, title),
    text ? h('p', null, text) : null,
    action);
}

export function errorState(err, retry) {
  return h('div', { class: 'empty empty-error', role: 'alert' },
    illustration('inbox'),
    h('h3', null, 'We couldn’t load this'),
    h('p', null, err?.message || 'An unexpected error happened.'),
    retry ? h('button', { class: 'btn', type: 'button', onclick: retry }, icon('refresh', { size: 18 }), 'Try again') : null);
}

export function loadingState(text = 'Loading…') {
  return h('div', { class: 'loading', role: 'status' }, h('span', { class: 'loading-paws', 'aria-hidden': 'true' }, icon('paw', { size: 18 }), icon('paw', { size: 18 }), icon('paw', { size: 18 })), h('span', null, text));
}

export function pageHeader({ eyebrow = '', title, lede = '', actions = [], tone = '' }) {
  return h('header', { class: `page-head ${tone ? `page-head-${tone}` : ''}` },
    h('div', { class: 'page-head-text' },
      eyebrow ? h('p', { class: 'eyebrow' }, eyebrow) : null,
      h('h1', { tabindex: '-1', class: 'page-title' }, title),
      lede ? h('p', { class: 'lede' }, lede) : null),
    actions.length ? h('div', { class: 'page-actions' }, actions) : null);
}

export function simLabel(text = 'Simulated') {
  return h('span', { class: 'sim-label' }, icon('sparkle', { size: 12 }), text);
}

export function readOnlyNote(text = 'View only for your role (demo permissions).') {
  return h('p', { class: 'note note-readonly' }, icon('info', { size: 16 }), text);
}

/** Accessible tabs. tabs: [{ id, label, render: () => Node }] */
export function tabs({ items, active, onChange, label: aria = 'Sections' }) {
  const list = h('div', { class: 'tabs', role: 'tablist', 'aria-label': aria });
  const panel = h('div', { class: 'tab-panel', role: 'tabpanel', tabindex: '0' });
  const buttons = items.map((t) => h('button', {
    class: 'tab', role: 'tab', type: 'button', id: `tab-${t.id}`, 'aria-selected': String(t.id === active), tabindex: t.id === active ? '0' : '-1',
    'aria-controls': 'tabpanel', onclick: () => onChange(t.id)
  }, t.icon ? icon(t.icon, { size: 18 }) : null, t.label, t.count != null ? h('span', { class: 'tab-count' }, String(t.count)) : null));
  list.addEventListener('keydown', (e) => {
    const idx = buttons.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = (idx + 1) % buttons.length;
    if (e.key === 'ArrowLeft') next = (idx - 1 + buttons.length) % buttons.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = buttons.length - 1;
    if (next != null) { e.preventDefault(); buttons[next].focus(); onChange(items[next].id); }
  });
  list.append(...buttons);
  panel.id = 'tabpanel';
  panel.setAttribute('aria-labelledby', `tab-${active}`);
  const current = items.find((t) => t.id === active) || items[0];
  panel.appendChild(current.render());
  return h('div', { class: 'tabset' }, list, panel);
}

/** Segmented control (radio group semantics). */
export function segmented({ name, options, value, onChange, label: aria }) {
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': aria },
    options.map((o) => h('label', { class: 'seg' },
      h('input', { type: 'radio', name, value: o.value, checked: o.value === value, onchange: () => onChange(o.value) }),
      h('span', null, o.icon ? icon(o.icon, { size: 16 }) : null, o.label))));
}

/** Responsive table → stacked rows on small screens using data-label. */
export function dataTable({ columns, rows, empty = null, caption = null, rowAttrs = () => ({}) }) {
  if (!rows.length && empty) return empty;
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'table' },
      caption ? h('caption', { class: 'visually-hidden' }, caption) : null,
      h('thead', null, h('tr', null, columns.map((c) => h('th', { scope: 'col', class: c.className || '' }, c.label)))),
      h('tbody', null, rows.map((r) => h('tr', rowAttrs(r), columns.map((c) => h('td', { 'data-label': c.label, class: c.className || '' }, c.render(r))))))));
}

export function searchBox({ id, value, placeholder, onInput, label: lbl = 'Search' }) {
  const input = h('input', { type: 'search', id, value, placeholder, autocomplete: 'off', 'aria-label': lbl });
  input.addEventListener('input', () => onInput(input.value));
  return h('div', { class: 'searchbox' }, icon('search', { size: 18 }), input);
}
