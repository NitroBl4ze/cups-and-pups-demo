/** Grooming — day/week calendar by groomer, appointment workflow, pets and services. */
import * as db from '../../../shared/db.js';
import { h, formatTime, formatDate, formatDateTime, formatWeekday, formatMoney, startOfDay, startOfWeek, addDays, isSameDay, toDateInput, matchesQuery, paiseToRupees } from '../../../shared/utils.js';
import { label, RULES } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import * as svc from '../services/grooming.js';
import { pageHeader, dataTable, statusTag, emptyState, toast, toastError, withBusy, tabs, modal, promptDialog, readOnlyNote, segmented, searchBox, field, formSubmit, avatar } from '../ui.js';
import { openAppointmentDialog, openPetDialog } from '../dialogs.js';

const st = { tab: 'calendar', mode: 'day', date: startOfDay(new Date()), q: '' };

const NEXT_ACTIONS = {
  pending: [['confirmed', 'Confirm', 'btn-primary', 'check']],
  confirmed: [['in_progress', 'Start groom', 'btn-primary', 'play'], ['pending', 'Back to pending', '', null]],
  in_progress: [['completed', 'Mark completed', 'btn-primary', 'check']],
  cancelled: [['pending', 'Re-open', '', 'refresh']],
  completed: []
};

export async function openAppointmentDetail(apptId, ctx) {
  const [a, pets, services, users, customers, orders] = await Promise.all([db.get('appointments', apptId), db.getAll('pets'), db.getAll('groomingServices'), db.getAll('users'), db.getAll('customers'), db.getAll('orders')]);
  if (!a) { toast('Appointment not found.', { type: 'error' }); return; }
  const pet = pets.find((p) => p.id === a.petId); const service = services.find((s) => s.id === a.serviceId);
  const groomer = users.find((u) => u.id === a.groomerId); const customer = customers.find((c) => c.id === a.customerId);
  const order = orders.find((o) => o.id === a.billingOrderId);
  const w = ctx.canWriteRoute('grooming');
  return modal({
    title: `${pet?.name || 'Pet'} · ${service?.name || 'Grooming'}`, className: 'modal-sage',
    content: (close) => {
      const act = (to, text, cls, ic) => h('button', { class: `btn ${cls}`, type: 'button', onclick: async (e) => withBusy(e.currentTarget, async () => {
        try {
          const r = await svc.setAppointmentStatus(a.id, to, ctx.user);
          toast(to === 'completed' ? `Completed — ${r.order?.orderNumber || 'order'} sent to billing; WhatsApp queued (simulated).` : to === 'confirmed' ? 'Confirmed — WhatsApp confirmation queued (simulated).' : `Moved to ${label(to)}.`);
          close(true);
        } catch (err) { toastError(err); }
      }) }, ic ? icon(ic, { size: 18 }) : null, text);
      return h('div', { class: 'appt-detail' },
        h('div', { class: 'appt-head' }, statusTag(a.status), h('span', { class: 'hint' }, `${formatWeekday(a.startAt)} · ${formatTime(a.startAt)}–${formatTime(a.endAt)}`)),
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Owner'), h('dd', null, ctx.can('customers') ? h('a', { href: `#/customers/${customer?.id}`, onclick: () => close() }, customer?.name) : customer?.name)),
          h('div', null, h('dt', null, 'Pet'), h('dd', null, `${pet?.name} · ${pet?.breed || label(pet?.species)}${pet?.ageYears != null ? ` · ${pet.ageYears} yr` : ''}`)),
          h('div', null, h('dt', null, 'Groomer'), h('dd', null, groomer?.name)),
          h('div', null, h('dt', null, 'Service'), h('dd', null, `${service?.name} · ${service?.durationMin} min · ${formatMoney(service?.pricePaise)}`)),
          pet?.preferences ? h('div', null, h('dt', null, 'Preferences'), h('dd', null, pet.preferences)) : null,
          a.notes ? h('div', null, h('dt', null, 'Notes'), h('dd', null, a.notes)) : null,
          a.cancelledReason && a.status === 'cancelled' ? h('div', null, h('dt', null, 'Cancelled'), h('dd', null, a.cancelledReason)) : null,
          order ? h('div', null, h('dt', null, 'Billing'), h('dd', null, h('span', { class: 'mono' }, order.orderNumber), ' ', statusTag(order.status), ` ${formatMoney(order.totalPaise)}`)) : null),
        w ? h('div', { class: 'modal-actions start' },
          (NEXT_ACTIONS[a.status] || []).map(([to, text, cls, ic]) => act(to, text, cls, ic)),
          ['pending', 'confirmed'].includes(a.status) ? h('button', { class: 'btn', type: 'button', onclick: async () => { const r = await openAppointmentDialog({ actor: ctx.user, appointment: a }); if (r) close(true); } }, icon('calendar', { size: 18 }), 'Reschedule / edit') : null,
          ['pending', 'confirmed', 'in_progress'].includes(a.status) ? h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
            const reason = await promptDialog({ title: 'Cancel appointment', label: 'Reason', placeholder: 'e.g. owner travelling', confirmLabel: 'Cancel appointment' });
            if (!reason) return;
            try { await svc.setAppointmentStatus(a.id, 'cancelled', ctx.user, { note: reason }); toast('Appointment cancelled.'); close(true); } catch (err) { toastError(err); }
          } }, 'Cancel') : null) : null,
        h('details', { class: 'history' }, h('summary', null, `History (${a.history?.length || 0})`),
          h('ol', { class: 'activity-log' }, (a.history || []).slice().reverse().map((x) => h('li', null, h('p', null, `${label(x.status)}${x.note ? ` — ${x.note}` : ''}`), h('p', { class: 'hint' }, `${users.find((u) => u.id === x.by)?.name || 'System'} · ${formatDateTime(x.at)}`))))));
    }
  });
}

