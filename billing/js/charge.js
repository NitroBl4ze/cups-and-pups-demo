/**
 * Charge dialog (cash, simulated UPI/card/other, split) and the post-sale receipt dialog.
 * The commit button is disabled while the checkout transaction runs, and checkout itself
 * is idempotent, so a double tap can never bill twice.
 */
import { h, clear, formatMoney, rupeesToPaise } from '../../shared/utils.js';
import { icon } from '../../shared/icons.js';
import { label } from '../../shared/config.js';
import { checkout, validateTenders } from '../../shared/orders.js';
import { modal, withBusy, simLabel, toast } from '../../shared/ui.js';
import { loadReceipt, receiptNode, printReceipt } from './receipt.js';

const METHODS = ['cash', 'upi', 'card', 'other', 'split'];
const METHOD_ICON = { cash: 'cash', upi: 'phone', card: 'card', other: 'tag', split: 'list' };

function quickCash(total) {
  const out = new Set([total]);
  for (const step of [5000, 10000, 20000, 50000, 200000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 5);
}

const offlineHint = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Opens the charge dialog. Pass either `cart` (POS) or `orderId` (table/order screens).
 * Resolves with the checkout result, or undefined if closed.
 */
export function openCharge({ cart = null, orderId = null, totalPaise, user, title = 'Take payment', hasMembership = false }) {
  return modal({
    title, size: 'md', className: 'charge-modal',
    content: (close) => {
      let method = 'cash';
      const offline = offlineHint();
      const banner = h('div', { class: 'form-banner', role: 'alert', tabindex: '-1', hidden: true });
      const panel = h('div', { class: 'charge-panel' });
      const commit = h('button', { class: 'btn btn-primary btn-block charge-commit', type: 'submit' });
      const stamp = hasMembership ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'stamp', checked: true }), 'Add a café visit stamp to the attached pass') : null;

      const cashInput = h('input', { type: 'text', inputmode: 'decimal', id: 'cash-received', autocomplete: 'off', value: (totalPaise / 100).toFixed(2).replace(/\.00$/, '') });
      const changeOut = h('p', { class: 'charge-change', 'aria-live': 'polite' });
      const refInput = h('input', { type: 'text', id: 'pay-ref', maxlength: '40', autocomplete: 'off', placeholder: 'e.g. last 4 digits or UPI ref (optional)' });
      const splitRows = h('div', { class: 'split-rows' });
      const splitLeft = h('p', { class: 'charge-change', 'aria-live': 'polite' });

      function tenders() {
        if (method === 'cash') return [{ method: 'cash', amountPaise: rupeesToPaise(cashInput.value) }];
        if (method === 'split') {
          return [...splitRows.querySelectorAll('.split-row')].map((r) => ({ method: r.querySelector('select').value, amountPaise: rupeesToPaise(r.querySelector('input').value) }))
            .filter((t) => Number.isFinite(t.amountPaise) && t.amountPaise > 0);
        }
        return [{ method, amountPaise: totalPaise, reference: refInput.value }];
      }

      function update() {
        banner.hidden = true;
        if (method === 'cash') {
          const got = rupeesToPaise(cashInput.value);
          if (!Number.isFinite(got)) { changeOut.textContent = 'Enter the cash received.'; changeOut.className = 'charge-change is-short'; }
          else if (got < totalPaise) { changeOut.textContent = `Short by ${formatMoney(totalPaise - got)}`; changeOut.className = 'charge-change is-short'; }
          else { changeOut.textContent = got === totalPaise ? 'Exact — no change' : `Change to return: ${formatMoney(got - totalPaise)}`; changeOut.className = 'charge-change is-ok'; }
          commit.textContent = `Record cash · ${formatMoney(totalPaise)}`;
        } else if (method === 'split') {
          const paid = tenders().reduce((s, t) => s + t.amountPaise, 0);
          const left = totalPaise - paid;
          splitLeft.textContent = left > 0 ? `Still to pay: ${formatMoney(left)}` : left === 0 ? 'Fully covered' : `Over by ${formatMoney(-left)} (only cash can give change)`;
          splitLeft.className = `charge-change ${left > 0 ? 'is-short' : 'is-ok'}`;
          commit.textContent = `Complete split payment · ${formatMoney(totalPaise)}`;
        } else {
          commit.textContent = `Record ${label(method)} (simulated) · ${formatMoney(totalPaise)}`;
        }
        commit.disabled = offline && ['upi', 'card'].includes(method);
      }

      function splitRow(m = 'cash', amountPaise = null) {
        const sel = h('select', { 'aria-label': 'Payment method' }, ['cash', 'upi', 'card', 'other'].map((x) => h('option', { value: x, selected: x === m, disabled: offline && ['upi', 'card'].includes(x) }, label(x))));
        const inp = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Amount in rupees', autocomplete: 'off', value: amountPaise != null ? (amountPaise / 100).toFixed(2).replace(/\.00$/, '') : '' });
        const row = h('div', { class: 'split-row' }, sel, inp,
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => { const left = totalPaise - tenders().reduce((s, t) => s + t.amountPaise, 0) + (rupeesToPaise(inp.value) || 0); inp.value = (Math.max(0, left) / 100).toFixed(2).replace(/\.00$/, ''); update(); } }, 'Rest'),
          h('button', { class: 'btn btn-ghost btn-sm btn-icon', type: 'button', 'aria-label': 'Remove this payment', onclick: () => { row.remove(); update(); } }, icon('x', { size: 16 })));
        sel.addEventListener('change', update);
        inp.addEventListener('input', update);
        return row;
      }

      function renderPanel() {
        clear(panel);
        if (method === 'cash') {
          panel.append(
            h('div', { class: 'field' }, h('label', { for: 'cash-received' }, 'Cash received (₹)'), cashInput),
            h('div', { class: 'chip-row cash-quick' }, quickCash(totalPaise).map((v) => h('button', { class: 'chip', type: 'button', onclick: () => { cashInput.value = (v / 100).toFixed(2).replace(/\.00$/, ''); update(); cashInput.focus(); } }, v === totalPaise ? `Exact ${formatMoney(v)}` : formatMoney(v)))),
            changeOut);
        } else if (method === 'split') {
          if (!splitRows.children.length) splitRows.append(splitRow('cash', null), splitRow(offline ? 'other' : 'upi', null));
          panel.append(splitRows,
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { splitRows.append(splitRow('cash')); update(); } }, icon('plus', { size: 16 }), 'Add payment'),
            splitLeft,
            h('p', { class: 'hint' }, simLabel('Non-cash parts are simulated'), ' Only cash can be over-paid; the extra is returned as change.'));
        } else {
          panel.append(
            offline && method !== 'other'
              ? h('p', { class: 'note note-offline' }, icon('wifiOff', { size: 16 }), `${label(method)} needs a live payment provider. This browser looks offline (a hint, not a guarantee), and the demo has no provider anyway — take cash, use “Other” for a voucher, or hold the bill.`)
              : h('p', { class: 'note' }, simLabel(), ` No bank, UPI app or card terminal is contacted. Record this only after the customer’s payment has gone through on your own terminal.`),
            h('div', { class: 'field' }, h('label', { for: 'pay-ref' }, 'Reference'), refInput));
        }
        update();
      }

      cashInput.addEventListener('input', update);
      const methodBar = h('div', { class: 'method-bar', role: 'radiogroup', 'aria-label': 'Payment method' },
        METHODS.map((m) => h('label', { class: 'method' },
          h('input', { type: 'radio', name: 'pay-method', value: m, checked: m === method, onchange: () => { method = m; renderPanel(); } }),
          h('span', null, icon(METHOD_ICON[m], { size: 20 }), m === 'split' ? 'Split' : label(m)))));

      const form = h('form', {
        class: 'charge-form',
        onsubmit: async (e) => {
          e.preventDefault();
          banner.hidden = true;
          await withBusy(commit, async () => {
            try {
              const t = tenders();
              validateTenders(totalPaise, t); // fast local check; checkout re-validates inside the transaction
              const res = await checkout({ cart, orderId, tenders: t, actor: user, addStamp: stamp ? stamp.querySelector('input').checked : false });
              close(res);
            } catch (err) {
              clear(banner).append(icon('alert', { size: 18 }), h('span', null, err.message || 'Payment could not be recorded. Nothing was saved.'));
              if (err.details) banner.append(h('ul', null, err.details.map((d) => h('li', null, d))));
              banner.hidden = false;
              banner.focus();
            }
          });
        }
      },
      h('div', { class: 'charge-due' }, h('span', null, 'Amount due'), h('strong', null, formatMoney(totalPaise))),
      banner, methodBar, panel, stamp,
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close(undefined) }, 'Back'), commit));
      renderPanel();
      setTimeout(() => { cashInput.select?.(); }, 50);
      return form;
    }
  });
}

