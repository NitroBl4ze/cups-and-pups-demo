/** Customers — searchable list with filters, and the full customer profile + timeline. */
import * as db from '../../../shared/db.js';
import { h, formatDate, formatDateTime, formatPhone, formatMoney, relativeTime, matchesQuery, hoursLabel, formatDuration } from '../../../shared/utils.js';
import { ENUMS, label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import { effectiveMembershipStatus, gamingBalance } from '../../../shared/transactions.js';
import * as svc from '../services/customers.js';
import { pageHeader, dataTable, statusTag, interestTags, avatar, emptyState, searchBox, toast, toastError, confirmDialog, withBusy, readOnlyNote, segmented } from '../ui.js';
import { openCustomerDialog, openPetDialog, openMembershipDialog, openAppointmentDialog } from '../dialogs.js';

const listState = { q: '', interest: '', membership: '', source: '', archived: false, sort: 'recent', limit: 40 };

async function renderList(ctx) {
  const [customers, memberships] = await Promise.all([db.getAll('customers'), db.getAll('memberships')]);
  const memByCustomer = new Map();
  for (const m of memberships) { if (!memByCustomer.has(m.customerId)) memByCustomer.set(m.customerId, []); memByCustomer.get(m.customerId).push(m); }
  const filtered = customers.filter((c) =>
    (listState.archived ? c.archived : !c.archived) &&
    matchesQuery(c, listState.q, ['name', 'phone', 'email']) &&
    (!listState.interest || c.interests.includes(listState.interest)) &&
    (!listState.source || c.source === listState.source) &&
    (!listState.membership || svc.membershipSummary(memByCustomer.get(c.id)) === listState.membership));
  filtered.sort((a, b) => (listState.sort === 'name' ? a.name.localeCompare(b.name) : b.registeredAt.localeCompare(a.registeredAt)));
  const shown = filtered.slice(0, listState.limit);

  const select = (id, lbl, value, options, key) => h('label', { class: 'filter' }, h('span', null, lbl),
    h('select', { id, onchange: (e) => { listState[key] = e.target.value; listState.limit = 40; ctx.refresh(); } },
      h('option', { value: '' }, 'All'), options.map((o) => h('option', { value: o, selected: o === value }, label(o)))));

  const table = dataTable({
    caption: 'Customers',
    columns: [
      { label: 'Customer', render: (c) => h('a', { class: 'person', href: `#/customers/${c.id}` }, avatar(c.name, c.archived ? 'sage' : 'peach'), h('span', null, h('strong', null, c.name), h('span', { class: 'sub' }, c.email || '—'))) },
      { label: 'Mobile', render: (c) => h('span', { class: 'mono nowrap' }, formatPhone(c.phone)) },
      { label: 'Interests', render: (c) => interestTags(c.interests) },
      { label: 'Membership', render: (c) => { const s = svc.membershipSummary(memByCustomer.get(c.id)); return s === 'none' ? h('span', { class: 'hint' }, '—') : statusTag(s); } },
      { label: 'Source', render: (c) => label(c.source) },
      { label: 'Since', render: (c) => h('span', { class: 'nowrap' }, formatDate(c.registeredAt)) }
    ],
    rows: shown,
    rowAttrs: (c) => ({ class: c.archived ? 'is-archived' : '' }),
    empty: emptyState({ title: listState.q || listState.interest || listState.membership || listState.source ? 'No customers match' : (listState.archived ? 'No archived customers' : 'No customers yet'), text: listState.q ? `Nothing for “${listState.q}”. Try a phone number or part of a name.` : 'Add the first regular and they’ll show up here.', art: 'pup' })
  });

  return h('div', { class: 'page' },
    pageHeader({
      eyebrow: 'People', title: 'Customers', lede: 'One profile per person — café regulars, pet parents, players and event-goers.',
      actions: ctx.canWrite ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => { const c = await openCustomerDialog({ actor: ctx.user }); if (c) ctx.navigate(`customers/${c.id}`); } }, icon('plus', { size: 18 }), 'New customer')] : []
    }),
    ctx.canWrite ? null : readOnlyNote(),
    h('div', { class: 'toolbar' },
      searchBox({ id: 'customer-search', value: listState.q, placeholder: 'Search name, phone or email', label: 'Search customers', onInput: (v) => { listState.q = v; listState.limit = 40; ctx.refresh(); } }),
      select('f-interest', 'Interest', listState.interest, ENUMS.interests, 'interest'),
      select('f-membership', 'Membership', listState.membership, ['active', 'expired', 'suspended', 'none'], 'membership'),
      select('f-source', 'Source', listState.source, ENUMS.customerSources, 'source'),
      segmented({ name: 'cust-sort', label: 'Sort', value: listState.sort, onChange: (v) => { listState.sort = v; ctx.refresh(); }, options: [{ value: 'recent', label: 'Newest' }, { value: 'name', label: 'A–Z' }] }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'f-archived', checked: listState.archived, onchange: (e) => { listState.archived = e.target.checked; ctx.refresh(); } }), 'Archived')),
    h('p', { class: 'result-count', role: 'status' }, `${filtered.length} customer${filtered.length === 1 ? '' : 's'}`),
    table,
    filtered.length > shown.length ? h('div', { class: 'center' }, h('button', { class: 'btn', type: 'button', onclick: () => { listState.limit += 40; ctx.refresh(); } }, `Show more (${filtered.length - shown.length} left)`)) : null);
}

