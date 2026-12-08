/** Leads — list & Kanban (drag or keyboard "Move to"), lead detail, conversion and reporting. */
import * as db from '../../../shared/db.js';
import { h, clear, formatDateTime, formatDate, relativeTime, matchesQuery, formatPhone, toDateTimeInput, fromLocalInput, startOfDay } from '../../../shared/utils.js';
import { ENUMS, label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import * as svc from '../services/leads.js';
import { findDuplicateCustomers } from '../services/customers.js';
import { pageHeader, dataTable, statusTag, emptyState, searchBox, toast, toastError, modal, withBusy, segmented, promptDialog, readOnlyNote, avatar, formSubmit } from '../ui.js';
import { openLeadDialog, customerPicker } from '../dialogs.js';

const st = { view: 'board', q: '', source: '', assignee: '', priority: '', status: '', due: false };

function followTag(lead) {
  if (!lead.followUpAt || !svc.OPEN_STATUSES.includes(lead.status)) return null;
  const t = new Date(lead.followUpAt);
  const overdue = t < startOfDay(new Date());
  const today = !overdue && svc.isFollowUpDue(lead);
  return h('span', { class: `tag ${overdue ? 'tag-danger' : today ? 'tag-butter' : ''}` }, icon('clock', { size: 12 }), overdue ? `Overdue · ${formatDate(t)}` : today ? `Today ${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : formatDate(t));
}

const PRIORITY_TONE = { high: 'peach', medium: 'butter', low: '' };

async function markLost(lead, actor) {
  const reason = await promptDialog({ title: `Mark ${lead.name} as lost`, label: 'Why was this lead lost?', placeholder: 'e.g. chose another venue, budget', confirmLabel: 'Mark lost' });
  if (!reason) return;
  try { await svc.moveLead(lead.id, 'lost', actor, { lostReason: reason }); toast('Lead marked lost.'); } catch (err) { toastError(err); }
}

export async function openConvertDialog(lead, actor, navigate) {
  const [customers, dups] = await Promise.all([db.getAll('customers'), findDuplicateCustomers({ phone: lead.phone, email: lead.email })]);
  return modal({
    title: `Convert ${lead.name}`,
    content: (close) => {
      const suggested = dups[0]?.customer?.id || '';
      const picker = customerPicker({ customers, value: suggested, label: 'Existing customer', required: false });
      const form = h('form', { novalidate: true },
        dups.length ? h('div', { class: 'dup-panel' }, h('p', null, icon('info', { size: 18 }), h('strong', null, 'Match found: '), dups.map((d) => `${d.customer.name} (same ${d.on})`).join(', '), '. Linking keeps one identity per person.')) : null,
        h('fieldset', { class: 'field' }, h('legend', null, 'How should we convert this lead?'),
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'mode', value: 'existing', checked: Boolean(dups.length) }), 'Link to an existing customer'),
          h('label', { class: 'check' }, h('input', { type: 'radio', name: 'mode', value: 'new', checked: !dups.length }), 'Create a new customer from this lead')),
        picker.el,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDuplicate' }), 'Create a new profile even if a matching customer exists'),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('check', { size: 18 }), 'Convert')));
      formSubmit(form, async (v) => {
        if (v.mode === 'existing' && !v.customerId) throw Object.assign(new Error('Choose the customer to link to.'), { fields: { customerId: 'Choose a customer.' } });
        const r = await svc.convertLead(lead.id, { mode: v.mode, customerId: v.customerId, allowDuplicate: Boolean(v.allowDuplicate) }, actor);
        toast(`${lead.name} converted.`, { action: { label: 'Open profile', onClick: () => navigate(`customers/${r.customer.id}`) } });
        close(r);
      });
      return form;
    }
  });
}

export async function openLeadDetail(leadId, ctx) {
  const [lead, users, campaigns, acts, messages] = await Promise.all([db.get('leads', leadId), db.getAll('users'), db.getAll('campaigns'), db.getAllByIndex('activities', 'entityId', leadId), db.getAll('messages')]);
  if (!lead) { toast('That lead no longer exists.', { type: 'error' }); return; }
  const w = ctx.canWriteRoute('leads');
  const camp = campaigns.find((c) => c.id === lead.campaignId);
  const msgs = messages.filter((m) => m.leadId === lead.id);
  return modal({
    title: lead.name, size: 'lg',
    content: (close) => {
      const closed = lead.status === 'converted' || lead.status === 'lost';
      const assignee = h('select', { id: 'ld-assignee', disabled: !w || closed, onchange: async (e) => { try { await svc.updateLeadFields(lead.id, { assigneeId: e.target.value }, ctx.user); toast('Assignee updated.'); } catch (err) { toastError(err); } } },
        h('option', { value: '' }, 'Unassigned'), users.filter((u) => u.active).map((u) => h('option', { value: u.id, selected: u.id === lead.assigneeId }, u.name)));
      const follow = h('input', { type: 'datetime-local', id: 'ld-follow', value: toDateTimeInput(lead.followUpAt), disabled: !w || closed });
      const saveFollow = h('button', { class: 'btn btn-sm', type: 'button', disabled: !w || closed, onclick: async (e) => withBusy(e.currentTarget, async () => { try { await svc.updateLeadFields(lead.id, { followUpAt: fromLocalInput(follow.value) }, ctx.user); toast(follow.value ? 'Follow-up scheduled.' : 'Follow-up cleared.'); } catch (err) { toastError(err); } }) }, 'Save');
      const note = h('textarea', { id: 'ld-note', rows: '2', maxlength: '1000', placeholder: 'Log a call, DM or visit…', 'aria-label': 'Activity note', disabled: !w });
      const log = h('ol', { class: 'activity-log' }, [...acts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((a) => h('li', null, h('p', null, a.summary), h('p', { class: 'hint' }, `${users.find((u) => u.id === a.actorId)?.name || 'System'} · ${formatDateTime(a.createdAt)}`))));
      const stageButtons = h('div', { class: 'stage-row', role: 'group', 'aria-label': 'Move stage' }, svc.PIPELINE.filter((s) => s !== 'converted' && s !== 'lost').map((s) => h('button', {
        class: `btn btn-sm ${lead.status === s ? 'btn-primary' : ''}`, type: 'button', 'aria-pressed': String(lead.status === s), disabled: !w || closed,
        onclick: async () => { try { await svc.moveLead(lead.id, s, ctx.user); toast(`Moved to ${label(s)}.`); close(true); } catch (err) { toastError(err); } }
      }, label(s))));
      return h('div', { class: 'lead-detail' },
        h('div', { class: 'lead-detail-head' },
          statusTag(lead.status), h('span', { class: `tag tag-${PRIORITY_TONE[lead.priority]}` }, `${label(lead.priority)} priority`),
          h('span', { class: 'tag' }, label(lead.interest)), h('span', { class: 'tag' }, label(lead.source)), camp ? h('span', { class: 'tag tag-lavender' }, camp.name) : null),
        h('dl', { class: 'facts facts-inline' },
          h('div', null, h('dt', null, 'Mobile'), h('dd', null, formatPhone(lead.phone))),
          h('div', null, h('dt', null, 'Email'), h('dd', null, lead.email || '—')),
          h('div', null, h('dt', null, 'Created'), h('dd', null, formatDateTime(lead.createdAt))),
          lead.convertedCustomerId ? h('div', null, h('dt', null, 'Customer'), h('dd', null, h('a', { href: `#/customers/${lead.convertedCustomerId}`, onclick: () => close() }, 'Open profile'))) : null,
          lead.lostReason ? h('div', null, h('dt', null, 'Lost because'), h('dd', null, lead.lostReason)) : null),
        lead.notes ? h('p', { class: 'notes-card' }, lead.notes) : null,
        h('div', { class: 'form-grid' },
          h('div', { class: 'field' }, h('label', { for: 'ld-assignee' }, 'Assigned to'), assignee),
          h('div', { class: 'field' }, h('label', { for: 'ld-follow' }, 'Follow-up'), h('div', { class: 'inline' }, follow, saveFollow))),
        h('h3', { class: 'h-small' }, 'Stage'), stageButtons,
        w && !closed ? h('div', { class: 'modal-actions start' },
          h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => { const r = await openConvertDialog(lead, ctx.user, ctx.navigate); if (r) close(true); } }, icon('check', { size: 18 }), 'Convert to customer'),
          h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { await markLost(lead, ctx.user); close(true); } }, 'Mark lost'),
          h('button', { class: 'btn', type: 'button', onclick: async () => { const r = await openLeadDialog({ actor: ctx.user, lead }); if (r) close(true); } }, icon('edit', { size: 18 }), 'Edit details')) : null,
        w && lead.status === 'lost' ? h('div', { class: 'modal-actions start' }, h('button', { class: 'btn', type: 'button', onclick: async () => { try { await svc.moveLead(lead.id, 'new', ctx.user); toast('Lead re-opened.'); close(true); } catch (err) { toastError(err); } } }, 'Re-open lead')) : null,
        h('h3', { class: 'h-small' }, 'Activity'),
        w ? h('form', { class: 'note-form', onsubmit: async (e) => { e.preventDefault(); await withBusy(e.submitter, async () => { try { await svc.addLeadNote(lead.id, note.value, ctx.user); toast('Activity logged.'); close(true); } catch (err) { toastError(err); } }); } }, note, h('button', { class: 'btn btn-sm btn-primary', type: 'submit' }, 'Log')) : null,
        msgs.length ? h('div', null, h('p', { class: 'eyebrow' }, 'WhatsApp (simulated)'), h('ul', { class: 'msg-list' }, msgs.map((m) => h('li', null, h('div', { class: 'bubble' }, m.body), h('p', { class: 'hint' }, statusTag(m.status), ` ${formatDateTime(m.sentAt || m.scheduledFor)}`, m.error ? ` · ${m.error}` : ''))))) : null,
        log.children.length ? log : h('p', { class: 'hint' }, 'No activity yet.'));
    }
  });
}

