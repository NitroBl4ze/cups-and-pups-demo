/** Gaming studio — live station board, member balances, history, packages & stations. */
import * as db from '../../../shared/db.js';
import { h, formatClock, formatDateTime, formatDuration, formatMoney, hoursLabel, matchesQuery, paiseToRupees, relativeTime } from '../../../shared/utils.js';
import { label } from '../../../shared/config.js';
import { icon, illustration } from '../../../shared/icons.js';
import { effectiveMembershipStatus, gamingBalance } from '../../../shared/transactions.js';
import * as svc from '../services/gaming.js';
import { pageHeader, dataTable, statusTag, emptyState, toast, toastError, withBusy, tabs, confirmDialog, promptDialog, readOnlyNote, searchBox, modal, field, formSubmit } from '../ui.js';
import { openStartSessionDialog, openTopUpDialog } from '../dialogs.js';

const st = { tab: 'floor', q: '' };

function openPackageDialog(actor, pkg) {
  return modal({
    title: pkg ? `Edit ${pkg.name}` : 'New package', size: 'sm', className: 'modal-lavender',
    content: (close) => {
      const form = h('form', { novalidate: true },
        field({ label: 'Name', name: 'name', value: pkg?.name || '', required: true, maxlength: '60' }).el,
        pkg?.custom ? null : field({ label: 'Hours', name: 'hours', type: 'number', min: '0.5', step: '0.5', value: pkg?.hours ?? 1, required: true }).el,
        field({ label: pkg?.custom ? 'Price per hour (₹)' : 'Price (₹)', name: 'price', inputmode: 'decimal', value: pkg ? paiseToRupees(pkg.pricePaise) : '', required: true }).el,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: pkg ? pkg.active : true }), 'Available for sale'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => { await svc.savePackage({ ...v, id: pkg?.id }, actor); toast('Package saved.'); close(true); });
      return form;
    }
  });
}

function openStationDialog(actor, station) {
  return modal({
    title: station ? `Edit ${station.name}` : 'Add a station', size: 'sm', className: 'modal-lavender',
    content: (close) => {
      const form = h('form', { novalidate: true },
        field({ label: 'Name', name: 'name', value: station?.name || '', required: true, maxlength: '40' }).el,
        field({ label: 'Platform', name: 'kind', type: 'select', value: station?.kind || 'PC', options: ['PC', 'PS5', 'Xbox', 'Switch', 'VR', 'Retro'].map((k) => ({ value: k, label: k })) }).el,
        field({ label: 'Notes / spec', name: 'spec', value: station?.spec || '', maxlength: '80' }).el,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: station ? station.active : true }), 'Online (bookable)'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => { await svc.saveStation({ ...v, id: station?.id }, actor); toast('Station saved.'); close(true); });
      return form;
    }
  });
}

