/** WhatsApp — simulated queue & history, editable templates/rules with live preview, retry. */
import * as db from '../../../shared/db.js';
import { h, clear, formatDateTime, relativeTime, formatPhone } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import * as auto from '../services/automation.js';
import { runtime } from '../runtime.js';
import { pageHeader, statusTag, emptyState, toast, toastError, withBusy, tabs, simLabel, readOnlyNote, promptDialog, segmented } from '../ui.js';

const st = { tab: 'queue', status: '' };

function ruleEditor(rule, ctx) {
  const meta = auto.TRIGGERS[rule.trigger];
  const w = ctx.canWrite;
  const id = `tpl-${rule.id}`;
  const textarea = h('textarea', { id, rows: '4', maxlength: '1000', disabled: !w });
  textarea.value = rule.template;
  const preview = h('div', { class: 'bubble bubble-preview', 'aria-live': 'polite' });
  const warn = h('p', { class: 'error-text', role: 'alert' });
  const update = () => {
    preview.textContent = auto.renderTemplate(textarea.value, auto.SAMPLE_VARS);
    const unknown = auto.unknownVariables(textarea.value);
    warn.textContent = unknown.length ? `Unknown variable: ${unknown.map((u) => `{{${u}}}`).join(', ')}` : '';
  };
  textarea.addEventListener('input', update);
  update();
  const enabled = h('input', { type: 'checkbox', id: `${id}-on`, checked: rule.enabled, disabled: !w, role: 'switch' });
  const needsOffset = ['grooming_reminder', 'membership_expiry', 'event_reminder'].includes(rule.trigger);
  const offset = needsOffset ? h('select', { id: `${id}-offset`, disabled: !w },
    [[-60, '1 hour before'], [-180, '3 hours before'], [-1440, '1 day before'], [-2880, '2 days before'], [-10080, '7 days before'], [-20160, '14 days before']].map(([v, l]) => h('option', { value: String(v), selected: v === rule.offsetMinutes }, l))) : null;
  const insert = (v) => {
    const s = textarea.selectionStart ?? textarea.value.length;
    textarea.value = `${textarea.value.slice(0, s)}{{${v}}}${textarea.value.slice(textarea.selectionEnd ?? s)}`;
    textarea.focus();
    update();
  };
  return h('article', { class: `rule ${rule.enabled ? '' : 'is-off'}` },
    h('header', { class: 'rule-head' },
      h('div', null, h('h3', null, rule.name), h('p', { class: 'hint' }, meta.when)),
      h('label', { class: 'switch', for: `${id}-on` }, enabled, h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', null, 'Enabled'))),
    h('div', { class: 'rule-body' },
      h('div', { class: 'field' },
        h('label', { for: id }, 'Message template'), textarea, warn,
        w ? h('div', { class: 'chip-row', role: 'group', 'aria-label': 'Insert variable' }, h('span', { class: 'hint' }, 'Insert:'), auto.ALL_VARIABLES.map((v) => h('button', { class: `chip ${meta.vars.includes(v) ? 'chip-rec' : ''}`, type: 'button', onclick: () => insert(v), title: meta.vars.includes(v) ? 'Available for this trigger' : 'Not filled by this trigger' }, `{{${v}}}`))) : null,
        offset ? h('div', { class: 'field inline-field' }, h('label', { for: `${id}-offset` }, 'Send'), offset) : null),
      h('div', { class: 'phone-preview', 'aria-label': 'Preview with sample data' }, h('p', { class: 'eyebrow' }, 'Preview · sample data'), preview)),
    w ? h('div', { class: 'rule-foot' }, h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => {
      try {
        await auto.saveRule({ id: rule.id, template: textarea.value, enabled: enabled.checked, offsetMinutes: offset ? Number(offset.value) : rule.offsetMinutes }, ctx.user);
        toast(`“${rule.name}” saved.`);
      } catch (err) { toastError(err); }
    }) }, 'Save rule')) : null);
}