const profileState = { tab: 'timeline' };

async function renderProfile(ctx, id) {
  const p = await svc.getCustomerProfile(id);
  if (!p) return h('div', { class: 'page' }, emptyState({ title: 'Customer not found', text: 'They may have been removed by a data reset or import.', art: 'cat', action: h('a', { class: 'btn btn-primary', href: '#/customers' }, 'Back to customers') }));
  const c = p.customer;
  const svcMap = new Map(p.services.map((s) => [s.id, s]));
  const petMap = new Map(p.pets.map((x) => [x.id, x]));
  const evMap = new Map(p.events.map((x) => [x.id, x]));
  const stnMap = new Map(p.stations.map((x) => [x.id, x]));
  const userMap = new Map(p.users.map((x) => [x.id, x]));
  const w = ctx.canWrite;
  const memStatus = svc.membershipSummary(p.memberships);
  const spend = p.payments.filter((x) => x.status === 'captured').reduce((s, x) => s + x.amountPaise, 0);

  const actions = [];
  if (w) {
    actions.push(h('button', { class: 'btn', type: 'button', onclick: async () => { if (await openCustomerDialog({ actor: ctx.user, customer: c })) ctx.refresh(); } }, icon('edit', { size: 18 }), 'Edit'));
    actions.push(h('button', { class: 'btn', type: 'button', onclick: async (e) => {
      const archiving = !c.archived;
      if (archiving && !(await confirmDialog({ title: `Archive ${c.name}?`, message: 'Archived customers are hidden from lists and pickers. Their history stays intact and you can restore them any time.', confirmLabel: 'Archive', danger: true }))) return;
      await withBusy(e.currentTarget, async () => { try { await svc.setArchived(c.id, archiving, ctx.user); toast(archiving ? 'Customer archived.' : 'Customer restored.'); } catch (err) { toastError(err); } });
    } }, icon('archive', { size: 18 }), c.archived ? 'Restore' : 'Archive'));
  }

  const quick = [];
  if (ctx.canWriteRoute('grooming') && !c.archived) {
    quick.push(h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: () => openAppointmentDialog({ actor: ctx.user, customerId: c.id }) }, icon('scissors', { size: 16 }), 'Book grooming'));
  }
  if (ctx.canWriteRoute('grooming') || w) quick.push(h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: () => openPetDialog({ actor: ctx.user, ownerId: c.id }) }, icon('paw', { size: 16 }), 'Add pet'));
  if (ctx.canWriteRoute('memberships') && !c.archived) quick.push(h('button', { class: 'btn btn-sm btn-peach', type: 'button', onclick: async () => { const m = await openMembershipDialog({ actor: ctx.user, customerId: c.id }); if (m) ctx.navigate(`memberships/${m.id}`); } }, icon('card', { size: 16 }), 'Issue pass'));

  const noteInput = h('textarea', { id: 'profile-note', rows: '2', maxlength: '1000', placeholder: 'Called about…, prefers…, allergic to…', 'aria-label': 'New note' });
  const noteForm = w ? h('form', { class: 'note-form', onsubmit: async (e) => {
    e.preventDefault();
    await withBusy(e.submitter, async () => { try { await svc.addNote(c.id, noteInput.value, ctx.user); noteInput.value = ''; toast('Note added.'); } catch (err) { toastError(err); } });
  } }, noteInput, h('button', { class: 'btn btn-sm btn-primary', type: 'submit' }, 'Add note')) : null;

  const timeline = svc.buildTimeline(p);
  const section = (title, ic, count, body, more = null) => h('section', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', null, icon(ic), title, count != null ? h('span', { class: 'count-pill' }, String(count)) : null), more), body);

  const views = {
    timeline: () => h('div', null, noteForm,
      timeline.length ? h('ol', { class: 'profile-timeline' }, timeline.slice(0, 80).map((t) => h('li', { class: `pt-${t.kind}` },
        h('span', { class: 'pt-icon', 'aria-hidden': 'true' }, icon(t.icon, { size: 16 })),
        h('div', { class: 'pt-body' }, h('p', null, t.title), h('p', { class: 'hint' }, formatDateTime(t.at), t.amount ? ` · ${formatMoney(t.amount)}` : '', t.seconds ? ` · ${formatDuration(t.seconds)}` : '')),
        t.status ? statusTag(t.status) : null))) : emptyState({ title: 'No history yet', art: 'cup' })),
    pets: () => p.pets.length ? h('ul', { class: 'pet-list' }, p.pets.map((pet) => {
      const visits = p.appointments.filter((a) => a.petId === pet.id && a.status === 'completed').length;
      return h('li', { class: 'pet' },
        h('span', { class: 'pet-badge', 'aria-hidden': 'true' }, icon('paw', { size: 20 })),
        h('div', null, h('h3', null, pet.name), h('p', { class: 'hint' }, `${label(pet.species)} · ${pet.breed || 'mixed'}${pet.ageYears != null ? ` · ${pet.ageYears} yr` : ''} · ${visits} groom${visits === 1 ? '' : 's'}`), pet.preferences ? h('p', null, pet.preferences) : null),
        (w || ctx.canWriteRoute('grooming')) ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPetDialog({ actor: ctx.user, pet }) }, icon('edit', { size: 16 }), 'Edit') : null);
    })) : emptyState({ title: 'No pets on file', text: 'Add a pet to book grooming.', art: 'pup' }),
    grooming: () => dataTable({
      caption: 'Grooming appointments',
      columns: [
        { label: 'When', render: (a) => formatDateTime(a.startAt) },
        { label: 'Pet', render: (a) => petMap.get(a.petId)?.name || '—' },
        { label: 'Service', render: (a) => svcMap.get(a.serviceId)?.name || '—' },
        { label: 'Groomer', render: (a) => userMap.get(a.groomerId)?.name || '—' },
        { label: 'Status', render: (a) => statusTag(a.status) }
      ],
      rows: [...p.appointments].sort((a, b) => b.startAt.localeCompare(a.startAt)),
      empty: emptyState({ title: 'No grooming yet', art: 'pup' })
    }),
    passes: () => p.memberships.length ? h('ul', { class: 'pass-rows' }, p.memberships.map((m) => {
      const st = effectiveMembershipStatus(m); const bal = gamingBalance(m);
      return h('li', null, h('a', { href: `#/memberships/${m.id}`, class: 'mono strong' }, m.code), statusTag(st), h('span', null, `${label(m.type)} · until ${formatDate(m.expiresAt)}`), h('span', { class: 'hint' }, `${m.stamps} stamps · ${bal.purchased ? `${hoursLabel(bal.available)} studio time` : 'no studio time'}`));
    })) : emptyState({ title: 'No passes', text: 'Issue a pass to start collecting stamps.', art: 'cup' }),
    gaming: () => dataTable({
      caption: 'Gaming sessions',
      columns: [
        { label: 'Started', render: (s) => formatDateTime(s.startedAt) },
        { label: 'Station', render: (s) => stnMap.get(s.stationId)?.name || '—' },
        { label: 'Time', render: (s) => (s.status === 'ended' ? formatDuration(s.chargedSeconds) : 'running') },
        { label: 'Status', render: (s) => h('span', null, statusTag(s.status), s.flagged ? h('span', { class: 'tag tag-danger' }, 'flagged') : null) }
      ],
      rows: [...p.sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
      empty: emptyState({ title: 'No gaming history', art: 'controller' })
    }),
    cafe: () => dataTable({
      caption: 'Purchases',
      columns: [
        { label: 'Date', render: (o) => formatDateTime(o.createdAt) },
        { label: 'Order', render: (o) => h('span', { class: 'mono' }, o.orderNumber) },
        { label: 'Items', render: (o) => o.lines.map((l) => `${l.qty}× ${l.name}`).join(', ') },
        { label: 'Total', render: (o) => h('span', { class: 'mono' }, formatMoney(o.totalPaise)) },
        { label: 'Status', render: (o) => statusTag(o.status) }
      ],
      rows: [...p.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      empty: emptyState({ title: 'No purchases yet', art: 'cup' })
    }),
    events: () => dataTable({
      caption: 'Event registrations',
      columns: [
        { label: 'Event', render: (r) => evMap.get(r.eventId)?.title || '—' },
        { label: 'Date', render: (r) => formatDateTime(evMap.get(r.eventId)?.startAt) },
        { label: 'Tickets', render: (r) => String(r.tickets) },
        { label: 'Payment', render: (r) => statusTag(r.paymentStatus) },
        { label: 'Attendance', render: (r) => statusTag(r.attendance) }
      ],
      rows: p.registrations,
      empty: emptyState({ title: 'No event registrations', art: 'calendar' })
    }),
    messages: () => p.messages.length ? h('ul', { class: 'msg-list' }, [...p.messages].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((m) => h('li', null,
      h('div', { class: 'bubble' }, m.body), h('p', { class: 'hint' }, `${label(m.trigger)} · ${formatDateTime(m.sentAt || m.scheduledFor)} · `, statusTag(m.status), m.error ? ` ${m.error}` : '')))) : emptyState({ title: 'No messages', text: 'Automated WhatsApp messages (simulated) will appear here.', art: 'inbox' })
  };
  const tabDefs = [
    ['timeline', 'Timeline', timeline.length], ['pets', 'Pets', p.pets.length], ['grooming', 'Grooming', p.appointments.length], ['passes', 'Passes', p.memberships.length],
    ['gaming', 'Gaming', p.sessions.length], ['cafe', 'Purchases', p.orders.length], ['events', 'Events', p.registrations.length], ['messages', 'Messages', p.messages.length]
  ];
  if (!views[profileState.tab]) profileState.tab = 'timeline';
  const tabList = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Customer history' }, tabDefs.map(([k, l, n]) => h('button', {
    class: 'tab', role: 'tab', type: 'button', id: `ptab-${k}`, 'aria-selected': String(profileState.tab === k), tabindex: profileState.tab === k ? '0' : '-1', 'aria-controls': 'ptab-panel',
    onclick: () => { profileState.tab = k; ctx.refresh(); }
  }, l, h('span', { class: 'tab-count' }, String(n)))));
  tabList.addEventListener('keydown', (e) => {
    const keys = tabDefs.map((t) => t[0]); const i = keys.indexOf(profileState.tab);
    let n = null;
    if (e.key === 'ArrowRight') n = (i + 1) % keys.length;
    if (e.key === 'ArrowLeft') n = (i - 1 + keys.length) % keys.length;
    if (n != null) { e.preventDefault(); profileState.tab = keys[n]; ctx.refresh(); setTimeout(() => document.getElementById(`ptab-${keys[n]}`)?.focus(), 60); }
  });

  return h('div', { class: 'page page-profile' },
    h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/customers' }, 'Customers'), h('span', { 'aria-hidden': 'true' }, ' / '), h('span', { 'aria-current': 'page' }, c.name)),
    h('header', { class: 'profile-head' },
      avatar(c.name, 'butter'),
      h('div', { class: 'profile-id' },
        h('h1', { class: 'page-title', tabindex: '-1' }, c.name, c.archived ? h('span', { class: 'tag' }, 'Archived') : null),
        h('p', { class: 'profile-contact' },
          c.phone ? h('span', null, icon('phone', { size: 16 }), formatPhone(c.phone)) : null,
          c.email ? h('span', null, icon('mail', { size: 16 }), c.email) : null),
        interestTags(c.interests)),
      h('div', { class: 'page-actions' }, actions)),
    ctx.canWrite ? null : readOnlyNote(),
    h('div', { class: 'profile-grid' },
      h('aside', { class: 'profile-facts' },
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Customer since'), h('dd', null, formatDate(c.registeredAt))),
          h('div', null, h('dt', null, 'Source'), h('dd', null, label(c.source))),
          h('div', null, h('dt', null, 'Prefers'), h('dd', null, label(c.contactPreference))),
          h('div', null, h('dt', null, 'Membership'), h('dd', null, memStatus === 'none' ? 'None' : statusTag(memStatus))),
          h('div', null, h('dt', null, 'WhatsApp consent'), h('dd', null, c.consent?.whatsapp ? 'Yes' : h('strong', { class: 'warn' }, 'No — automations skip'))),
          h('div', null, h('dt', null, 'Marketing consent'), h('dd', null, c.consent?.marketing ? 'Yes' : 'No')),
          h('div', null, h('dt', null, 'Lifetime spend'), h('dd', { class: 'mono' }, formatMoney(spend))),
          p.leads.length ? h('div', null, h('dt', null, 'Converted from'), h('dd', null, p.leads.map((l) => `${label(l.source)} lead`).join(', '))) : null),
        c.notes ? h('div', { class: 'notes-card' }, h('h3', { class: 'h-small' }, 'Notes'), h('p', null, c.notes)) : null,
        quick.length ? h('div', { class: 'quick-stack' }, quick) : null),
      h('div', { class: 'profile-main' }, tabList, h('div', { class: 'tab-panel', role: 'tabpanel', id: 'ptab-panel', 'aria-labelledby': `ptab-${profileState.tab}`, tabindex: '0' }, views[profileState.tab]()))));
}

export default {
  title: 'Customers',
  render(ctx) {
    if (ctx.params[0]) return renderProfile(ctx, ctx.params[0]);
    return renderList(ctx);
  }
};
