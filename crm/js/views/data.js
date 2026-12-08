/** Data & settings — export/import JSON, confirmed reset, brand settings, device limitation. */
import * as db from '../../../shared/db.js';
import { h, clear, downloadBlob, nowISO, cleanText } from '../../../shared/utils.js';
import { DB_NAME, DB_VERSION } from '../../../shared/config.js';
import { SCHEMA } from '../../../shared/schema.js';
import { icon } from '../../../shared/icons.js';
import * as data from '../services/data.js';
import { pageHeader, dataTable, toast, toastError, withBusy, confirmDialog, readOnlyNote, field, formSubmit } from '../ui.js';

export default {
  title: 'Data & settings',
  async render(ctx) {
    const [counts, brand] = await Promise.all([data.storeCounts(), db.get('settings', 'brand')]);
    const w = ctx.canWrite;
    const isOwner = ctx.user.role === 'owner';
    const importOut = h('div', { class: 'import-out', 'aria-live': 'polite' });

    const fileInput = h('input', { type: 'file', id: 'import-file', accept: 'application/json,.json', disabled: !w, onchange: async (e) => {
      clear(importOut);
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 30 * 1024 * 1024) { importOut.appendChild(h('p', { class: 'error-text' }, 'File is larger than 30 MB — refusing to load it.')); return; }
      let payload;
      try { payload = JSON.parse(await file.text()); } catch { importOut.appendChild(h('p', { class: 'error-text' }, 'That file is not valid JSON.')); return; }
      const v = data.validateImport(payload);
      importOut.append(
        h('h3', { class: 'h-small' }, v.ok ? 'File looks good' : 'File failed validation'),
        v.errors.length ? h('ul', { class: 'error-list' }, v.errors.map((x) => h('li', null, x))) : null,
        v.warnings.length ? h('ul', { class: 'hint' }, v.warnings.map((x) => h('li', null, x))) : null,
        v.ok ? h('p', null, `Exported ${payload.exportedAt ? new Date(payload.exportedAt).toLocaleString() : 'at an unknown time'} · ${Object.values(v.counts).reduce((s, n) => s + n, 0)} records across ${Object.keys(v.counts).length} stores.`) : null,
        v.ok ? h('button', { class: 'btn btn-danger', type: 'button', onclick: async (ev) => {
          if (!(await confirmDialog({ title: 'Replace all data?', message: 'Everything in this browser’s Cups & Pups database (all modules) will be replaced by the file. This cannot be undone — export first if unsure.', confirmLabel: 'Replace data', danger: true, requireText: 'IMPORT' }))) return;
          await withBusy(ev.currentTarget, async () => { try { await data.importAll(payload); toast('Import complete.'); } catch (err) { toastError(err); } });
        } }, icon('upload', { size: 18 }), 'Import and replace') : null);
    } });

    const brandForm = isOwner ? (() => {
      const form = h('form', { class: 'form-grid', novalidate: true },
        field({ label: 'Brand name', name: 'name', value: brand?.name || 'Cups & Pups', required: true, maxlength: '60' }).el,
        field({ label: 'Powered-by line', name: 'poweredBy', value: brand?.poweredBy || 'Powered by Z3Connect', maxlength: '60' }).el,
        h('div', { class: 'span-2' }, field({ label: 'Tagline', name: 'tagline', value: brand?.tagline || '', maxlength: '120' }).el),
        h('div', { class: 'modal-actions start span-2' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save branding')));
      formSubmit(form, async (v) => {
        const name = cleanText(v.name, 60);
        if (name.length < 2) throw Object.assign(new Error('Enter a brand name.'), { fields: { name: 'Enter a brand name.' } });
        await db.put('settings', { ...(brand || { id: 'brand', createdAt: nowISO() }), id: 'brand', name, poweredBy: cleanText(v.poweredBy, 60), tagline: cleanText(v.tagline, 120), updatedAt: nowISO() });
        toast('Branding saved — reload to see it everywhere.', { action: { label: 'Reload', onClick: () => location.reload() } });
      });
      return form;
    })() : null;

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Admin', title: 'Data & settings', lede: 'Back up, move or reset the demo data shared by every module in this browser.' }),
      w ? null : readOnlyNote('Managers can export; only the owner can import, reset or change branding.'),
      h('section', { class: 'panel callout', 'aria-labelledby': 'dev-limit' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'dev-limit' }, icon('alert'), 'Where the data lives')),
        h('p', null, h('strong', null, 'Everything is stored in this browser’s IndexedDB '), `(database `, h('code', null, DB_NAME), `, version ${DB_VERSION}). Tabs of the same browser profile on the same address share it and update live. `, h('strong', null, 'A different device, browser or private window has its own separate copy'), ' — there is no server sync in this demo. Use export/import to move data between devices.')),
      h('div', { class: 'data-grid' },
        h('section', { class: 'panel', 'aria-labelledby': 'd-export' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'd-export' }, icon('download'), 'Export')),
          h('p', null, 'Downloads every store (all modules) as one JSON file. Images are embedded. The current login session is not included.'),
          h('button', { class: 'btn btn-primary', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => {
            try {
              const out = await data.exportAll();
              downloadBlob(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), `cups-pups-export-${new Date().toISOString().slice(0, 10)}.json`);
              toast('Export downloaded.');
            } catch (err) { toastError(err); }
          }) }, icon('download', { size: 18 }), 'Download JSON')),
        h('section', { class: 'panel', 'aria-labelledby': 'd-import' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'd-import' }, icon('upload'), 'Import')),
          h('p', null, 'Validates the file first (format, version, ids, unique codes). Nothing changes until you confirm, and the replace is all-or-nothing.'),
          h('div', { class: 'field' }, h('label', { for: 'import-file' }, 'Choose an export file'), fileInput),
          importOut),
        h('section', { class: 'panel', 'aria-labelledby': 'd-reset' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'd-reset' }, icon('refresh'), 'Reset demo data')),
          h('p', null, 'Clears every store for all modules and restores the original fictional seed data (relative to today). Use it before a client demo.'),
          h('button', { class: 'btn btn-danger', type: 'button', disabled: !w, onclick: async (e) => {
            const btn = e.currentTarget;
            if (!(await confirmDialog({ title: 'Reset all demo data?', message: 'Every customer, lead, pass, session, appointment, order and event registration in this browser will be replaced with fresh seed data. You will need to sign in again.', confirmLabel: 'Reset everything', danger: true, requireText: 'RESET' }))) return;
            await withBusy(btn, async () => { try { await data.resetDemo(); toast('Demo data reset.'); } catch (err) { toastError(err); } });
          } }, icon('refresh', { size: 18 }), 'Reset demo data'))),
      brandForm ? h('section', { class: 'panel', 'aria-labelledby': 'd-brand' }, h('div', { class: 'panel-head' }, h('h2', { id: 'd-brand' }, icon('sparkle'), 'Branding (provisional)')), brandForm) : null,
      h('section', { class: 'panel', 'aria-labelledby': 'd-stores' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'd-stores' }, icon('database'), `Stores (${SCHEMA.length})`)),
        dataTable({ caption: 'Record counts per store', columns: [
          { label: 'Store', render: (s) => h('code', null, s.name) }, { label: 'Owned by', render: (s) => s.owner }, { label: 'Records', render: (s) => String(counts[s.name] ?? 0) }],
        rows: SCHEMA })));
  }
};