function leadCard(lead, users, ctx, campaigns) {
  const w = ctx.canWrite && lead.status !== 'converted';
  const user = users.get(lead.assigneeId);
  const move = h('select', { class: 'move-select', id: `move-${lead.id}`, 'aria-label': `Move ${lead.name} to stage`, disabled: !w,
    onchange: async (e) => {
      const to = e.target.value;
      if (to === lead.status) return;
      if (to === 'lost') { e.target.value = lead.status; await markLost(lead, ctx.user); return; }
      if (to === 'converted') { e.target.value = lead.status; await openConvertDialog(lead, ctx.user, ctx.navigate); return; }
      try { await svc.moveLead(lead.id, to, ctx.user); toast(`${lead.name} → ${label(to)}`); } catch (err) { e.target.value = lead.status; toastError(err); }
    } }, svc.PIPELINE.map((s) => h('option', { value: s, selected: s === lead.status }, s === lead.status ? `Stage: ${label(s)}` : `Move to ${label(s)}`)));
  const card = h('article', { class: `lead-card prio-${lead.priority}`, draggable: w ? 'true' : 'false', dataset: { id: lead.id }, 'aria-label': `${lead.name}, ${label(lead.interest)}, ${label(lead.priority)} priority` },
    h('button', { class: 'lead-card-main', type: 'button', onclick: () => openLeadDetail(lead.id, ctx) },
      h('span', { class: 'lead-card-top' }, h('strong', null, lead.name), user ? avatar(user.name, user.color || 'sage') : h('span', { class: 'tag' }, 'Unassigned')),
      h('span', { class: 'tag-row' }, h('span', { class: 'tag' }, label(lead.interest)), h('span', { class: 'tag tag-lavender' }, label(lead.source)), lead.campaignId ? h('span', { class: 'tag tag-peach' }, campaigns.get(lead.campaignId)?.name.split(' ').slice(0, 2).join(' ') || 'Campaign') : null),
      followTag(lead)),
    h('div', { class: 'lead-card-foot' }, h('span', { class: `prio-dot prio-${lead.priority}`, title: `${label(lead.priority)} priority` }, h('span', { class: 'visually-hidden' }, `${label(lead.priority)} priority`)), move));
  if (w) {
    card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', lead.id); e.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); });
    card.addEventListener('dragend', () => card.classList.remove('is-dragging'));
  }
  return card;
}

