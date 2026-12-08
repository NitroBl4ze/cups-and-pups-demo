/** Memberships — pass list, pass detail with wallet-style card, stamps, renewal, suspension. */
import * as db from '../../../shared/db.js';
import { h, formatDate, formatDateTime, matchesQuery, hoursLabel, daysBetween, toDateInput } from '../../../shared/utils.js';
import { label, RULES } from '../../../shared/config.js';
import { icon } from '../../../shared/icons.js';
import { effectiveMembershipStatus, gamingBalance } from '../../../shared/transactions.js';
import { renderPass } from '../../../shared/pass.js';
import * as svc from '../services/memberships.js';
import { pageHeader, dataTable, statusTag, emptyState, searchBox, toast, toastError, withBusy, confirmDialog, promptDialog, readOnlyNote, segmented, modal, formSubmit, field } from '../ui.js';
import { openMembershipDialog, openTopUpDialog } from '../dialogs.js';

const st = { q: '', filter: 'all', type: '' };

async function renderList(ctx) {
  if (ctx.query.get('filter')) st.filter = ctx.query.get('filter');
  const [memberships, customers, types] = await Promise.all([db.getAll('memberships'), db.getAll('customers'), svc.getMembershipTypes()]);
  const cust = new Map(customers.map((c) => [c.id, c]));
  const now = new Date();
  const warn = new Date(now.getTime() + RULES.membershipExpiryWarningDays * 86400000);
  const rows = memberships.map((m) => ({ ...m, _status: effectiveMembershipStatus(m, now), _name: cust.get(m.customerId)?.name || 'Unknown' }))
    .filter((m) => matchesQuery({ code: m.code, name: m._name }, st.q, ['code', 'name']))
    .filter((m) => !st.type || m.type === st.type)
    .filter((m) => st.filter === 'all' || (st.filter === 'expiring' ? m._status === 'active' && new Date(m.expiresAt) <= warn : m._status === st.filter))
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
  const counts = memberships.reduce((acc, m) => { const s = effectiveMembershipStatus(m, now); acc[s] = (acc[s] || 0) + 1; if (s === 'active' && new Date(m.expiresAt) <= warn) acc.expiring = (acc.expiring || 0) + 1; return acc; }, {});

  return h('div', { class: 'page' },
    pageHeader({ eyebrow: 'Membership', title: 'Digital passes', lede: 'Wallet-style passes with stamps, studio hours and a scannable QR code.',
      actions: ctx.canWrite ? [h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => { const m = await openMembershipDialog({ actor: ctx.user }); if (m) ctx.navigate(`memberships/${m.id}`); } }, icon('plus', { size: 18 }), 'Issue pass')] : [] }),
    ctx.canWrite ? null : readOnlyNote(),
    h('div', { class: 'toolbar' },
      searchBox({ id: 'mem-search', value: st.q, placeholder: 'Code or member name', label: 'Search passes', onInput: (v) => { st.q = v; ctx.refresh(); } }),
      segmented({ name: 'mem-filter', label: 'Status', value: st.filter, onChange: (v) => { st.filter = v; ctx.refresh(); }, options: [
        { value: 'all', label: `All ${memberships.length}` }, { value: 'active', label: `Active ${counts.active || 0}` }, { value: 'expiring', label: `Expiring ${counts.expiring || 0}` },
        { value: 'expired', label: `Expired ${counts.expired || 0}` }, { value: 'suspended', label: `Suspended ${counts.suspended || 0}` }] }),
      h('label', { class: 'filter' }, h('span', null, 'Type'), h('select', { id: 'mem-type', onchange: (e) => { st.type = e.target.value; ctx.refresh(); } }, h('option', { value: '' }, 'All'), types.map((t) => h('option', { value: t.key, selected: t.key === st.type }, t.name))))),
    dataTable({
      caption: 'Membership passes',
      columns: [
        { label: 'Pass', render: (m) => h('a', { href: `#/memberships/${m.id}`, class: 'mono strong' }, m.code) },
        { label: 'Member', render: (m) => (ctx.can('customers') ? h('a', { href: `#/customers/${m.customerId}` }, m._name) : m._name) },
        { label: 'Type', render: (m) => types.find((t) => t.key === m.type)?.name || m.type },
        { label: 'Status', render: (m) => statusTag(m._status) },
        { label: 'Expires', render: (m) => { const d = daysBetween(now, m.expiresAt); return h('span', null, formatDate(m.expiresAt), h('span', { class: `sub ${d >= 0 && d <= 30 ? 'warn' : ''}` }, d >= 0 ? `in ${d} day${d === 1 ? '' : 's'}` : `${-d} days ago`)); } },
        { label: 'Stamps', render: (m) => `${m.stamps}/${types.find((t) => t.key === m.type)?.stampGoal || 10}` },
        { label: 'Studio time', render: (m) => { const b = gamingBalance(m); return b.purchased ? h('span', { class: b.available < 3600 ? 'warn' : '' }, `${hoursLabel(b.available)} left`) : h('span', { class: 'hint' }, '—'); } }
      ],
      rows,
      empty: emptyState({ title: 'No passes match', text: 'Try another filter, or issue a new pass.', art: 'cup' })
    }));
}

