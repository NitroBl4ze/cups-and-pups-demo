/** Events — READ-ONLY view of website-owned events & registrations (no CMS duplication). */
import * as db from '../../../shared/db.js';
import { h, formatDateTime, formatTime, formatMoney, formatWeekday, relativeTime } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import { pageHeader, dataTable, statusTag, emptyState, segmented } from '../ui.js';

const st = { when: 'upcoming' };

export default {
  title: 'Events',
  async render(ctx) {
    const [events, regs, customers] = await Promise.all([db.getAll('events'), db.getAll('eventRegistrations'), db.getAll('customers')]);
    const cust = new Map(customers.map((c) => [c.id, c]));
    const now = new Date();
    const list = events.filter((e) => (st.when === 'upcoming' ? new Date(e.endAt || e.startAt) >= now : new Date(e.endAt || e.startAt) < now))
      .sort((a, b) => (st.when === 'upcoming' ? a.startAt.localeCompare(b.startAt) : b.startAt.localeCompare(a.startAt)));

    const cards = list.map((e) => {
      const r = regs.filter((x) => x.eventId === e.id && x.attendance !== 'cancelled');
      const tickets = r.reduce((s, x) => s + x.tickets, 0);
      const paid = r.filter((x) => x.paymentStatus === 'paid');
      const pending = r.filter((x) => x.paymentStatus === 'pending');
      const checkedIn = r.filter((x) => x.attendance === 'checked_in').reduce((s, x) => s + x.tickets, 0);
      const pct = e.capacity ? Math.min(100, Math.round((tickets / e.capacity) * 100)) : 0;
      return h('article', { class: `event-card cat-${e.category}` },
        h('div', { class: 'event-date big' }, h('strong', null, new Date(e.startAt).getDate()), h('span', null, new Date(e.startAt).toLocaleDateString('en-IN', { month: 'short' }))),
        h('div', { class: 'event-body' },
          h('h2', null, e.title, e.status !== 'published' ? h('span', { class: 'tag' }, label(e.status)) : null),
          h('p', { class: 'hint' }, `${formatWeekday(e.startAt)} · ${formatTime(e.startAt)}–${formatTime(e.endAt)} · ${e.venue} · ${e.pricePaise ? formatMoney(e.pricePaise) : 'Free'}`),
          h('p', null, e.description),
          h('div', { class: 'capacity' },
            h('div', { class: 'meter', role: 'progressbar', 'aria-label': 'Capacity booked', 'aria-valuemin': '0', 'aria-valuemax': String(e.capacity), 'aria-valuenow': String(tickets) }, h('span', { style: { width: `${pct}%` } })),
            h('span', null, `${tickets} / ${e.capacity} booked`)),
          h('ul', { class: 'event-stats' },
            h('li', null, h('strong', null, String(paid.length)), ' paid'),
            h('li', null, h('strong', null, String(pending.length)), ' payment pending'),
            h('li', null, h('strong', null, formatMoney(paid.reduce((s, x) => s + (x.amountPaise || 0), 0))), ' collected'),
            st.when === 'past' ? h('li', null, h('strong', null, String(checkedIn)), ' attended') : null),
          h('details', null, h('summary', null, `Registrations (${r.length})`),
            dataTable({
              caption: `Registrations for ${e.title}`,
              columns: [
                { label: 'Name', render: (x) => (x.customerId && ctx.can('customers') ? h('a', { href: `#/customers/${x.customerId}` }, x.name) : x.name) },
                { label: 'Tickets', render: (x) => String(x.tickets) },
                { label: 'Payment', render: (x) => statusTag(x.paymentStatus) },
                { label: 'Attendance', render: (x) => statusTag(x.attendance) },
                { label: 'Registered', render: (x) => relativeTime(x.createdAt) }
              ],
              rows: r,
              empty: h('p', { class: 'hint' }, 'No registrations yet.')
            }))));
    });

    return h('div', { class: 'page' },
      pageHeader({ eyebrow: 'Venue', title: 'Events', tone: 'peach', lede: 'Who’s coming, who’s paid, and how full the room is. Events are managed by the Website module.',
        actions: [h('a', { class: 'btn', href: '../website/admin.html', title: 'Website admin is owned by the Website developer' }, icon('external', { size: 18 }), 'Manage in website admin')] }),
      h('p', { class: 'note' }, icon('info', { size: 16 }), 'Read-only here. Events, registrations, payment and attendance are owned by the Website module (stores events and eventRegistrations). If the website admin page is not deployed yet, the link above will not resolve.'),
      h('div', { class: 'toolbar' }, segmented({ name: 'ev-when', label: 'Show', value: st.when, onChange: (v) => { st.when = v; ctx.refresh(); }, options: [{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }] })),
      cards.length ? h('div', { class: 'event-list' }, cards) : emptyState({ title: st.when === 'upcoming' ? 'No upcoming events' : 'No past events', art: 'calendar' }));
  }
};