function dayView(ctx, appts, maps, groomers) {
  const startH = RULES.groomingDayStartHour; const endH = RULES.groomingDayEndHour;
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const day = appts.filter((a) => isSameDay(a.startAt, st.date));
  const pxPerMin = 1.1;
  const nowLine = isSameDay(new Date(), st.date) ? (() => { const n = new Date(); const mins = (n.getHours() - startH) * 60 + n.getMinutes(); return mins >= 0 && mins <= (endH - startH) * 60 ? h('div', { class: 'now-line', style: { top: `${mins * pxPerMin}px` }, 'aria-hidden': 'true' }) : null; })() : null;
  return h('div', null,
    h('div', { class: 'cal-day', style: { '--cal-cols': String(groomers.length) } },
      h('div', { class: 'cal-hours', 'aria-hidden': 'true' }, hours.map((hr) => h('span', { style: { height: `${60 * pxPerMin}px` } }, formatTime(new Date(2026, 0, 1, hr))))),
      groomers.map((g) => {
        const mine = day.filter((a) => a.groomerId === g.id);
        return h('section', { class: 'cal-col', 'aria-label': `${g.name}, ${mine.length} appointments` },
          h('header', { class: 'cal-col-head' }, avatar(g.name, g.color || 'sage'), h('strong', null, g.name)),
          h('div', { class: 'cal-track', style: { height: `${(endH - startH) * 60 * pxPerMin}px` } },
            nowLine ? nowLine.cloneNode() : null,
            ctx.canWrite ? hours.map((hr) => h('button', { class: 'cal-slot', type: 'button', style: { top: `${(hr - startH) * 60 * pxPerMin}px`, height: `${60 * pxPerMin}px` }, 'aria-label': `Book ${g.name} at ${formatTime(new Date(2026, 0, 1, hr))}`, tabindex: '-1',
              onclick: () => { const d = new Date(st.date); d.setHours(hr, 0, 0, 0); openAppointmentDialog({ actor: ctx.user, date: d, groomerId: g.id }); } })) : null,
            mine.map((a) => {
              const s = new Date(a.startAt); const e = new Date(a.endAt);
              const top = ((s.getHours() - startH) * 60 + s.getMinutes()) * pxPerMin;
              const height = Math.max(26, ((e - s) / 60000) * pxPerMin - 3);
              return h('button', { class: `cal-appt st-${a.status}`, type: 'button', style: { top: `${top}px`, height: `${height}px` }, onclick: () => openAppointmentDetail(a.id, ctx),
                'aria-label': `${formatTime(a.startAt)} ${maps.pets.get(a.petId)?.name}, ${maps.svcs.get(a.serviceId)?.name}, ${label(a.status)}` },
              h('span', { class: 'cal-appt-time' }, `${formatTime(a.startAt)}`), h('strong', null, maps.pets.get(a.petId)?.name || 'Pet'), h('span', null, maps.svcs.get(a.serviceId)?.name), h('span', { class: 'cal-appt-status' }, label(a.status)));
            })));
      })),
    day.length ? null : h('p', { class: 'hint center' }, 'No appointments this day — tap an empty slot to book.'));
}