export default {
  title: 'WhatsApp',
  async render(ctx) {
    if (ctx.query.get('status')) { st.status = ctx.query.get('status'); st.tab = 'queue'; }
    const [messages, rules, customers, leads, settings] = await Promise.all([db.getAll('messages'), db.getAll('automationRules'), db.getAll('customers'), db.getAll('leads'), db.get('settings', 'automation')]);
    const people = new Map([...customers, ...leads].map((p) => [p.id, p]));
    const w = ctx.canWrite;
    const counts = messages.reduce((acc, m) => { acc[m.status] = (acc[m.status] || 0) + 1; return acc; }, {});

    const queue = () => {
      const list = messages.filter((m) => !st.status || m.status === st.status).sort((a, b) => (b.sentAt || b.scheduledFor || b.createdAt).localeCompare(a.sentAt || a.scheduledFor || a.createdAt));
      return h('div', null,
        h('div', { class: 'toolbar' },
          segmented({ name: 'msg-status', label: 'Filter by status', value: st.status, onChange: (v) => { st.status = v; ctx.refresh(); }, options: [
            { value: '', label: `All ${messages.length}` }, { value: 'scheduled', label: `Scheduled ${counts.scheduled || 0}` }, { value: 'sent', label: `Sent ${counts.sent || 0}` },
            { value: 'failed', label: `Failed ${counts.failed || 0}` }, { value: 'skipped', label: `Skipped ${counts.skipped || 0}` }] }),
          w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => {
            try { const r = await auto.runAutomationCycle(new Date()); runtime.lastAutomation = { at: new Date(), ...r }; toast(`Automation run: ${r.queued} queued, ${r.sent} sent, ${r.failed} failed (simulated).`); } catch (err) { toastError(err); }
          }) }, icon('refresh', { size: 16 }), 'Run automation now') : null),
        list.length ? h('ul', { class: 'msg-queue' }, list.map((m) => {
          const who = people.get(m.customerId || m.leadId);
          return h('li', { class: `mq mq-${m.status}` },
            h('div', { class: 'mq-head' },
              h('span', { class: 'mq-who' }, who ? (m.customerId ? h('a', { href: `#/customers/${m.customerId}` }, who.name) : h('span', null, who.name, h('span', { class: 'tag' }, 'lead'))) : 'Unknown', h('span', { class: 'hint mono' }, ` ${formatPhone(m.to)}`)),
              h('span', { class: 'tag tag-lavender' }, label(m.trigger)), statusTag(m.status), simLabel()),
            h('div', { class: 'bubble' }, m.body),
            h('p', { class: 'hint' },
              m.status === 'sent' ? `Sent ${formatDateTime(m.sentAt)}` : m.status === 'scheduled' ? `Scheduled for ${formatDateTime(m.scheduledFor)} (${relativeTime(m.scheduledFor)})` : `Created ${formatDateTime(m.createdAt)}`,
              m.attempts ? ` · ${m.attempts} attempt${m.attempts > 1 ? 's' : ''}` : '', m.error ? ` · ${m.error}` : ''),
            w && (m.status === 'failed' || m.status === 'scheduled') ? h('div', { class: 'btn-row' },
              m.status === 'failed' ? h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => { try { const r = await auto.retryMessage(m.id); toast(r.sent ? 'Sent on retry (simulated).' : 'Retry failed again — check the number.', { type: r.sent ? 'success' : 'error' }); } catch (err) { toastError(err); } }) }, icon('refresh', { size: 16 }), 'Retry') : null,
              m.status === 'failed' ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { const phone = await promptDialog({ title: 'Fix recipient number', label: 'Mobile number', value: m.to, confirmLabel: 'Save number' }); if (phone) { try { await auto.updateRecipient(m.id, phone); toast('Number updated — retry when ready.'); } catch (err) { toastError(err); } } } }, 'Fix number') : null,
              m.status === 'scheduled' ? h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: async () => { try { await auto.cancelMessage(m.id); toast('Scheduled message cancelled.'); } catch (err) { toastError(err); } } }, 'Cancel') : null) : null);
        })) : emptyState({ title: st.status ? `No ${label(st.status).toLowerCase()} messages` : 'No messages yet', text: 'Messages appear when triggers fire — e.g. confirm a grooming appointment.', art: 'inbox' }));
    };

    const order = Object.keys(auto.TRIGGERS);
    const templates = () => h('div', { class: 'rules' }, [...rules].sort((a, b) => order.indexOf(a.trigger) - order.indexOf(b.trigger)).map((r) => ruleEditor(r, ctx)));

    const settingsPanel = () => h('div', { class: 'settings-panel' },
      h('div', { class: 'field' }, h('label', { for: 'fail-rate' }, 'Simulated failure rate'),
        h('select', { id: 'fail-rate', disabled: !w, onchange: async (e) => { try { await auto.setFailureRate(Number(e.target.value)); toast('Failure simulation updated.'); } catch (err) { toastError(err); } } },
          [[0, 'Off — only invalid numbers fail'], [0.1, '10% of sends fail'], [0.3, '30% of sends fail']].map(([v, l]) => h('option', { value: String(v), selected: Number(settings?.simulatedFailureRate || 0) === v }, l))),
        h('span', { class: 'hint' }, 'Use this to demo the retry flow.')),
      h('dl', { class: 'facts' },
        h('div', null, h('dt', null, 'Last automation check (this tab)'), h('dd', null, runtime.lastAutomation ? relativeTime(runtime.lastAutomation.at) : 'Not yet')),
        h('div', null, h('dt', null, 'Last delivery run'), h('dd', null, settings?.lastRunAt ? formatDateTime(settings.lastRunAt) : 'Never'))),
      h('div', { class: 'note' }, icon('info', { size: 16 }), h('div', null,
        h('p', null, h('strong', null, 'How delivery works in the demo. '), 'Every message is simulated — nothing is sent to WhatsApp. Scheduled messages (reminders, expiry notices) are evaluated every 15 seconds while a CRM tab is open, and again when it is reopened. There is no reliable background delivery when every tab is closed; production needs the WhatsApp Business API and a server-side scheduler.'),
        h('p', null, 'Consent is respected: customers without WhatsApp consent get a “skipped” entry instead of a message.'))));

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Growth', title: 'WhatsApp automation', lede: 'Friendly nudges at the right moment — confirmations, reminders, balances and event news.', actions: [simLabel('All messages simulated')] }),
      w ? null : readOnlyNote(),
      tabs({ active: st.tab, onChange: (t) => { st.tab = t; ctx.refresh(); }, label: 'WhatsApp sections', items: [
        { id: 'queue', label: 'Queue & history', icon: 'send', count: messages.length, render: queue },
        { id: 'templates', label: 'Templates & rules', icon: 'edit', count: rules.filter((r) => r.enabled).length, render: templates },
        { id: 'settings', label: 'Delivery', icon: 'clock', render: settingsPanel }] }));
  }
};
