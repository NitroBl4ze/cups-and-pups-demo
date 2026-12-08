/**
 * Reports: daily or date-range sales, payment methods, department split (café, grooming,
 * gaming, membership, events), categories, top items, stock movements and low stock.
 * CSV export and a printable summary. Figures come straight from invoices/payments.
 */
import { h, formatMoney, formatDate, formatDateShort, toDateInput, startOfDay, endOfDay, downloadBlob, nowISO, formatDateTime } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { printNode } from '../../../shared/print.js';
import { pageHeader, segmented, dataTable, emptyState, toast } from '../../../shared/ui.js';
import { loadReportData, computeReport, rangePreset, toCSV, rupees } from '../services/reports.js';

let ui = { preset: 'today', from: null, to: null };
const NS = 'http://www.w3.org/2000/svg';
const DEPTS = [['cafe', 'Café'], ['grooming', 'Grooming'], ['gaming', 'Gaming'], ['membership', 'Memberships'], ['events', 'Events (website)']];

function barChart(days) {
  const w = 640; const hgt = 180; const pad = 24;
  const max = Math.max(1, ...days.map((d) => d.paise));
  const bw = (w - pad * 2) / Math.max(1, days.length);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${hgt + 26}`);
  svg.setAttribute('class', 'bars');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Net sales per day: ${days.map((d) => `${formatDateShort(d.day)} ${formatMoney(d.paise)}`).join(', ')}`);
  const step = Math.max(1, Math.ceil(days.length / 10));
  days.forEach((d, i) => {
    const bh = Math.max(d.paise > 0 ? 2 : 0, Math.round((Math.max(0, d.paise) / max) * hgt));
    const r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', String(pad + i * bw + bw * 0.15));
    r.setAttribute('y', String(hgt - bh));
    r.setAttribute('width', String(Math.max(2, bw * 0.7)));
    r.setAttribute('height', String(bh));
    r.setAttribute('rx', '3');
    r.setAttribute('fill', i === days.length - 1 ? '#94432B' : '#A8B99C');
    const t = document.createElementNS(NS, 'title');
    t.textContent = `${formatDate(d.day)}: ${formatMoney(d.paise)} · ${d.bills} bills`;
    r.appendChild(t);
    svg.appendChild(r);
    if (i % step === 0 || i === days.length - 1) {
      const tx = document.createElementNS(NS, 'text');
      tx.setAttribute('x', String(pad + i * bw + bw / 2));
      tx.setAttribute('y', String(hgt + 18));
      tx.setAttribute('text-anchor', 'middle');
      tx.setAttribute('class', 'bar-label');
      tx.textContent = formatDateShort(d.day);
      svg.appendChild(tx);
    }
  });
  return svg;
}

function summaryNode(r, brand) {
  const line = (k, v) => h('tr', null, h('th', { scope: 'row' }, k), h('td', null, v));
  return h('article', { class: 'report-print' },
    h('h1', null, `${brand?.name || 'Cups & Pups'} — sales summary`),
    h('p', null, `${formatDate(r.from)} to ${formatDate(r.to)} · printed ${formatDateTime(new Date())} · demo data`),
    h('table', null, h('tbody', null,
      line('Bills', String(r.bills)), line('Gross (before discount)', formatMoney(r.gross)), line('Discounts', `− ${formatMoney(r.discounts)}`),
      line('Tax', formatMoney(r.tax)), line('Round off', formatMoney(r.roundOff)), line('Billed', formatMoney(r.billed)),
      line(`Refunds (${r.refundsCount})`, `− ${formatMoney(r.refunds)}`), line('Net sales', formatMoney(r.net)), line('Average bill', formatMoney(r.average)))),
    h('h2', null, 'Payment methods'),
    h('table', null, h('tbody', null, r.methods.map((m) => line(label(m.method), `${formatMoney(m.net)} (${m.count} payments${m.refunded ? `, refunds ${formatMoney(m.refunded)}` : ''})`)))),
    h('h2', null, 'Departments'),
    h('table', null, h('tbody', null, DEPTS.map(([k, n]) => line(n, formatMoney(r.departments[k] || 0))))),
    h('h2', null, 'Categories'),
    h('table', null, h('tbody', null, r.categories.map((c) => line(c.label, `${c.qty} sold · ${formatMoney(c.paise)}`)))),
    h('p', null, 'Non-cash payments in this demo are simulated. Events revenue comes from paid website registrations not billed at the till.'));
}