function weekView(ctx, appts, maps) {
  const start = startOfWeek(st.date);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  return h('div', { class: 'cal-week' }, days.map((d) => {
    const list = appts.filter((a) => isSameDay(a.startAt, d)).sort((a, b) => a.startAt.localeCompare(b.startAt));
    return h('section', { class: `week-day ${isSameDay(d, new Date()) ? 'is-today' : ''}`, 'aria-label': `${formatWeekday(d)}, ${list.length} appointments` },
      h('header', null, h('button', { class: 'link-btn', type: 'button', onclick: () => { st.date = startOfDay(d); st.mode = 'day'; ctx.refresh(); } }, h('span', null, d.toLocaleDateString('en-IN', { weekday: 'short' })), h('strong', null, String(d.getDate())))),
      list.length ? h('ul', null, list.map((a) => h('li', null, h('button', { class: `week-appt st-${a.status}`, type: 'button', onclick: () => openAppointmentDetail(a.id, ctx) },
        h('span', { class: 'mono' }, formatTime(a.startAt)), h('strong', null, maps.pets.get(a.petId)?.name), h('span', null, maps.svcs.get(a.serviceId)?.name), h('span', { class: 'hint' }, maps.users.get(a.groomerId)?.name.split(' ')[0]))))) : h('p', { class: 'hint' }, 'Free'));
  }));
}

function openServiceDialog(actor, s) {
  return modal({
    title: s ? `Edit ${s.name}` : 'New service', size: 'sm', className: 'modal-sage',
    content: (close) => {
      const form = h('form', { novalidate: true },
        field({ label: 'Name', name: 'name', value: s?.name || '', required: true, maxlength: '60' }).el,
        field({ label: 'Duration (minutes)', name: 'durationMin', type: 'number', min: '10', max: '480', step: '5', value: s?.durationMin ?? 60, required: true }).el,
        field({ label: 'Price (₹, provisional)', name: 'price', inputmode: 'decimal', value: s ? paiseToRupees(s.pricePaise) : '', required: true }).el,
        field({ label: 'Description', name: 'description', value: s?.description || '', maxlength: '200' }).el,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: s ? s.active : true }), 'Available to book'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => { await svc.saveService({ ...v, id: s?.id }, actor); toast('Service saved.'); close(true); });
      return form;
    }
  });
}