export default {
  title: 'Gaming studio',
  async render(ctx) {
    if (ctx.query.get('tab')) st.tab = ctx.query.get('tab');
    const [stations, sessions, memberships, customers, packages] = await Promise.all([db.getAll('gamingStations'), db.getAll('gamingSessions'), db.getAll('memberships'), db.getAll('customers'), db.getAll('gamingPackages')]);
    const cust = new Map(customers.map((c) => [c.id, c]));
    const mems = new Map(memberships.map((m) => [m.id, m]));
    const open = sessions.filter((s) => s.status !== 'ended');
    const w = ctx.canWrite;
    const run = (fn, ok) => async (e) => withBusy(e.currentTarget, async () => { try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); } catch (err) { toastError(err); } });

    const floor = () => {
      const tiles = stations.filter((s) => s.active).sort((a, b) => a.order - b.order).map((stn) => {
        const s = open.find((x) => x.stationId === stn.id);
        if (!s) {
          return h('article', { class: 'station is-free', 'aria-label': `${stn.name}, free` },
            h('header', null, h('h3', null, stn.name), h('span', { class: 'station-kind' }, stn.kind)),
            h('p', { class: 'station-spec' }, stn.spec || ''),
            h('div', { class: 'station-free' }, h('span', { class: 'pixel-star', 'aria-hidden': 'true' }), 'Ready to play'),
            w ? h('button', { class: 'btn btn-lavender', type: 'button', onclick: () => openStartSessionDialog({ actor: ctx.user, stationId: stn.id }) }, icon('play', { size: 18 }), 'Start session') : null);
        }
        const m = mems.get(s.membershipId);
        const avail = gamingBalance(m).available;
        const el = svc.elapsedSeconds(s); const rem = svc.remainingSeconds(s, m);
        const pct = avail > 0 ? Math.min(100, (el / avail) * 100) : 100;
        return h('article', { class: `station is-${s.status} ${rem < 600 ? 'is-low' : ''}`, dataset: { session: s.id }, 'aria-label': `${stn.name}, ${s.status}, ${cust.get(s.customerId)?.name}` },
          h('header', null, h('h3', null, stn.name), h('span', { class: 'station-kind' }, stn.kind)),
          h('p', { class: 'station-who' }, h('strong', null, cust.get(s.customerId)?.name || 'Member'), h('span', { class: 'mono hint' }, ` ${m?.code || ''}`)),
          h('div', { class: 'station-clock' },
            h('div', null, h('span', { class: 'clock-label' }, 'Played'), h('span', { class: 'clock mono', dataset: { role: 'elapsed' } }, formatClock(el))),
            h('div', null, h('span', { class: 'clock-label' }, 'Time left'), h('span', { class: 'clock mono clock-big', dataset: { role: 'remaining' }, role: 'timer', 'aria-live': 'off' }, formatClock(rem)))),
          h('div', { class: 'meter', role: 'progressbar', 'aria-label': 'Balance used this session', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(pct)) }, h('span', { style: { width: `${pct}%` }, dataset: { role: 'meter' } })),
          s.status === 'paused' ? h('p', { class: 'station-paused' }, icon('pause', { size: 16 }), `Paused ${relativeTime(s.pausedAt)}${s.pauses?.length && s.pauses[s.pauses.length - 1].reason ? ` · ${s.pauses[s.pauses.length - 1].reason}` : ''}`) : null,
          w ? h('div', { class: 'btn-row' },
            s.status === 'active'
              ? h('button', { class: 'btn btn-sm', type: 'button', onclick: async (e) => { const btn = e.currentTarget; const reason = await promptDialog({ title: 'Pause session', label: 'Reason (optional)', placeholder: 'Snack break', required: false, confirmLabel: 'Pause' }); if (reason !== null) await run(() => svc.pauseSession(s.id, ctx.user, reason || ''), 'Paused — the clock has stopped.')({ currentTarget: btn }); } }, icon('pause', { size: 16 }), 'Pause')
              : h('button', { class: 'btn btn-sm btn-lavender', type: 'button', onclick: run(() => svc.resumeSession(s.id, ctx.user), 'Resumed.') }, icon('play', { size: 16 }), 'Resume'),
            h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: async (e) => {
              const btn = e.currentTarget;
              const used = svc.elapsedSeconds(s);
              if (!(await confirmDialog({ title: `End session on ${stn.name}?`, message: `${formatDuration(Math.min(used, avail))} will be deducted from ${cust.get(s.customerId)?.name}’s pass.`, confirmLabel: 'End & deduct' }))) return;
              await run(() => svc.endSession(s.id, ctx.user), (r) => (r.alreadyEnded ? 'Session was already ended — nothing deducted again.' : `Ended · ${formatDuration(r.session.chargedSeconds)} deducted · ${hoursLabel(gamingBalance(r.membership).available)} left.`))({ currentTarget: btn });
            } }, icon('stop', { size: 16 }), 'End')) : null);
      });
      ctx.onTick((now) => {
        for (const card of document.querySelectorAll('.station[data-session]')) {
          const s = open.find((x) => x.id === card.dataset.session);
          if (!s) continue;
          const m = mems.get(s.membershipId);
          const avail = gamingBalance(m).available;
          const el = svc.elapsedSeconds(s, now); const rem = Math.max(0, avail - el);
          card.querySelector('[data-role=elapsed]').textContent = formatClock(el);
          card.querySelector('[data-role=remaining]').textContent = formatClock(rem);
          card.querySelector('[data-role=meter]').style.width = `${avail > 0 ? Math.min(100, (el / avail) * 100) : 100}%`;
          card.classList.toggle('is-low', rem < 600);
        }
      });
      const offline = stations.filter((s) => !s.active);
      return h('div', null,
        h('div', { class: 'studio-summary' },
          h('p', null, h('strong', null, String(open.filter((s) => s.status === 'active').length)), ' playing'),
          h('p', null, h('strong', null, String(open.filter((s) => s.status === 'paused').length)), ' paused'),
          h('p', null, h('strong', null, String(stations.filter((s) => s.active).length - open.length)), ' free'),
          w ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => openStartSessionDialog({ actor: ctx.user }) }, icon('play', { size: 18 }), 'Start session') : null),
        h('div', { class: 'station-grid' }, tiles),
        offline.length ? h('p', { class: 'hint' }, `Offline: ${offline.map((s) => s.name).join(', ')}`) : null);
    };

    const members = () => {
      const list = memberships.filter((m) => m.gamingSecondsPurchased > 0 || m.type === 'gamer' || m.type === 'all')
        .filter((m) => matchesQuery({ code: m.code, name: cust.get(m.customerId)?.name || '' }, st.q, ['code', 'name']))
        .sort((a, b) => gamingBalance(a).available - gamingBalance(b).available);
      return h('div', null,
        h('div', { class: 'toolbar' }, searchBox({ id: 'gm-search', value: st.q, placeholder: 'Member or pass code', label: 'Search members', onInput: (v) => { st.q = v; ctx.refresh(); } })),
        dataTable({
          caption: 'Member studio balances',
          columns: [
            { label: 'Member', render: (m) => h('span', null, h('strong', null, cust.get(m.customerId)?.name || '—'), h('span', { class: 'sub mono' }, m.code)) },
            { label: 'Pass', render: (m) => statusTag(effectiveMembershipStatus(m)) },
            { label: 'Purchased', render: (m) => hoursLabel(gamingBalance(m).purchased) },
            { label: 'Used', render: (m) => hoursLabel(gamingBalance(m).used) },
            { label: 'Available', render: (m) => { const a = gamingBalance(m).available; return h('strong', { class: a < 3600 ? 'warn' : '' }, hoursLabel(a)); } },
            { label: '', className: 'actions-col', render: (m) => (w ? h('div', { class: 'btn-row' },
              h('button', { class: 'btn btn-sm btn-lavender', type: 'button', disabled: effectiveMembershipStatus(m) !== 'active', onclick: () => openTopUpDialog({ actor: ctx.user, membership: m }) }, 'Top up'),
              h('button', { class: 'btn btn-sm', type: 'button', disabled: effectiveMembershipStatus(m) !== 'active' || gamingBalance(m).available <= 0 || open.some((s) => s.membershipId === m.id), onclick: () => openStartSessionDialog({ actor: ctx.user, membershipId: m.id }) }, 'Start')) : null) }
          ],
          rows: list,
          empty: emptyState({ title: 'No studio members', text: 'Issue a Gamer Pass or All Access pass to add studio hours.', art: 'controller' })
        }));
    };

    const history = () => {
      const ended = sessions.filter((s) => s.status === 'ended').sort((a, b) => b.endedAt.localeCompare(a.endedAt));
      const stn = new Map(stations.map((s) => [s.id, s]));
      return dataTable({
        caption: 'Session history',
        columns: [
          { label: 'Member', render: (s) => cust.get(s.customerId)?.name || '—' },
          { label: 'Station', render: (s) => stn.get(s.stationId)?.name || '—' },
          { label: 'Started', render: (s) => formatDateTime(s.startedAt) },
          { label: 'Ended', render: (s) => formatDateTime(s.endedAt) },
          { label: 'Deducted', render: (s) => h('span', { class: 'mono' }, formatDuration(s.chargedSeconds)) },
          { label: 'Notes', render: (s) => h('span', null, s.flagged ? h('span', { class: 'tag tag-danger' }, `Flagged · ${s.overrunSeconds ? `${formatDuration(s.overrunSeconds)} unpaid over-run` : 'balance exhausted'}`) : null, s.pauses?.length ? h('span', { class: 'tag' }, `${s.pauses.length} pause${s.pauses.length > 1 ? 's' : ''}`) : null, s.endReason === 'balance_exhausted' ? h('span', { class: 'tag tag-butter' }, 'Auto-stopped') : null) }
        ],
        rows: ended,
        empty: emptyState({ title: 'No sessions yet', art: 'controller' })
      });
    };

    const setup = () => h('div', { class: 'setup-grid' },
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Packages'), h('span', { class: 'tag tag-butter' }, 'Provisional prices')),
        dataTable({ caption: 'Packages', columns: [
          { label: 'Package', render: (p) => h('strong', null, p.name) },
          { label: 'Hours', render: (p) => (p.custom ? 'Any (½-h steps)' : `${p.hours} h`) },
          { label: 'Price', render: (p) => h('span', { class: 'mono' }, p.custom ? `${formatMoney(p.pricePerHourPaise || p.pricePaise)}/h` : formatMoney(p.pricePaise)) },
          { label: 'Status', render: (p) => statusTag(p.active ? 'active' : 'ended', p.active ? 'On sale' : 'Hidden') },
          { label: '', className: 'actions-col', render: (p) => (w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPackageDialog(ctx.user, p) }, 'Edit') : null) }],
        rows: [...packages].sort((a, b) => (a.custom ? 1 : 0) - (b.custom ? 1 : 0) || a.hours - b.hours) }),
        w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openPackageDialog(ctx.user, null) }, icon('plus', { size: 16 }), 'Add package') : null),
      h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, 'Stations')),
        dataTable({ caption: 'Stations', columns: [
          { label: 'Station', render: (s) => h('strong', null, s.name) }, { label: 'Platform', render: (s) => s.kind }, { label: 'Spec', render: (s) => s.spec || '—' },
          { label: 'Status', render: (s) => statusTag(s.active ? 'active' : 'ended', s.active ? 'Online' : 'Offline') },
          { label: '', className: 'actions-col', render: (s) => (w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openStationDialog(ctx.user, s) }, 'Edit') : null) }],
        rows: [...stations].sort((a, b) => a.order - b.order) }),
        w ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => openStationDialog(ctx.user, null) }, icon('plus', { size: 16 }), 'Add station') : null));

    return h('div', { class: 'page page-gaming' },
      h('header', { class: 'page-head page-head-lavender' },
        h('div', { class: 'page-head-text' }, h('p', { class: 'eyebrow' }, 'Studio'), h('h1', { class: 'page-title', tabindex: '-1' }, 'Gaming studio'),
          h('p', { class: 'lede' }, 'Pass in, press start. Time is deducted only when a session ends — timers survive refreshes.')),
        h('div', { class: 'gaming-art', 'aria-hidden': 'true' }, illustration('controller', { size: 150 }))),
      w ? null : readOnlyNote(),
      tabs({ active: st.tab, onChange: (t) => { st.tab = t; ctx.refresh(); }, label: 'Studio sections', items: [
        { id: 'floor', label: 'Floor', icon: 'monitor', count: open.length, render: floor },
        { id: 'members', label: 'Members & balances', icon: 'users', render: members },
        { id: 'history', label: 'History', icon: 'clock', render: history },
        { id: 'setup', label: 'Packages & stations', icon: 'edit', render: setup }] }),
      h('p', { class: 'note' }, icon('info', { size: 16 }), 'No PCs or consoles are actually locked — this is the staff timer and balance ledger. Package prices and rules are provisional.'));
  }
};
