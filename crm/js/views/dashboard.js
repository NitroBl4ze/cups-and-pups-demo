/** Dashboard — Today's Work, the day in numbers, salon & studio at a glance. */
import { h, formatMoney, formatTime, formatDate, formatDateShort, formatWeekday, relativeTime, daysBetween, formatClock, hoursLabel, formatDuration } from '../../../shared/utils.js';
import { icon, illustration } from '../../../shared/icons.js';
import { label } from '../../../shared/config.js';
import { gamingBalance } from '../../../shared/transactions.js';
import { loadDashboard } from '../services/dashboard.js';
import { elapsedSeconds, remainingSeconds } from '../services/gaming.js';
import { setAppointmentStatus } from '../services/grooming.js';
import { retryMessage } from '../services/automation.js';
import { statusTag, toast, toastError, withBusy, avatar } from '../ui.js';
import { openCustomerDialog, openLeadDialog, openMembershipDialog, openAppointmentDialog, openStartSessionDialog } from '../dialogs.js';

function greeting(d = new Date()) {
  const hr = d.getHours();
  return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

export default {
  title: 'Dashboard',
  async render(ctx) {
    const { data: d, metrics: m } = await loadDashboard(new Date());
    const by = (arr) => new Map(arr.map((x) => [x.id, x]));
    const pets = by(d.pets); const svcs = by(d.groomingServices); const users = by(d.users); const custs = by(d.customers); const stations = by(d.gamingStations); const mems = by(d.memberships);
    const first = ctx.user.name.split(' ')[0];

    /* ---- summary sentence ---- */
    const bits = [];
    if (ctx.can('grooming')) bits.push(`${m.todaysAppointments.length} grooming appointment${m.todaysAppointments.length === 1 ? '' : 's'}`);
    if (ctx.can('gaming')) bits.push(`${m.openSessions.length} studio session${m.openSessions.length === 1 ? '' : 's'} on the floor`);
    if (ctx.can('leads')) bits.push(`${m.followUps.length} follow-up${m.followUps.length === 1 ? '' : 's'} waiting`);
    if (ctx.can('events') && m.upcomingEvents[0]) bits.push(`${m.upcomingEvents[0].title} ${relativeTime(m.upcomingEvents[0].startAt)}`);
    const sentence = bits.length ? `Today: ${bits.slice(0, -1).join(', ')}${bits.length > 1 ? ' and ' : ''}${bits[bits.length - 1]}.` : 'Here’s what’s happening today.';

    /* ---- today's work ---- */
    const work = [];
    const act = (text, btnText, fn, opts = {}) => work.push({ text, btnText, fn, ...opts });
    if (ctx.can('grooming')) {
      for (const a of m.pendingAppointments) {
        act(`Confirm ${pets.get(a.petId)?.name || 'pet'}’s ${svcs.get(a.serviceId)?.name.toLowerCase() || 'appointment'} at ${formatTime(a.startAt)}`, 'Confirm',
          ctx.canWriteRoute('grooming') ? async (btn) => withBusy(btn, async () => { try { await setAppointmentStatus(a.id, 'confirmed', ctx.user); toast('Confirmed — WhatsApp confirmation queued (simulated).'); } catch (e) { toastError(e); } }) : null,
          { icon: 'scissors', tone: 'sage' });
      }
      const inProgress = m.todaysAppointments.filter((a) => a.status === 'in_progress');
      for (const a of inProgress) act(`${pets.get(a.petId)?.name} is on the table with ${users.get(a.groomerId)?.name.split(' ')[0]} — mark done when finished`, 'Open', () => ctx.navigate(`grooming?open=${a.id}`), { icon: 'scissors', tone: 'sage' });
    }
    if (ctx.can('leads')) {
      for (const l of m.followUps.slice(0, 5)) {
        const overdue = daysBetween(l.followUpAt, new Date());
        act(`Follow up with ${l.name} about ${label(l.interest).toLowerCase()}${overdue > 0 ? ` — overdue ${overdue} day${overdue > 1 ? 's' : ''}` : ` — today at ${formatTime(l.followUpAt)}`}`, 'Open lead', () => ctx.navigate(`leads?open=${l.id}`), { icon: 'funnel', tone: overdue > 0 ? 'danger' : 'peach' });
      }
      const unassigned = m.openLeads.filter((l) => !l.assigneeId);
      if (unassigned.length) act(`${unassigned.length} new lead${unassigned.length > 1 ? 's have' : ' has'} no owner yet`, 'Assign', () => ctx.navigate('leads?view=board'), { icon: 'users', tone: 'peach' });
    }
    if (ctx.can('memberships')) {
      for (const mm of m.expiring.slice(0, 3)) {
        act(`${custs.get(mm.customerId)?.name}’s pass ${mm.code} expires ${relativeTime(mm.expiresAt)}`, 'Renew', () => ctx.navigate(`memberships/${mm.id}`), { icon: 'card', tone: 'butter' });
      }
    }
    if (ctx.can('gaming')) {
      for (const s of m.flaggedSessions.slice(0, 2)) act(`Session on ${stations.get(s.stationId)?.name} stopped at zero balance — check with ${custs.get(s.customerId)?.name}`, 'Review', () => ctx.navigate('gaming?tab=history'), { icon: 'gamepad', tone: 'lavender' });
      for (const mm of m.lowBalance.filter((x) => gamingBalance(x).available > 0).slice(0, 2)) act(`${custs.get(mm.customerId)?.name} has ${hoursLabel(gamingBalance(mm).available)} of studio time left`, 'Top up', () => ctx.navigate('gaming?tab=members'), { icon: 'gamepad', tone: 'lavender' });
    }
    if (ctx.can('whatsapp') && m.failedMessages.length) {
      act(`${m.failedMessages.length} WhatsApp message${m.failedMessages.length > 1 ? 's' : ''} failed to send (simulated)`, m.failedMessages.length === 1 ? 'Retry' : 'Review',
        m.failedMessages.length === 1 && ctx.canWriteRoute('whatsapp') ? async (btn) => withBusy(btn, async () => { try { const r = await retryMessage(m.failedMessages[0].id); toast(r.sent ? 'Message re-sent (simulated).' : 'Still failing — check the number.', { type: r.sent ? 'success' : 'error' }); } catch (e) { toastError(e); } }) : () => ctx.navigate('whatsapp?status=failed'),
        { icon: 'chat', tone: 'danger' });
    }
    if (ctx.can('handoffs') && m.pendingHandoffs.length) {
      act(`${m.pendingHandoffs.length} CRM order${m.pendingHandoffs.length > 1 ? 's' : ''} awaiting billing · ${formatMoney(m.pendingHandoffs.reduce((s, o) => s + o.totalPaise, 0))}`, 'View', () => ctx.navigate('handoffs'), { icon: 'receipt', tone: 'butter' });
    }

    const workList = work.length
      ? h('ol', { class: 'work-list' }, work.map((w, i) => h('li', { class: `work-item tone-${w.tone || 'ink'}`, style: { animationDelay: `${Math.min(i, 8) * 40}ms` } },
        h('span', { class: 'work-icon', 'aria-hidden': 'true' }, icon(w.icon || 'check', { size: 18 })),
        h('span', { class: 'work-text' }, w.text),
        w.fn ? h('button', { class: 'btn btn-sm', type: 'button', onclick: (e) => w.fn(e.currentTarget) }, w.btnText) : null)))
      : h('div', { class: 'work-done' }, illustration('cup', { size: 110 }), h('p', null, h('strong', null, 'All caught up. '), 'Nothing needs you right now — enjoy a coffee.'));

    /* ---- the day in numbers (ledger) ---- */
    const ledgerRows = [];
    const row = (lbl, value, href, note = '') => ledgerRows.push(h('li', null, h('a', { href }, h('span', { class: 'ledger-label' }, lbl), h('span', { class: 'ledger-dots', 'aria-hidden': 'true' }), h('span', { class: 'ledger-value' }, value)), note ? h('span', { class: 'ledger-note' }, note) : null));
    if (ctx.can('grooming')) row('Grooming today', String(m.todaysAppointments.length), '#/grooming', `${m.todaysAppointments.filter((a) => a.status === 'completed').length} done`);
    if (ctx.can('gaming')) row('Studio sessions', String(m.openSessions.length), '#/gaming', `${formatDuration(m.playedTodaySeconds)} played today`);
    if (ctx.can('leads')) row('New leads · 7 days', String(m.newLeads.length), '#/leads', `${m.newLeadsToday.length} today`);
    if (ctx.can('leads')) row('Follow-ups due', String(m.followUps.length), '#/leads?view=list&due=1', m.overdueFollowUps.length ? `${m.overdueFollowUps.length} overdue` : 'none overdue');
    if (ctx.can('memberships')) row('Active passes', String(m.activeMemberships.length), '#/memberships', `${m.expired.length} expired`);
    if (ctx.can('memberships')) row('Expiring ≤ 30 days', String(m.expiring.length), '#/memberships?filter=expiring');
    if (ctx.can('events')) row('Upcoming events', String(m.upcomingEvents.length), '#/events');
    if (ctx.user.role === 'owner' || ctx.user.role === 'manager') {
      row('Revenue today', formatMoney(m.revenueToday), '#/handoffs');
      row('Revenue this month', formatMoney(m.revenueMonth), '#/handoffs', 'payments + paid event tickets');
    }
    if (ctx.can('customers')) row('Customers', String(m.customerCount), '#/customers');

    /* ---- quick actions ---- */
    const qa = [];
    const quick = (txt, ic, fn, tone = '') => qa.push(h('button', { class: `quick ${tone}`, type: 'button', onclick: fn }, h('span', { class: 'quick-icon' }, icon(ic, { size: 22 })), h('span', null, txt)));
    if (ctx.canWriteRoute('customers')) quick('New customer', 'user', async () => { const c = await openCustomerDialog({ actor: ctx.user }); if (c) ctx.navigate(`customers/${c.id}`); }, 'q-peach');
    if (ctx.canWriteRoute('leads')) quick('New lead', 'funnel', () => openLeadDialog({ actor: ctx.user }), 'q-peach');
    if (ctx.canWriteRoute('memberships')) quick('Issue pass', 'card', async () => { const mm = await openMembershipDialog({ actor: ctx.user }); if (mm) ctx.navigate(`memberships/${mm.id}`); }, 'q-butter');
    if (ctx.can('scan')) quick('Scan a pass', 'scan', () => ctx.navigate('scan'), 'q-butter');
    if (ctx.canWriteRoute('grooming')) quick('Book grooming', 'scissors', () => openAppointmentDialog({ actor: ctx.user }), 'q-sage');
    if (ctx.canWriteRoute('gaming')) quick('Start session', 'gamepad', () => openStartSessionDialog({ actor: ctx.user }), 'q-lavender');

    /* ---- salon ---- */
    const salon = ctx.can('grooming') ? h('section', { class: 'panel panel-sage', 'aria-labelledby': 'dash-salon' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'dash-salon' }, icon('scissors'), 'In the salon today'), h('a', { href: '#/grooming', class: 'more' }, 'Calendar', icon('arrowRight', { size: 16 }))),
      m.todaysAppointments.length ? h('ol', { class: 'timeline' }, m.todaysAppointments.map((a) => h('li', { class: `tl-${a.status}` },
        h('time', { datetime: a.startAt }, formatTime(a.startAt)),
        h('div', null, h('strong', null, `${pets.get(a.petId)?.name || 'Pet'} · ${svcs.get(a.serviceId)?.name || ''}`), h('span', null, `${custs.get(a.customerId)?.name} · with ${users.get(a.groomerId)?.name.split(' ')[0]}`)),
        statusTag(a.status))))
        : h('p', { class: 'hint pad' }, 'No appointments today.')) : null;

    /* ---- studio ---- */
    let studio = null;
    if (ctx.can('gaming')) {
      const tiles = d.gamingStations.filter((s) => s.active).sort((a, b) => a.order - b.order).map((st) => {
        const s = m.openSessions.find((x) => x.stationId === st.id);
        const mm = s ? mems.get(s.membershipId) : null;
        return h('li', { class: `mini-station ${s ? `is-${s.status}` : 'is-free'}` },
          h('strong', null, st.name), h('span', { class: 'mini-kind' }, st.kind),
          s ? h('span', { class: 'mini-who' }, custs.get(s.customerId)?.name.split(' ')[0]) : h('span', { class: 'mini-who' }, 'Free'),
          s ? h('span', { class: 'mini-clock mono', dataset: { session: s.id } }, formatClock(remainingSeconds(s, mm))) : null);
      });
      studio = h('section', { class: 'panel panel-lavender', 'aria-labelledby': 'dash-studio' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'dash-studio' }, icon('gamepad'), 'Studio floor'), h('a', { href: '#/gaming', class: 'more' }, 'Open studio', icon('arrowRight', { size: 16 }))),
        h('p', { class: 'hint pad' }, 'Clock shows time left on each member’s pass.'),
        h('ul', { class: 'mini-stations' }, tiles));
      ctx.onTick((now) => {
        for (const el of document.querySelectorAll('.mini-clock[data-session]')) {
          const s = m.openSessions.find((x) => x.id === el.dataset.session);
          if (s) el.textContent = formatClock(remainingSeconds(s, mems.get(s.membershipId), now));
        }
      });
    }

    /* ---- revenue chart ---- */
    let revenue = null;
    if (ctx.user.role === 'owner' || ctx.user.role === 'manager') {
      const max = Math.max(1, ...m.last7.map((x) => x.paise));
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 280 120'); svg.setAttribute('class', 'bars'); svg.setAttribute('aria-hidden', 'true');
      m.last7.forEach((x, i) => {
        const hgt = Math.max(2, Math.round((x.paise / max) * 92));
        const r = document.createElementNS(NS, 'rect');
        r.setAttribute('x', String(8 + i * 39)); r.setAttribute('y', String(100 - hgt)); r.setAttribute('width', '26'); r.setAttribute('height', String(hgt)); r.setAttribute('rx', '5');
        r.setAttribute('fill', i === 6 ? '#47352D' : '#F2BAA2');
        svg.appendChild(r);
        const t = document.createElementNS(NS, 'text');
        t.setAttribute('x', String(21 + i * 39)); t.setAttribute('y', '115'); t.setAttribute('text-anchor', 'middle'); t.setAttribute('class', 'bar-label');
        t.textContent = x.day.toLocaleDateString('en-IN', { weekday: 'narrow' });
        svg.appendChild(t);
      });
      const deptRows = Object.entries(m.byDept).map(([k, v]) => h('li', null, h('span', null, label(k)), h('span', { class: 'mono' }, formatMoney(v))));
      revenue = h('section', { class: 'panel', 'aria-labelledby': 'dash-rev' },
        h('div', { class: 'panel-head' }, h('h2', { id: 'dash-rev' }, icon('receipt'), 'Revenue · last 7 days')),
        h('div', { class: 'rev-grid' },
          h('figure', { class: 'rev-chart' }, svg,
            h('table', { class: 'visually-hidden' }, h('caption', null, 'Revenue per day, last 7 days'), h('tbody', null, m.last7.map((x) => h('tr', null, h('th', null, formatDateShort(x.day)), h('td', null, formatMoney(x.paise))))))),
          h('div', null, h('p', { class: 'eyebrow' }, 'This month by department'), h('ul', { class: 'dept-list' }, deptRows))),
        h('p', { class: 'hint pad' }, 'Read from shared billing payments and paid event registrations.'));
    }

    /* ---- events ---- */
    const events = ctx.can('events') ? h('section', { class: 'panel panel-peach', 'aria-labelledby': 'dash-events' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'dash-events' }, icon('ticket'), 'Coming up'), h('a', { href: '#/events', class: 'more' }, 'All events', icon('arrowRight', { size: 16 }))),
      m.upcomingEvents.length ? h('ul', { class: 'event-mini' }, m.upcomingEvents.slice(0, 4).map((e) => {
        const regs = d.eventRegistrations.filter((r) => r.eventId === e.id && r.attendance !== 'cancelled');
        const tickets = regs.reduce((s, r) => s + r.tickets, 0);
        return h('li', null, h('span', { class: 'event-date' }, h('strong', null, new Date(e.startAt).getDate()), h('span', null, new Date(e.startAt).toLocaleDateString('en-IN', { month: 'short' }))),
          h('span', null, h('strong', null, e.title), h('span', { class: 'hint' }, `${formatTime(e.startAt)} · ${tickets}/${e.capacity} booked`)));
      })) : h('p', { class: 'hint pad' }, 'No upcoming events.')) : null;

    /* ---- activity ---- */
    const activity = h('section', { class: 'panel', 'aria-labelledby': 'dash-activity' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'dash-activity' }, icon('sparkle'), 'Customer activity')),
      h('ul', { class: 'feed' }, m.recentActivity.map((a) => h('li', null,
        a.customerId && custs.get(a.customerId) ? avatar(custs.get(a.customerId).name, 'butter') : h('span', { class: 'avatar avatar-sage', 'aria-hidden': 'true' }, icon('paw', { size: 14 })),
        h('span', { class: 'feed-text' }, a.customerId && custs.get(a.customerId) && ctx.can('customers') ? h('a', { href: `#/customers/${a.customerId}` }, custs.get(a.customerId).name) : null, a.customerId && custs.get(a.customerId) ? ' — ' : '', a.summary),
        h('time', { datetime: a.createdAt }, relativeTime(a.createdAt))))));

    return h('div', { class: 'page page-dashboard' },
      h('header', { class: 'dash-hero' },
        h('div', null,
          h('p', { class: 'eyebrow' }, formatWeekday(new Date())),
          h('h1', { class: 'page-title', tabindex: '-1' }, `${greeting()}, ${first}.`),
          h('p', { class: 'lede' }, sentence)),
        qa.length ? h('div', { class: 'quick-row', role: 'group', 'aria-label': 'Quick actions' }, qa) : null),
      h('div', { class: 'dash-top' },
        h('section', { class: 'panel work', 'aria-labelledby': 'dash-work' },
          h('div', { class: 'panel-head' }, h('h2', { id: 'dash-work' }, icon('check'), 'Today’s work'), h('span', { class: 'count-pill' }, String(work.length))),
          workList),
        h('section', { class: 'ledger', 'aria-labelledby': 'dash-numbers' },
          h('h2', { id: 'dash-numbers' }, 'The day in numbers'),
          h('ul', null, ledgerRows),
          h('p', { class: 'ledger-foot' }, `Calculated live from this browser’s data · ${formatDate(new Date())}`))),
      h('div', { class: 'dash-grid' }, salon, studio, revenue, events, activity));
  }
};