export default {
  title: 'Leads',
  async render(ctx) {
    if (ctx.query.get('view')) st.view = ctx.query.get('view');
    if (ctx.query.get('due')) st.due = true;
    const openId = ctx.query.get('open') || ctx.params[0];
    if (openId) {
      history.replaceState(null, '', '#/leads');
      setTimeout(() => openLeadDetail(openId, ctx), 50);
    }
    const [leads, usersArr, campaignsArr] = await Promise.all([db.getAll('leads'), db.getAll('users'), db.getAll('campaigns')]);
    const users = new Map(usersArr.map((u) => [u.id, u]));
    const campaigns = new Map(campaignsArr.map((c) => [c.id, c]));
    const filtered = leads.filter((l) =>
      matchesQuery(l, st.q, ['name', 'phone', 'email', 'notes']) &&
      (!st.source || l.source === st.source) && (!st.priority || l.priority === st.priority) &&
      (!st.assignee || (st.assignee === 'none' ? !l.assigneeId : l.assigneeId === st.assignee)) &&
      (st.view !== 'list' || !st.status || l.status === st.status) &&
      (!st.due || svc.isFollowUpDue(l)));
    const sel = (id, lbl, key, options) => h('label', { class: 'filter' }, h('span', null, lbl), h('select', { id, onchange: (e) => { st[key] = e.target.value; ctx.refresh(); } }, h('option', { value: '' }, 'All'), options.map((o) => h('option', { value: o.value, selected: o.value === st[key] }, o.label))));

    let body;
    if (st.view === 'report') {
      const rep = svc.conversionReport(leads, campaignsArr);
      const maxStage = Math.max(1, ...rep.byStage.map((s) => s.count));
      body = h('div', { class: 'report-grid' },
        h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Pipeline')),
          h('ul', { class: 'funnel' }, rep.byStage.map((s) => h('li', null, h('span', { class: 'funnel-label' }, label(s.status)), h('span', { class: 'funnel-bar' }, h('span', { style: { width: `${(s.count / maxStage) * 100}%` }, class: `fb-${s.status}` })), h('span', { class: 'mono' }, String(s.count))))),
          h('p', { class: 'big-stat' }, h('strong', null, `${rep.overall.rate}%`), ` overall conversion · ${rep.overall.converted} of ${rep.overall.total} leads`)),
        h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'By source')),
          dataTable({ caption: 'Conversion by source', columns: [
            { label: 'Source', render: (r) => label(r.source) }, { label: 'Leads', render: (r) => String(r.total) }, { label: 'Open', render: (r) => String(r.open) },
            { label: 'Converted', render: (r) => String(r.converted) }, { label: 'Lost', render: (r) => String(r.lost) }, { label: 'Rate', render: (r) => h('strong', null, `${r.rate}%`) }], rows: rep.bySource })),
        h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'By Instagram campaign')),
          dataTable({ caption: 'Conversion by campaign', columns: [
            { label: 'Campaign', render: (r) => r.name }, { label: 'Leads', render: (r) => String(r.total) }, { label: 'Converted', render: (r) => String(r.converted) }, { label: 'Rate', render: (r) => h('strong', null, `${r.rate}%`) }],
          rows: rep.byCampaign, empty: h('p', { class: 'hint pad' }, 'No campaign-attributed leads yet.') })));
    } else if (st.view === 'list') {
      body = dataTable({
        caption: 'Leads',
        columns: [
          { label: 'Lead', render: (l) => h('button', { class: 'link-btn person', type: 'button', onclick: () => openLeadDetail(l.id, ctx) }, h('strong', null, l.name), h('span', { class: 'sub' }, formatPhone(l.phone))) },
          { label: 'Interest', render: (l) => label(l.interest) },
          { label: 'Source', render: (l) => h('span', null, label(l.source), l.campaignId ? h('span', { class: 'sub' }, campaigns.get(l.campaignId)?.name) : null) },
          { label: 'Stage', render: (l) => statusTag(l.status) },
          { label: 'Priority', render: (l) => h('span', { class: `tag tag-${PRIORITY_TONE[l.priority]}` }, label(l.priority)) },
          { label: 'Owner', render: (l) => users.get(l.assigneeId)?.name || h('span', { class: 'hint' }, 'Unassigned') },
          { label: 'Follow-up', render: (l) => followTag(l) || h('span', { class: 'hint' }, '—') },
          { label: 'Created', render: (l) => relativeTime(l.createdAt) }
        ],
        rows: [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        empty: emptyState({ title: 'No leads match', text: 'Clear a filter or add a lead.', art: 'cat' })
      });
    } else {
      body = h('div', { class: 'board', role: 'list', 'aria-label': 'Lead pipeline' }, svc.PIPELINE.map((stage) => {
        const items = filtered.filter((l) => l.status === stage).sort((a, b) => (a.followUpAt || '9').localeCompare(b.followUpAt || '9'));
        const col = h('section', { class: `board-col col-${stage}`, role: 'listitem', 'aria-label': `${label(stage)}, ${items.length} leads`, dataset: { stage } },
          h('header', { class: 'board-col-head' }, h('h2', null, label(stage)), h('span', { class: 'count-pill' }, String(items.length))),
          h('div', { class: 'board-col-body' }, items.length ? items.map((l) => leadCard(l, users, ctx, campaigns)) : h('p', { class: 'board-empty' }, stage === 'new' ? 'New enquiries land here' : 'Drop leads here')));
        if (ctx.canWrite) {
          col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('is-over'); });
          col.addEventListener('dragleave', () => col.classList.remove('is-over'));
          col.addEventListener('drop', async (e) => {
            e.preventDefault(); col.classList.remove('is-over');
            const id = e.dataTransfer.getData('text/plain');
            const lead = leads.find((x) => x.id === id);
            if (!lead || lead.status === stage) return;
            if (stage === 'converted') { await openConvertDialog(lead, ctx.user, ctx.navigate); return; }
            if (stage === 'lost') { await markLost(lead, ctx.user); return; }
            try { await svc.moveLead(id, stage, ctx.user); toast(`${lead.name} → ${label(stage)}`); } catch (err) { toastError(err); }
          });
        }
        return col;
      }));
    }

    return h('div', { class: 'page page-leads' },
      pageHeader({
        eyebrow: 'People', title: 'Leads', lede: 'Every enquiry from Instagram, WhatsApp, the website and the counter — until it becomes a regular.',
        actions: ctx.canWrite ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openLeadDialog({ actor: ctx.user }) }, icon('plus', { size: 18 }), 'New lead')] : []
      }),
      ctx.canWrite ? null : readOnlyNote(),
      h('div', { class: 'toolbar' },
        segmented({ name: 'lead-view', label: 'View', value: st.view, onChange: (v) => { st.view = v; ctx.refresh(); }, options: [{ value: 'board', label: 'Board', icon: 'kanban' }, { value: 'list', label: 'List', icon: 'list' }, { value: 'report', label: 'Report', icon: 'filter' }] }),
        st.view !== 'report' ? searchBox({ id: 'lead-search', value: st.q, placeholder: 'Search leads', label: 'Search leads', onInput: (v) => { st.q = v; ctx.refresh(); } }) : null,
        st.view !== 'report' ? sel('lf-source', 'Source', 'source', ENUMS.leadSources.map((s) => ({ value: s, label: label(s) }))) : null,
        st.view !== 'report' ? sel('lf-assignee', 'Owner', 'assignee', [{ value: 'none', label: 'Unassigned' }, ...usersArr.map((u) => ({ value: u.id, label: u.name }))]) : null,
        st.view !== 'report' ? sel('lf-priority', 'Priority', 'priority', ENUMS.leadPriorities.map((s) => ({ value: s, label: label(s) }))) : null,
        st.view === 'list' ? sel('lf-status', 'Stage', 'status', svc.PIPELINE.map((s) => ({ value: s, label: label(s) }))) : null,
        st.view !== 'report' ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'lf-due', checked: st.due, onchange: (e) => { st.due = e.target.checked; ctx.refresh(); } }), 'Follow-up due') : null),
      st.view === 'board' && ctx.canWrite ? h('p', { class: 'hint' }, 'Drag cards between columns, or use each card’s “Move to” menu with the keyboard.') : null,
      body);
  }
};