export default {
  title: 'Grooming',
  async render(ctx) {
    const openId = ctx.query.get('open');
    if (openId) { history.replaceState(null, '', '#/grooming'); setTimeout(() => openAppointmentDetail(openId, ctx), 50); }
    const [appts, pets, services, users, customers] = await Promise.all([db.getAll('appointments'), db.getAll('pets'), db.getAll('groomingServices'), db.getAll('users'), db.getAll('customers')]);
    const maps = { pets: new Map(pets.map((p) => [p.id, p])), svcs: new Map(services.map((s) => [s.id, s])), users: new Map(users.map((u) => [u.id, u])), custs: new Map(customers.map((c) => [c.id, c])) };
    const groomers = users.filter((u) => u.role === 'grooming' && u.active);
    const w = ctx.canWrite;

    const calendar = () => {
      const shift = (n) => { st.date = startOfDay(addDays(st.date, st.mode === 'day' ? n : n * 7)); ctx.refresh(); };
      const visible = st.mode === 'day' ? appts.filter((a) => isSameDay(a.startAt, st.date)) : appts.filter((a) => { const t = new Date(a.startAt); const s = startOfWeek(st.date); return t >= s && t < addDays(s, 7); });
      const counts = visible.reduce((acc, a) => { acc[a.status] = (acc[a.status] || 0) + 1; return acc; }, {});
      return h('div', null,
        h('div', { class: 'cal-toolbar' },
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn-icon btn-sm', type: 'button', 'aria-label': st.mode === 'day' ? 'Previous day' : 'Previous week', onclick: () => shift(-1) }, icon('chevronLeft', { size: 18 })),
            h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { st.date = startOfDay(new Date()); ctx.refresh(); } }, 'Today'),
            h('button', { class: 'btn btn-icon btn-sm', type: 'button', 'aria-label': st.mode === 'day' ? 'Next day' : 'Next week', onclick: () => shift(1) }, icon('chevronRight', { size: 18 })),
            h('input', { type: 'date', id: 'cal-date', value: toDateInput(st.date), 'aria-label': 'Jump to date', onchange: (e) => { if (e.target.value) { st.date = startOfDay(new Date(`${e.target.value}T00:00:00`)); ctx.refresh(); } } })),
          h('h2', { class: 'cal-title' }, st.mode === 'day' ? formatWeekday(st.date) : `Week of ${formatDate(startOfWeek(st.date))}`),
          segmented({ name: 'cal-mode', label: 'Calendar view', value: st.mode, onChange: (v) => { st.mode = v; ctx.refresh(); }, options: [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }] })),
        h('p', { class: 'cal-legend' }, ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled'].map((s) => h('span', { class: `legend st-${s}` }, `${label(s)} ${counts[s] || 0}`))),
        st.mode === 'day' ? dayView(ctx, appts, maps, groomers) : weekView(ctx, appts, maps));
    };

    const petsTab = () => {
      const list = pets.filter((p) => !p.archived).filter((p) => matchesQuery({ ...p, owner: maps.custs.get(p.ownerId)?.name || '' }, st.q, ['name', 'breed', 'owner'])).sort((a, b) => a.name.localeCompare(b.name));
      return h('div', null,
        h('div', { class: 'toolbar' }, searchBox({ id: 'pet-search', value: st.q, placeholder: 'Pet, breed or owner', label: 'Search pets', onInput: (v) => { st.q = v; ctx.refresh(); } }),
          w ? h('button', { class: 'btn btn-sage', type: 'button', onclick: () => openPetDialog({ actor: ctx.user }) }, icon('plus', { size: 18 }), 'Add pet') : null),
        dataTable({
          caption: 'Pets',
          columns: [
            { label: 'Pet', render: (p) => h('span', { class: 'person' }, h('span', { class: 'pet-badge sm', 'aria-hidden': 'true' }, icon('paw', { size: 14 })), h('span', null, h('strong', null, p.name), h('span', { class: 'sub' }, `${label(p.species)} · ${p.breed || 'mixed'}`))) },
            { label: 'Owner', render: (p) => (ctx.can('customers') ? h('a', { href: `#/customers/${p.ownerId}` }, maps.custs.get(p.ownerId)?.name || '—') : maps.custs.get(p.ownerId)?.name || '—') },
            { label: 'Age', render: (p) => (p.ageYears != null ? `${p.ageYears} yr` : '—') },
            { label: 'Preferences', render: (p) => h('span', { class: 'clamp' }, p.preferences || '—') },
            { label: 'Grooms', render: (p) => String(appts.filter((a) => a.petId === p.id && a.status === 'completed').length) },
            { label: 'Next visit', render: (p) => { const n = appts.filter((a) => a.petId === p.id && ['pending', 'confirmed'].includes(a.status) && new Date(a.startAt) > new Date()).sort((a, b) => a.startAt.localeCompare(b.startAt))[0]; return n ? formatDateTime(n.startAt) : '—'; } },
            { label: '', className: 'actions-col', render: (p) => (w ? h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPetDialog({ actor: ctx.user, pet: p }) }, 'Edit'), h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: () => openAppointmentDialog({ actor: ctx.user, customerId: p.ownerId }) }, 'Book')) : null) }
          ],
          rows: list,
          empty: emptyState({ title: 'No pets found', art: 'pup' })
        }));
    };

    const servicesTab = () => h('div', null,
      dataTable({
        caption: 'Grooming services',
        columns: [
          { label: 'Service', render: (s) => h('span', null, h('strong', null, s.name), h('span', { class: 'sub' }, s.description)) },
          { label: 'Duration', render: (s) => `${s.durationMin} min` },
          { label: 'Price', render: (s) => h('span', { class: 'mono' }, formatMoney(s.pricePaise)) },
          { label: 'Status', render: (s) => statusTag(s.active ? 'active' : 'ended', s.active ? 'Bookable' : 'Hidden') },
          { label: '', className: 'actions-col', render: (s) => (w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openServiceDialog(ctx.user, s) }, 'Edit') : null) }
        ],
        rows: services
      }),
      w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openServiceDialog(ctx.user, null) }, icon('plus', { size: 16 }), 'Add service') : null,
      h('p', { class: 'hint' }, 'Workflow and prices are provisional demo values.'));

    return h('div', { class: 'page page-grooming' },
      pageHeader({ eyebrow: 'Salon', title: 'Grooming', tone: 'sage', lede: 'Bubbles, brushes and happy tails — booked without double-booking anyone.',
        actions: w ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openAppointmentDialog({ actor: ctx.user, date: st.date }) }, icon('plus', { size: 18 }), 'Book appointment')] : [] }),
      w ? null : readOnlyNote(),
      tabs({ active: st.tab, onChange: (t) => { st.tab = t; ctx.refresh(); }, label: 'Grooming sections', items: [
        { id: 'calendar', label: 'Calendar', icon: 'calendar', render: calendar },
        { id: 'pets', label: 'Pets', icon: 'paw', count: pets.filter((p) => !p.archived).length, render: petsTab },
        { id: 'services', label: 'Services', icon: 'scissors', count: services.length, render: servicesTab }] }));
  }
};