export default {
  title: 'Reports',
  async render(ctx) {
    const data = await loadReportData();
    const range = ui.preset === 'custom' && ui.from && ui.to ? { from: startOfDay(new Date(`${ui.from}T00:00`)), to: endOfDay(new Date(`${ui.to}T00:00`)) } : rangePreset(ui.preset);
    const r = computeReport(data, range);
    const brand = data.settings?.find?.((s) => s.id === 'brand');

    const fromIn = h('input', { type: 'date', id: 'rep-from', value: ui.from || toDateInput(range.from), max: toDateInput(new Date()) });
    const toIn = h('input', { type: 'date', id: 'rep-to', value: ui.to || toDateInput(range.to), max: toDateInput(new Date()) });
    const applyCustom = () => {
      if (!fromIn.value || !toIn.value) return;
      if (fromIn.value > toIn.value) { toast('The start date must be before the end date.', { type: 'error' }); return; }
      ui = { preset: 'custom', from: fromIn.value, to: toIn.value };
      ctx.refresh();
    };

    const exportInvoices = () => {
      const inR = (iso) => iso && new Date(iso) >= range.from && new Date(iso) <= range.to;
      const rows = [['invoice', 'order', 'paid_at', 'channel', 'status', 'subtotal_inr', 'discount_inr', 'tax_inr', 'round_off_inr', 'total_inr', 'refunded_at', 'refund_reason', 'cafe_inr', 'grooming_inr', 'gaming_inr', 'membership_inr']];
      for (const i of data.invoices.filter((x) => inR(x.paidAt || x.issuedAt) || inR(x.refundedAt)).sort((a, b) => (a.paidAt || '').localeCompare(b.paidAt || ''))) {
        const lines = i.lines || [];
        const gross = lines.reduce((s, l) => s + (l.totalPaise || 0), 0) || 1;
        const dep = { cafe: 0, grooming: 0, gaming: 0, membership: 0 };
        for (const l of lines) dep[{ menuItem: 'cafe', groomingService: 'grooming', gamingPackage: 'gaming', membership: 'membership' }[l.itemType] || 'cafe'] += l.totalPaise || 0;
        rows.push([i.invoiceNumber, i.orderNumber, i.paidAt || i.issuedAt, i.channel || '', i.status, rupees(i.subtotalPaise), rupees(i.discountPaise || 0), rupees(i.taxPaise), rupees(i.roundOffPaise || 0), rupees(i.totalPaise), i.refundedAt || '', i.refundReason || '',
          ...['cafe', 'grooming', 'gaming', 'membership'].map((k) => rupees(Math.round((i.totalPaise * dep[k]) / gross)))]);
      }
      downloadBlob(new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' }), `cups-pups-invoices-${toDateInput(range.from)}_${toDateInput(range.to)}.csv`);
    };
    const exportSummary = () => {
      const rows = [['section', 'key', 'value_inr', 'count'],
        ['sales', 'bills', '', r.bills], ['sales', 'gross', rupees(r.gross), ''], ['sales', 'discounts', rupees(r.discounts), ''], ['sales', 'tax', rupees(r.tax), ''], ['sales', 'round_off', rupees(r.roundOff), ''],
        ['sales', 'billed', rupees(r.billed), ''], ['sales', 'refunds', rupees(r.refunds), r.refundsCount], ['sales', 'net', rupees(r.net), ''],
        ...r.methods.map((m) => ['payment_method', m.method, rupees(m.net), m.count]),
        ...DEPTS.map(([k]) => ['department', k, rupees(r.departments[k] || 0), k === 'events' ? r.eventRegistrations : '']),
        ...r.categories.map((c) => ['category', c.key, rupees(c.paise), c.qty]),
        ...r.stockByItem.map((s) => ['stock_out', s.name, rupees(s.valuePaise), s.out]),
        ...r.lowStock.map((i) => ['low_stock', i.name, '', `${i.quantity} ${i.unit}`])];
      downloadBlob(new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8' }), `cups-pups-summary-${toDateInput(range.from)}_${toDateInput(range.to)}.csv`);
    };

    const ledgerRow = (k, v, note = null, cls = '') => h('li', { class: cls }, h('span', { class: 'ledger-label' }, k), h('span', { class: 'ledger-dots', 'aria-hidden': 'true' }), h('span', { class: 'ledger-value' }, v), note ? h('span', { class: 'ledger-note' }, note) : null);
    const deptTotal = DEPTS.reduce((s, [k]) => s + (r.departments[k] || 0), 0) || 1;

    return h('div', { class: 'page' },
      pageHeader({
        eyebrow: 'Reports', title: 'Sales & stock reports', lede: 'Refunds are subtracted on the day they happen; the original sale stays in its own day. Nothing is counted twice.',
        actions: [
          h('button', { class: 'btn', type: 'button', onclick: exportInvoices }, icon('download', { size: 18 }), 'Invoices CSV'),
          h('button', { class: 'btn', type: 'button', onclick: exportSummary }, icon('download', { size: 18 }), 'Summary CSV'),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => printNode(summaryNode(r, brand), { page: 'a4' }) }, icon('printer', { size: 18 }), 'Print summary')
        ]
      }),
      h('div', { class: 'toolbar' },
        segmented({ name: 'rep-range', label: 'Period', value: ui.preset, options: [{ value: 'today', label: 'Today' }, { value: 'yesterday', label: 'Yesterday' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom' }], onChange: (v) => { ui = { preset: v, from: null, to: null }; if (v !== 'custom') ctx.refresh(); else { ui.from = toDateInput(range.from); ui.to = toDateInput(range.to); ctx.refresh(); } } }),
        ui.preset === 'custom' ? h('span', { class: 'filter date-range' }, h('label', { for: 'rep-from' }, 'From'), fromIn, h('label', { for: 'rep-to' }, 'To'), toIn, h('button', { class: 'btn btn-sm', type: 'button', onclick: applyCustom }, 'Apply')) : null),
      h('p', { class: 'result-count' }, `${formatDate(r.from)} – ${formatDate(r.to)}`),
      h('div', { class: 'report-top' },
        h('section', { class: 'ledger', 'aria-labelledby': 'rep-sales' },
          h('h2', { id: 'rep-sales' }, 'Sales'),
          h('ul', null,
            ledgerRow('Bills', String(r.bills), r.bills ? `Average ${formatMoney(r.average)}` : null),
            ledgerRow('Gross', formatMoney(r.gross)),
            ledgerRow('Discounts', `− ${formatMoney(r.discounts)}`),
            ledgerRow('Tax collected', formatMoney(r.tax)),
            ledgerRow('Round off', formatMoney(r.roundOff)),
            ledgerRow('Billed', formatMoney(r.billed)),
            ledgerRow(`Refunds · ${r.refundsCount}`, `− ${formatMoney(r.refunds)}`),
            ledgerRow('Net sales', formatMoney(r.net), null, 'ledger-total')),
          h('p', { class: 'ledger-foot' }, 'Net = billed − refunds in this period.')),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('chart', { size: 20 }), 'Net sales by day')),
          r.days.length > 1 ? h('figure', { class: 'rev-chart pad' }, barChart(r.days)) : h('p', { class: 'pad big-number' }, formatMoney(r.net), h('span', { class: 'sub' }, `${r.bills} bills today`)))),
      h('div', { class: 'report-grid' },
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('cash', { size: 20 }), 'Payment methods')),
          dataTable({
            caption: 'Payment methods', rows: r.methods, empty: emptyState({ title: 'No payments', art: 'inbox' }),
            columns: [{ label: 'Method', render: (m) => label(m.method) }, { label: 'Payments', render: (m) => String(m.count) }, { label: 'Captured', className: 'nowrap', render: (m) => formatMoney(m.captured) }, { label: 'Refunded', className: 'nowrap', render: (m) => (m.refunded ? formatMoney(m.refunded) : '—') }, { label: 'Net', className: 'nowrap', render: (m) => h('strong', null, formatMoney(m.net)) }]
          }),
          h('p', { class: 'hint pad' }, `Collected ${formatMoney(r.collected)}. UPI, card and other are simulated in this demo.`)),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('chart', { size: 20 }), 'By department')),
          h('ul', { class: 'dept-bars' }, DEPTS.map(([k, n]) => h('li', null, h('span', null, n), h('span', { class: 'dept-track' }, h('span', { class: `dept-fill dept-${k}`, style: { width: `${Math.max(0, Math.round(((r.departments[k] || 0) / deptTotal) * 100))}%` } })), h('strong', null, formatMoney(r.departments[k] || 0))))),
          h('p', { class: 'hint pad' }, `Mixed bills are split by line value. Events: ${r.eventRegistrations} paid website registration${r.eventRegistrations === 1 ? '' : 's'} (website-owned, not billed at the till).`)),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('utensils', { size: 20 }), 'Categories')),
          dataTable({ caption: 'Sales by category', rows: r.categories, empty: emptyState({ title: 'No sales', art: 'cup' }), columns: [{ label: 'Category', render: (c) => c.label }, { label: 'Qty', render: (c) => String(c.qty) }, { label: 'Sales (before discount & tax)', className: 'nowrap', render: (c) => formatMoney(c.paise) }] })),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('star', { size: 20 }), 'Top items')),
          dataTable({ caption: 'Top items', rows: r.topItems, empty: emptyState({ title: 'No sales', art: 'cup' }), columns: [{ label: 'Item', render: (c) => c.name }, { label: 'Qty', render: (c) => String(c.qty) }, { label: 'Sales', className: 'nowrap', render: (c) => formatMoney(c.paise) }] })),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('box', { size: 20 }), 'Stock movements'), h('span', { class: 'count-pill' }, String(r.stockMovements))),
          dataTable({ caption: 'Stock movements by item', rows: r.stockByItem.slice(0, 12), empty: emptyState({ title: 'No stock movements', art: 'inbox' }), columns: [{ label: 'Item', render: (s) => s.name }, { label: 'In', className: 'nowrap', render: (s) => (s.in ? `+${s.in} ${s.unit}` : '—') }, { label: 'Out', className: 'nowrap', render: (s) => (s.out ? `−${s.out} ${s.unit}` : '—') }, { label: 'Wastage', className: 'nowrap', render: (s) => (s.wastage ? `${s.wastage} ${s.unit}` : '—') }, { label: 'Cost out', className: 'nowrap', render: (s) => (s.valuePaise ? formatMoney(s.valuePaise) : '—') }] })),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('alert', { size: 20 }), 'Low stock now'), ctx.can('inventory') ? h('a', { class: 'more', href: '#/inventory?tab=low' }, 'Open stock', icon('chevronRight', { size: 16 })) : null),
          r.lowStock.length ? h('ul', { class: 'mini-list pad' }, r.lowStock.map((i) => h('li', null, h('span', null, i.name), h('span', { class: 'qty-low' }, `${i.quantity} / ${i.reorderLevel} ${i.unit}`)))) : h('p', { class: 'pad hint' }, 'Nothing at or below its reorder level.'))),
      h('p', { class: 'hint' }, `Report generated ${formatDateTime(nowISO())} from this browser’s data.`));
  }
};
