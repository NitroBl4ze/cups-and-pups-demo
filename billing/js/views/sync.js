/**
 * Offline & sync. Explains exactly what works offline, shows the local queue of changes a
 * future server would need, and offers a clearly labelled simulation plus JSON export.
 */
import * as db from '../../../shared/db.js';
import { h, formatDateTime, downloadBlob, toDateInput } from '../../../shared/utils.js';
import { icon } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { pageHeader, statusTag, toast, toastError, dataTable, emptyState, simLabel, withBusy, segmented, readOnlyNote, confirmDialog } from '../../../shared/ui.js';
import { simulateSync, exportQueue, isOutbound } from '../services/sync.js';

let ui = { status: 'pending', rate: '0' };

export default {
  title: 'Sync',
  async render(ctx) {
    const all = (await db.getAll('syncQueue')).filter(isOutbound).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const by = (s) => all.filter((q) => q.status === s);
    const rows = (ui.status === 'all' ? all : by(ui.status)).slice(0, 200);
    const online = navigator.onLine !== false;
    const sw = 'serviceWorker' in navigator ? (navigator.serviceWorker.controller ? 'active — this page is served from the offline cache when the network fails' : 'installing or not yet controlling this tab (reload once)') : 'not supported in this browser';
    const can = ctx.canWrite;

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Offline', title: 'Offline & sync', lede: 'The till runs from this device. Every change is saved locally first and queued for a future server — there is no server in this demo.' }),
      h('div', { class: 'report-grid' },
        h('section', { class: `panel ${online ? 'panel-sage' : 'panel-peach'}` },
          h('div', { class: 'panel-head' }, h('h2', null, icon(online ? 'wifi' : 'wifiOff', { size: 20 }), online ? 'Browser says: online' : 'Browser says: offline')),
          h('p', null, 'That signal is only a hint — browsers can be wrong either way. Billing never depends on it: sales, receipts and stock always save to IndexedDB on this device.'),
          h('p', null, h('strong', null, 'Offline cache: '), sw, '.'),
          h('ul', { class: 'check-list pad' }, ['Open and reload Billing and the Kitchen display', 'Sell, hold, send to kitchen, take cash', 'Store invoices, print and reprint receipts', 'Update stock, search guests, view history'].map((t) => h('li', null, icon('check', { size: 16 }), t))),
          h('p', { class: 'hint pad' }, 'Not offline: UPI and card (no payment provider exists; the till disables them when the browser reports offline), and anything on another device — data lives only in this browser profile.')),
        h('section', { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, icon('cloud', { size: 20 }), 'Queue')),
          h('ul', { class: 'stat-row pad' },
            h('li', null, h('strong', null, String(by('pending').length)), h('span', null, 'pending')),
            h('li', null, h('strong', null, String(by('failed').length)), h('span', null, 'failed')),
            h('li', null, h('strong', null, String(by('simulated').length)), h('span', null, 'simulated'))),
          h('p', { class: 'hint pad' }, 'Entries stay “pending” even when the connection returns — nothing is ever marked uploaded, because nothing is.'),
          can ? h('div', { class: 'pad stack' },
            h('div', { class: 'inline' }, simLabel('Simulation'), h('label', { class: 'filter' }, 'Simulated failure rate', h('select', { id: 'sync-rate', onchange: (e) => { ui.rate = e.target.value; } }, ['0', '0.25', '1'].map((v) => h('option', { value: v, selected: ui.rate === v }, `${Number(v) * 100}%`))))),
            h('div', { class: 'btn-row' },
              h('button', {
                class: 'btn btn-lavender', type: 'button', disabled: !(by('pending').length + by('failed').length),
                onclick: async (e) => {
                  if (!(await confirmDialog({ title: 'Run a sync simulation?', message: 'Pending and failed entries are marked “simulated” (or “failed” at the chosen rate). No data leaves this browser. This is a demonstration of the queue lifecycle only.', confirmLabel: 'Run simulation' }))) return;
                  await withBusy(e.currentTarget, async () => { try { const r = await simulateSync({ failureRate: Number(ui.rate), actor: ctx.user }); toast(`Simulation: ${r.ok} marked simulated, ${r.failed} failed. Nothing was uploaded.`, { type: 'info' }); } catch (err) { toastError(err); } });
                }
              }, icon('refresh', { size: 18 }), by('failed').length ? 'Simulate sync / retry failed' : 'Simulate sync'),
              h('button', { class: 'btn', type: 'button', onclick: async () => { const data = await exportQueue(); downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `cups-pups-sync-queue-${toDateInput(new Date())}.json`); toast(`Exported ${data.entries.length} entries.`); } }, icon('download', { size: 18 }), 'Export queue (JSON)'))) : readOnlyNote())),
      h('div', { class: 'toolbar' }, segmented({ name: 'sync-status', label: 'Status', value: ui.status, options: ['pending', 'failed', 'simulated', 'all'].map((s) => ({ value: s, label: `${s === 'all' ? 'All' : label(s)} (${s === 'all' ? all.length : by(s).length})` })), onChange: (v) => { ui.status = v; ctx.refresh(); } })),
      h('section', { class: 'panel' }, dataTable({
        caption: 'Sync queue', rows, empty: emptyState({ title: 'Queue is empty here', text: 'Every sale, stock change and menu edit adds an entry.', art: 'inbox' }),
        columns: [
          { label: 'Created', className: 'nowrap', render: (q) => formatDateTime(q.createdAt) },
          { label: 'Entity', render: (q) => h('span', null, h('strong', null, q.entityType), h('span', { class: 'sub mono' }, q.entityId)) },
          { label: 'Operation', render: (q) => q.operation },
          { label: 'Status', render: (q) => statusTag(q.status, label(q.status)) },
          { label: 'Retries', render: (q) => String(q.retryCount || 0) },
          { label: 'Last error', render: (q) => q.lastError ? h('span', { class: 'sub' }, q.lastError) : '—' }
        ]
      })),
      all.length > rows.length ? h('p', { class: 'hint' }, `Showing the latest ${rows.length}. Export includes everything.`) : null);
  }
};