async function renderDetail(ctx, id) {
  const [m, types, brand] = await Promise.all([db.get('memberships', id), svc.getMembershipTypes(), db.get('settings', 'brand')]);
  if (!m) return h('div', { class: 'page' }, emptyState({ title: 'Pass not found', art: 'cat', action: h('a', { class: 'btn btn-primary', href: '#/memberships' }, 'All passes') }));
  const [customer, acts, sessions, stations] = await Promise.all([db.get('customers', m.customerId), db.getAllByIndex('activities', 'entityId', m.id), db.getAllByIndex('gamingSessions', 'membershipId', m.id), db.getAll('gamingStations')]);
  const type = svc.findType(types, m.type);
  const status = effectiveMembershipStatus(m);
  const bal = gamingBalance(m);
  const goal = type?.stampGoal || 10;
  const w = ctx.canWrite;
  const run = (fn, ok) => async (e) => withBusy(e.currentTarget, async () => { try { await fn(); if (ok) toast(ok); } catch (err) { toastError(err); } });
  const passUrl = new URL(`../website/pass.html?code=${encodeURIComponent(m.code)}`, location.href).href;

  const editExpiry = () => modal({
    title: `Change expiry · ${m.code}`, size: 'sm',
    content: (close) => {
      const form = h('form', { novalidate: true }, field({ label: 'New expiry date', name: 'expiresAt', type: 'date', value: toDateInput(m.expiresAt), required: true }).el,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save')));
      formSubmit(form, async (v) => { await svc.updateExpiry(m.id, new Date(`${v.expiresAt}T23:59:59`).toISOString(), ctx.user); toast('Expiry updated.'); close(true); });
      return form;
    }
  });

  const actions = w ? h('div', { class: 'pass-actions' },
    h('button', { class: 'btn btn-primary', type: 'button', disabled: status !== 'active' || m.stamps >= goal, onclick: run(async () => { const r = await svc.addStamp(m.id, ctx.user); toast(r.rewardReady ? 'Stamp added — reward unlocked! 🎉' : `Stamp added (${r.membership.stamps}/${r.goal}).`); }) }, icon('stamp', { size: 18 }), 'Add stamp'),
    h('button', { class: 'btn btn-sage', type: 'button', disabled: m.stamps < goal, onclick: run(() => svc.redeemReward(m.id, ctx.user), 'Reward redeemed — stamp card reset.') }, icon('star', { size: 18 }), 'Redeem reward'),
    h('button', { class: 'btn', type: 'button', disabled: status === 'suspended', onclick: async (e) => {
      if (!(await confirmDialog({ title: `Renew ${m.code}?`, message: `Extends the pass by 12 months from ${status === 'expired' ? 'today' : formatDate(m.expiresAt)}${type?.pricePaise ? ' and sends the renewal fee to Billing' : ''}.`, confirmLabel: 'Renew pass' }))) return;
      await run(() => svc.renewMembership(m.id, ctx.user), 'Pass renewed.')(e);
    } }, icon('refresh', { size: 18 }), 'Renew 12 months'),
    h('button', { class: 'btn', type: 'button', onclick: editExpiry }, icon('calendar', { size: 18 }), 'Change expiry'),
    status === 'suspended'
      ? h('button', { class: 'btn btn-sage', type: 'button', onclick: run(() => svc.setSuspended(m.id, false, '', ctx.user), 'Pass reactivated.') }, icon('check', { size: 18 }), 'Reactivate')
      : h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => { const reason = await promptDialog({ title: `Suspend ${m.code}`, label: 'Reason', placeholder: 'e.g. lost card, payment dispute', confirmLabel: 'Suspend pass' }); if (reason) { try { await svc.setSuspended(m.id, true, reason, ctx.user); toast('Pass suspended.'); } catch (err) { toastError(err); } } } }, icon('x', { size: 18 }), 'Suspend'),
    ctx.canWriteRoute('gaming') ? h('button', { class: 'btn btn-lavender', type: 'button', disabled: status !== 'active', onclick: () => openTopUpDialog({ actor: ctx.user, membership: m }) }, icon('gamepad', { size: 18 }), 'Top up studio time') : null) : null;

  return h('div', { class: 'page page-pass' },
    h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/memberships' }, 'Passes'), h('span', { 'aria-hidden': 'true' }, ' / '), h('span', { 'aria-current': 'page' }, m.code)),
    pageHeader({ eyebrow: type?.name || label(m.type), title: customer?.name || 'Member', lede: type?.perk || '' }),
    w ? null : readOnlyNote(),
    h('div', { class: 'pass-layout' },
      h('div', { class: 'pass-col' }, renderPass({ membership: m, customer, type, brand }),
        h('div', { class: 'btn-row center' },
          h('a', { class: 'btn btn-sm', href: passUrl, target: '_blank', rel: 'noopener' }, icon('external', { size: 16 }), 'Customer pass page'),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(passUrl); toast('Pass link copied.'); } catch { toast('Copy not available — open the pass page instead.', { type: 'info' }); } } }, icon('link', { size: 16 }), 'Copy link'),
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => window.print() }, 'Print')),
        h('p', { class: 'hint center' }, 'Apple Wallet-style preview only — a signed .pkpass needs a production signing service.')),
      h('div', { class: 'pass-side' },
        actions,
        h('dl', { class: 'facts' },
          h('div', null, h('dt', null, 'Status'), h('dd', null, statusTag(status), m.suspendedReason ? ` ${m.suspendedReason}` : '')),
          h('div', null, h('dt', null, 'Issued'), h('dd', null, formatDate(m.issuedAt))),
          h('div', null, h('dt', null, status === 'expired' ? 'Expired' : 'Expires'), h('dd', null, (() => { const d = daysBetween(new Date(), m.expiresAt); return `${formatDate(m.expiresAt)} · ${d > 0 ? `in ${d} day${d === 1 ? '' : 's'}` : d === 0 ? 'today' : `${-d} day${d === -1 ? '' : 's'} ago`}`; })())),
          h('div', null, h('dt', null, 'Stamps'), h('dd', null, `${m.stamps} of ${goal} · ${m.rewardsRedeemed || 0} reward${m.rewardsRedeemed === 1 ? '' : 's'} redeemed`)),
          h('div', null, h('dt', null, 'Studio time'), h('dd', null, bal.purchased ? `${hoursLabel(bal.available)} available · ${hoursLabel(bal.used)} used of ${hoursLabel(bal.purchased)}` : 'None purchased')),
          h('div', null, h('dt', null, 'Renewals'), h('dd', null, m.renewals?.length ? m.renewals.map((r) => `${formatDate(r.at)} → ${formatDate(r.newExpiry)}`).join('; ') : 'None'))),
        h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', null, icon('clock'), 'Pass activity')),
          acts.length || sessions.length ? h('ol', { class: 'activity-log' },
            [...acts.map((a) => ({ at: a.createdAt, text: a.summary })), ...sessions.map((s) => ({ at: s.startedAt, text: `Gaming on ${stations.find((x) => x.id === s.stationId)?.name || 'station'} · ${s.status === 'ended' ? hoursLabel(s.chargedSeconds) : s.status}` }))]
              .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20).map((x) => h('li', null, h('p', null, x.text), h('p', { class: 'hint' }, formatDateTime(x.at)))))
            : h('p', { class: 'hint pad' }, 'No activity yet.')))));
}

export default {
  title: 'Passes',
  render(ctx) { return ctx.params[0] ? renderDetail(ctx, ctx.params[0]) : renderList(ctx); }
};
