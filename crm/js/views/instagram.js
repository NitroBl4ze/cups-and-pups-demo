/** Instagram — simulated connection, campaigns, attribution, sample lead import & history. */
import * as db from '../../../shared/db.js';
import { h, formatDate, formatDateTime, relativeTime, formatMoney, paiseToRupees, toDateInput, fromLocalInput } from '../../../shared/utils.js';
import { ENUMS, label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import * as ig from '../services/instagram.js';
import { conversionReport } from '../services/leads.js';
import { pageHeader, dataTable, statusTag, emptyState, toast, toastError, withBusy, modal, field, formSubmit, simLabel, readOnlyNote, confirmDialog } from '../ui.js';

const st = { campaignId: '' };

function openCampaignDialog(actor, campaign = null) {
  const c = campaign || {};
  return modal({
    title: campaign ? `Edit ${campaign.name}` : 'New Instagram campaign (simulated)',
    content: (close) => {
      const form = h('form', { class: 'form-grid', novalidate: true },
        h('div', { class: 'span-2' }, field({ label: 'Campaign name', name: 'name', value: c.name, required: true, maxlength: '120' }).el),
        field({ label: 'Drives interest in', name: 'interest', type: 'select', value: c.interest || 'grooming', options: ENUMS.interests }).el,
        field({ label: 'Budget (₹)', name: 'budget', type: 'text', inputmode: 'decimal', value: c.budgetPaise != null ? paiseToRupees(c.budgetPaise) : '', hint: 'Recorded for reporting only' }).el,
        field({ label: 'Starts', name: 'startDate', type: 'date', value: toDateInput(c.startDate || new Date()) }).el,
        field({ label: 'Ends', name: 'endDate', type: 'date', value: toDateInput(c.endDate) }).el,
        h('div', { class: 'span-2' }, field({ label: 'Objective', name: 'objective', value: c.objective, maxlength: '200', placeholder: 'e.g. Weekend grooming bookings' }).el),
        h('div', { class: 'modal-actions span-2' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, campaign ? 'Save campaign' : 'Create campaign')));
      formSubmit(form, async (v) => {
        const saved = await ig.saveCampaign({ ...v, id: campaign?.id, startDate: fromLocalInput(v.startDate), endDate: fromLocalInput(v.endDate) }, actor);
        toast(`Campaign “${saved.name}” saved.`);
        close(saved);
      });
      return form;
    }
  });
}

export default {
  title: 'Instagram',
  async render(ctx) {
    const [status, campaigns, leads, activities] = await Promise.all([ig.getStatus(), db.getAll('campaigns'), db.getAll('leads'), db.getAllByIndex('activities', 'type', 'instagram_import')]);
    const w = ctx.canWrite;
    const report = conversionReport(leads.filter((l) => l.source === 'instagram'), campaigns);
    const igLeads = leads.filter((l) => l.source === 'instagram');
    const history = [...activities].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const activeCampaigns = campaigns.filter((c) => c.status === 'active');
    if (st.campaignId && !activeCampaigns.some((c) => c.id === st.campaignId)) st.campaignId = '';

    const doImport = (count) => async (e) => withBusy(e.currentTarget, async () => {
      try {
        const r = await ig.importSampleLeads({ count, campaignId: st.campaignId || null }, ctx.user);
        toast(`Imported ${r.imported.length} lead${r.imported.length === 1 ? '' : 's'}${r.duplicates.length ? `, skipped ${r.duplicates.length} duplicate${r.duplicates.length === 1 ? '' : 's'}` : ''} (simulated).`, { action: r.imported.length ? { label: 'View leads', onClick: () => ctx.navigate('leads?view=board') } : null });
      } catch (err) { toastError(err); }
    });

    const connection = h('section', { class: `panel ig-connection ${status.connected ? 'is-connected' : ''}`, 'aria-labelledby': 'ig-conn' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'ig-conn' }, icon('camera'), 'Account connection'), simLabel('Simulated — no Meta API')),
      h('div', { class: 'ig-conn-body' },
        h('div', { class: 'ig-handle' },
          h('span', { class: `ig-status ${status.connected ? 'on' : 'off'}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), status.connected ? 'Connected' : 'Not connected'),
          h('strong', { class: 'ig-name' }, status.handle || '@cupsandpups.demo'),
          h('dl', { class: 'facts facts-inline' },
            h('div', null, h('dt', null, 'Connected'), h('dd', null, status.connected && status.connectedAt ? formatDate(status.connectedAt) : '—')),
            h('div', null, h('dt', null, 'Last simulated sync'), h('dd', null, status.lastSyncAt ? relativeTime(status.lastSyncAt) : 'Never')),
            h('div', null, h('dt', null, 'Instagram leads'), h('dd', null, String(igLeads.length))),
            h('div', null, h('dt', null, 'Converted'), h('dd', null, `${report.overall.converted} (${report.overall.rate}%)`)))),
        w ? h('div', { class: 'ig-actions' },
          status.connected
            ? h('div', { class: 'stack' },
              h('label', { class: 'filter' }, h('span', null, 'Attribute imports to'), h('select', { id: 'ig-campaign', onchange: (e) => { st.campaignId = e.target.value; } }, h('option', { value: '' }, 'No campaign'), activeCampaigns.map((c) => h('option', { value: c.id, selected: c.id === st.campaignId }, c.name)))),
              h('div', { class: 'btn-row' },
                h('button', { class: 'btn btn-primary', type: 'button', onclick: doImport(2) }, icon('refresh', { size: 18 }), 'Sync now'),
                h('button', { class: 'btn', type: 'button', onclick: doImport(1) }, 'Import 1 sample lead'),
                h('button', { class: 'btn', type: 'button', onclick: doImport(5) }, 'Bulk import 5')),
              h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async (e) => { if (await confirmDialog({ title: 'Disconnect Instagram?', message: 'Imports stop until you reconnect. Existing leads stay.', confirmLabel: 'Disconnect', danger: true })) { try { await ig.setConnected(false, ctx.user); toast('Disconnected (simulated).'); } catch (err) { toastError(err); } } } }, 'Disconnect'))
            : h('div', { class: 'stack' },
              h('p', { class: 'hint' }, 'In production this would open Meta’s login and request lead-ads permissions. Here it simply flips a local switch — no credentials are asked for or stored.'),
              h('button', { class: 'btn btn-primary', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => { try { await ig.setConnected(true, ctx.user); toast('Instagram connected (simulated).'); } catch (err) { toastError(err); } }) }, icon('link', { size: 18 }), 'Connect demo account'))) : null),
      h('p', { class: 'hint pad' }, 'Sample leads come from a fixed pool of fictional people. Some intentionally match existing customers or open leads so you can see deduplication — those are skipped and logged on the existing record. No scraping.'));

    const campaignTable = dataTable({
      caption: 'Campaigns',
      columns: [
        { label: 'Campaign', render: (c) => h('span', null, h('strong', null, c.name), h('span', { class: 'sub' }, c.objective || label(c.interest))) },
        { label: 'Status', render: (c) => statusTag(c.status === 'ended' ? 'ended' : c.status === 'paused' ? 'paused' : 'active', label(c.status)) },
        { label: 'Runs', render: (c) => `${formatDate(c.startDate)} – ${c.endDate ? formatDate(c.endDate) : 'open'}` },
        { label: 'Budget', render: (c) => h('span', { class: 'mono' }, formatMoney(c.budgetPaise)) },
        { label: 'Leads', render: (c) => String(leads.filter((l) => l.campaignId === c.id).length) },
        { label: 'Converted', render: (c) => { const r = report.byCampaign.find((x) => x.campaignId === c.id); return r ? `${r.converted} · ${r.rate}%` : '0'; } },
        { label: '', className: 'actions-col', render: (c) => (w ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openCampaignDialog(ctx.user, c) }, 'Edit'),
          c.status === 'active' ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { try { await ig.setCampaignStatus(c.id, 'paused', ctx.user); toast('Campaign paused.'); } catch (err) { toastError(err); } } }, 'Pause') : null,
          c.status === 'paused' ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { try { await ig.setCampaignStatus(c.id, 'active', ctx.user); toast('Campaign resumed.'); } catch (err) { toastError(err); } } }, 'Resume') : null,
          c.status !== 'ended' ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: async () => { try { await ig.setCampaignStatus(c.id, 'ended', ctx.user); toast('Campaign ended.'); } catch (err) { toastError(err); } } }, 'End') : null) : null) }
      ],
      rows: [...campaigns].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')),
      empty: emptyState({ title: 'No campaigns yet', text: 'Create one to attribute imported leads.', art: 'inbox' })
    });

    const historyList = history.length ? h('ol', { class: 'import-history' }, history.map((a) => h('li', null,
      h('div', { class: 'ih-head' }, h('strong', null, a.summary), h('time', { datetime: a.createdAt }, formatDateTime(a.createdAt))),
      a.meta?.duplicateDetails?.length ? h('details', null, h('summary', null, `${a.meta.duplicateDetails.length} skipped`), h('ul', null, a.meta.duplicateDetails.map((d) => h('li', null, `${d.name} — ${d.reason}`)))) : null)))
      : emptyState({ title: 'No imports yet', text: 'Run a sync to pull sample leads.', art: 'inbox' });

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Growth', title: 'Instagram', lede: 'Campaign leads flow straight into the pipeline — deduplicated against everyone you already know.',
        actions: w ? [h('button', { class: 'btn', type: 'button', onclick: () => openCampaignDialog(ctx.user) }, icon('plus', { size: 18 }), 'New campaign')] : [] }),
      w ? null : readOnlyNote(),
      connection,
      h('section', { class: 'panel', 'aria-labelledby': 'ig-campaigns' }, h('div', { class: 'panel-head' }, h('h2', { id: 'ig-campaigns' }, icon('sparkle'), 'Campaigns'), simLabel()), campaignTable),
      h('section', { class: 'panel', 'aria-labelledby': 'ig-history' }, h('div', { class: 'panel-head' }, h('h2', { id: 'ig-history' }, icon('clock'), 'Import history')), historyList));
  }
};