/** Receipt dialog after a sale (big change-due line) or for a reprint. */
export async function showReceiptDialog(invoiceId, { changePaise = 0, reprint = false, afterSale = false } = {}) {
  const data = await loadReceipt(invoiceId);
  const node = receiptNode(data, { reprint });
  return modal({
    title: afterSale ? 'Sale complete' : `Receipt ${data.invoice.invoiceNumber}`, size: 'md', className: 'receipt-modal',
    content: (close) => h('div', { class: 'receipt-view' },
      afterSale && changePaise ? h('p', { class: 'change-due', role: 'status' }, 'Give change ', h('strong', null, formatMoney(changePaise))) : null,
      afterSale && !changePaise ? h('p', { class: 'change-due is-done', role: 'status' }, icon('check', { size: 20 }), `Paid · ${data.invoice.invoiceNumber}`) : null,
      h('div', { class: 'receipt-paper' }, node),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => { await printReceipt(receiptNode(data, { reprint: reprint || !afterSale })); toast('Sent to the browser’s print dialog.', { type: 'info' }); } }, icon('printer', { size: 18 }), reprint ? 'Print reprint' : 'Print receipt'),
        h('button', { class: 'btn btn-primary', type: 'button', autofocus: true, onclick: () => close(true) }, afterSale ? 'New sale' : 'Done')))
  });
}
