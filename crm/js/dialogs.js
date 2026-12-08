/**
 * Reusable CRM dialogs — used by views and by dashboard quick actions.
 * Each resolves with the saved record (or undefined when dismissed).
 */
import * as db from '../../shared/db.js';
import { h, clear, toDateInput, toDateTimeInput, fromLocalInput, formatMoney, formatTime, formatDate, hoursLabel, paiseToRupees, addMonths } from '../../shared/utils.js';
import { ENUMS, label, RULES } from '../../shared/config.js';
import { icon } from '../../shared/icons.js';
import { gamingBalance, effectiveMembershipStatus } from '../../shared/transactions.js';
import { modal, field, checkGroup, formSubmit, toast } from './ui.js';
import * as customersSvc from './services/customers.js';
import * as leadsSvc from './services/leads.js';
import * as groomingSvc from './services/grooming.js';
import * as membershipsSvc from './services/memberships.js';
import * as gamingSvc from './services/gaming.js';

const byName = (a, b) => a.name.localeCompare(b.name);

/** A select with a type-to-filter box. Returns { el, select }. */
export function customerPicker({ customers, value = '', name = 'customerId', label: lbl = 'Customer', required = true, onChange = null }) {
  const id = `pick-${name}-${Math.random().toString(36).slice(2, 6)}`;
  const list = customers.filter((c) => !c.archived || c.id === value).sort(byName);
  const select = h('select', { id, name, required, 'aria-describedby': `${id}-err` },
    h('option', { value: '' }, 'Choose…'),
    list.map((c) => h('option', { value: c.id, selected: c.id === value }, `${c.name}${c.phone ? ` · ${c.phone.slice(-4).padStart(c.phone.length > 4 ? 6 : 4, '•')}` : ''}`)));
  const filter = h('input', { type: 'search', id: `${id}-filter`, placeholder: 'Type to filter by name or phone', 'aria-label': `Filter ${lbl.toLowerCase()} list`, autocomplete: 'off' });
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    let firstMatch = null;
    for (const opt of select.options) {
      if (!opt.value) continue;
      const c = list.find((x) => x.id === opt.value);
      const match = !q || c.name.toLowerCase().includes(q) || (qd.length >= 3 && (c.phone || '').includes(qd));
      opt.hidden = !match;
      if (match && !firstMatch) firstMatch = opt;
    }
    if (firstMatch && select.selectedOptions[0]?.hidden !== false) { select.value = firstMatch.value; select.dispatchEvent(new Event('change')); }
  });
  if (onChange) select.addEventListener('change', () => onChange(select.value));
  const el = h('div', { class: 'field', dataset: { field: name } },
    h('label', { for: id }, lbl, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null),
    list.length > 8 ? filter : null, select, h('span', { class: 'error-text', id: `${id}-err`, role: 'alert' }));
  return { el, select };
}

function duplicatePanel(matches, kind = 'customer') {
  return h('div', { class: 'dup-panel', role: 'alert' },
    h('p', null, icon('alert', { size: 18 }), h('strong', null, 'Possible duplicate. '), 'We never merge profiles automatically.'),
    h('ul', null, matches.map((m) => h('li', null, h('a', { href: `#/${kind === 'lead' ? 'leads' : 'customers'}/${m.id}`, target: '_self' }, m.name), m.on ? ` — same ${m.on}` : ''))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDuplicate' }), 'These are different people — save a separate record'));
}

/* ---------- customer ---------- */

export function openCustomerDialog({ actor, customer = null }) {
  const c = customer || {};
  return modal({
    title: customer ? `Edit ${customer.name}` : 'New customer', size: 'lg',
    content: (close) => {
      const dupSlot = h('div');
      const form = h('form', { class: 'form-grid', novalidate: true },
        field({ label: 'Full name', name: 'name', value: c.name, required: true, autocomplete: 'off', maxlength: '120' }).el,
        field({ label: 'Mobile', name: 'phone', type: 'tel', value: c.phone, hint: '10-digit Indian mobile', inputmode: 'tel', maxlength: '16' }).el,
        field({ label: 'Email', name: 'email', type: 'email', value: c.email, maxlength: '160' }).el,
        field({ label: 'Source', name: 'source', type: 'select', value: c.source || 'walk_in', options: ENUMS.customerSources }).el,
        h('div', { class: 'span-2' }, checkGroup({ legend: 'Interests', name: 'interests', options: ENUMS.interests, values: c.interests || [] })),
        field({ label: 'Contact preference', name: 'contactPreference', type: 'select', value: c.contactPreference || 'whatsapp', options: ENUMS.contactPreferences }).el,
        h('fieldset', { class: 'field' }, h('legend', null, 'Consent'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consentWhatsapp', checked: customer ? c.consent?.whatsapp : true }), 'WhatsApp updates (simulated messages)'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consentMarketing', checked: c.consent?.marketing }), 'Offers & marketing')),
        h('div', { class: 'span-2' }, field({ label: 'Notes', name: 'notes', type: 'textarea', value: c.notes, maxlength: '2000', hint: 'Preferences, allergies, anything the team should know.' }).el),
        h('div', { class: 'span-2' }, dupSlot),
        h('div', { class: 'modal-actions span-2' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('check', { size: 18 }), customer ? 'Save changes' : 'Create customer')));
      formSubmit(form, async (v) => {
        try {
          const saved = await customersSvc.saveCustomer({ ...v, id: customer?.id }, actor, { allowDuplicate: Boolean(v.allowDuplicate) });
          toast(customer ? 'Customer updated.' : `${saved.name} added.`);
          close(saved);
        } catch (err) {
          if (err.code === 'duplicate') { clear(dupSlot).appendChild(duplicatePanel(err.matches)); }
          throw err;
        }
      });
      return form;
    }
  });
}

/* ---------- lead ---------- */

export async function openLeadDialog({ actor, lead = null }) {
  const users = (await db.getAll('users')).filter((u) => u.active);
  const campaigns = await db.getAll('campaigns');
  const l = lead || {};
  return modal({
    title: lead ? `Edit lead · ${lead.name}` : 'New lead', size: 'lg',
    content: (close) => {
      const dupSlot = h('div');
      const form = h('form', { class: 'form-grid', novalidate: true },
        field({ label: 'Name', name: 'name', value: l.name, required: true, maxlength: '120' }).el,
        field({ label: 'Mobile', name: 'phone', type: 'tel', value: l.phone, inputmode: 'tel', maxlength: '16' }).el,
        field({ label: 'Email', name: 'email', type: 'email', value: l.email, maxlength: '160' }).el,
        field({ label: 'Interested in', name: 'interest', type: 'select', value: l.interest || 'cafe', options: ENUMS.interests, required: true }).el,
        field({ label: 'Source', name: 'source', type: 'select', value: l.source || 'walk_in', options: ENUMS.leadSources, required: true }).el,
        field({ label: 'Priority', name: 'priority', type: 'select', value: l.priority || 'medium', options: ENUMS.leadPriorities }).el,
        field({ label: 'Assigned to', name: 'assigneeId', type: 'select', value: l.assigneeId || actor?.id || '', options: [{ value: '', label: 'Unassigned' }, ...users.map((u) => ({ value: u.id, label: u.name }))] }).el,
        field({ label: 'Follow up', name: 'followUpAt', type: 'datetime-local', value: toDateTimeInput(l.followUpAt) }).el,
        field({ label: 'Campaign', name: 'campaignId', type: 'select', value: l.campaignId || '', options: [{ value: '', label: 'None' }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))] }).el,
        lead ? field({ label: 'Stage', name: 'status', type: 'select', value: l.status, options: leadsSvc.PIPELINE.filter((s) => s !== 'converted' || l.status === 'converted').map((s) => ({ value: s, label: label(s) })), disabled: l.status === 'converted' }).el : h('div'),
        h('label', { class: 'check span-2' }, h('input', { type: 'checkbox', name: 'consentWhatsapp', checked: lead ? l.consent?.whatsapp : true }), 'Lead agreed to WhatsApp replies'),
        h('div', { class: 'span-2' }, field({ label: 'Notes', name: 'notes', type: 'textarea', value: l.notes, maxlength: '2000' }).el),
        h('div', { class: 'span-2' }, dupSlot),
        h('div', { class: 'modal-actions span-2' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('check', { size: 18 }), lead ? 'Save lead' : 'Add lead')));
      formSubmit(form, async (v) => {
        const data = { ...v, id: lead?.id, followUpAt: fromLocalInput(v.followUpAt), campaignId: v.campaignId || null, status: lead ? (v.status || l.status) : 'new' };
        if (lead && data.status !== l.status && data.status !== 'converted') {
          if (data.status === 'lost') throw Object.assign(new Error('Use “Mark lost” on the lead so a reason is recorded.'), { code: 'validation' });
        }
        try {
          const saved = await leadsSvc.saveLead({ ...data, status: lead ? l.status : 'new' }, actor, { allowDuplicate: Boolean(v.allowDuplicate) });
          if (lead && data.status !== l.status && l.status !== 'converted') await leadsSvc.moveLead(saved.id, data.status, actor);
          toast(lead ? 'Lead saved.' : `Lead ${saved.name} added — welcome message queued (simulated).`);
          close(saved);
        } catch (err) {
          if (err.code === 'duplicate' && err.matches) {
            const list = [...(err.matches.customers || []).map((m) => ({ ...m, kind: 'customer' })), ...(err.matches.leads || []).map((m) => ({ ...m, kind: 'lead' }))];
            clear(dupSlot).appendChild(h('div', { class: 'dup-panel', role: 'alert' },
              h('p', null, icon('alert', { size: 18 }), h('strong', null, 'Already in the CRM. '), 'Open the existing record, or confirm this is someone new.'),
              h('ul', null, list.map((m) => h('li', null, h('a', { href: m.kind === 'lead' ? `#/leads?open=${m.id}` : `#/customers/${m.id}` }, m.name), ` (${m.kind})`))),
              h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'allowDuplicate' }), 'Add as a separate lead anyway')));
          }
          throw err;
        }
      });
      return form;
    }
  });
}

/* ---------- pet ---------- */

export async function openPetDialog({ actor, pet = null, ownerId = '' }) {
  const customers = await db.getAll('customers');
  const p = pet || {};
  return modal({
    title: pet ? `Edit ${pet.name}` : 'Add a pet',
    content: (close) => {
      const form = h('form', { class: 'form-grid', novalidate: true },
        h('div', { class: 'span-2' }, customerPicker({ customers, value: p.ownerId || ownerId, name: 'ownerId', label: 'Owner' }).el),
        field({ label: 'Pet name', name: 'name', value: p.name, required: true, maxlength: '60' }).el,
        field({ label: 'Species', name: 'species', type: 'select', value: p.species || 'dog', options: ENUMS.species }).el,
        field({ label: 'Breed', name: 'breed', value: p.breed, maxlength: '60' }).el,
        field({ label: 'Age (years)', name: 'ageYears', type: 'number', value: p.ageYears ?? '', min: '0', max: '40', step: '0.5', inputmode: 'decimal' }).el,
        h('div', { class: 'span-2' }, field({ label: 'Grooming preferences', name: 'preferences', type: 'textarea', value: p.preferences, maxlength: '500', hint: 'Shampoo, cut style, handling notes.' }).el),
        h('div', { class: 'modal-actions span-2' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('paw', { size: 18 }), pet ? 'Save pet' : 'Add pet')));
      formSubmit(form, async (v) => {
        const saved = await groomingSvc.savePet({ ...v, id: pet?.id }, actor);
        toast(`${saved.name} saved.`);
        close(saved);
      });
      return form;
    }
  });
}

/* ---------- membership ---------- */

export async function openMembershipDialog({ actor, customerId = '' }) {
  const [customers, types] = await Promise.all([db.getAll('customers'), membershipsSvc.getMembershipTypes()]);
  return modal({
    title: 'Issue a membership pass', size: 'lg',
    content: (close) => {
      const today = new Date();
      const issue = field({ label: 'Issue date', name: 'issuedAt', type: 'date', value: toDateInput(today), required: true });
      const expiry = field({ label: 'Expiry date', name: 'expiresAt', type: 'date', value: toDateInput(addMonths(today, RULES.membershipValidityMonths)), required: true, hint: 'Defaults to one calendar year. Change it if the client agrees a different term.' });
      let expiryTouched = false;
      expiry.input.addEventListener('input', () => { expiryTouched = true; });
      issue.input.addEventListener('change', () => {
        if (!expiryTouched && issue.input.value) expiry.input.value = toDateInput(addMonths(new Date(`${issue.input.value}T00:00:00`), RULES.membershipValidityMonths));
      });
      const typeGroup = h('fieldset', { class: 'field span-2', dataset: { field: 'typeKey' } }, h('legend', null, 'Pass type'),
        h('div', { class: 'type-options' }, types.map((t, i) => h('label', { class: `type-option type-${t.accent}` },
          h('input', { type: 'radio', name: 'typeKey', value: t.key, checked: i === 0 }),
          h('span', { class: 'type-option-body' }, h('strong', null, t.name), h('span', null, t.perk), h('span', { class: 'type-price' }, `${formatMoney(t.pricePaise)} / year${t.includedSeconds ? ` · ${hoursLabel(t.includedSeconds)} studio time` : ''}`))))),
        h('span', { class: 'error-text', role: 'alert' }));
      const form = h('form', { class: 'form-grid', novalidate: true },
        h('div', { class: 'span-2' }, customerPicker({ customers, value: customerId }).el),
        typeGroup, issue.el, expiry.el,
        h('label', { class: 'check span-2' }, h('input', { type: 'checkbox', name: 'billFee', checked: true }), 'Send the membership fee to Billing (creates an “awaiting billing” order)'),
        h('div', { class: 'modal-actions span-2' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('card', { size: 18 }), 'Issue pass')));
      formSubmit(form, async (v) => {
        if (!v.customerId) throw Object.assign(new Error('Choose a customer.'), { fields: { customerId: 'Choose a customer.' } });
        const res = await membershipsSvc.createMembership({ customerId: v.customerId, typeKey: v.typeKey, issuedAt: fromLocalInput(v.issuedAt), expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`).toISOString() : null, billFee: v.billFee }, actor);
        toast(`Pass ${res.membership.code} issued${res.order ? ' — fee sent to billing' : ''}.`);
        close(res.membership);
      });
      return form;
    }
  });
}

/* ---------- grooming appointment ---------- */

function timeOptions() {
  const out = [];
  for (let hr = RULES.groomingDayStartHour; hr < RULES.groomingDayEndHour; hr++) {
    for (const m of [0, 30]) out.push({ value: `${String(hr).padStart(2, '0')}:${String(m).padStart(2, '0')}`, label: formatTime(new Date(2026, 0, 1, hr, m)) });
  }
  return out;
}

export async function openAppointmentDialog({ actor, appointment = null, customerId = '', date = null, groomerId = '' }) {
  const [customers, pets, services, users] = await Promise.all([db.getAll('customers'), db.getAll('pets'), db.getAll('groomingServices'), db.getAll('users')]);
  const groomers = users.filter((u) => u.role === 'grooming' && u.active);
  const a = appointment || {};
  const start = a.startAt ? new Date(a.startAt) : (date ? new Date(date) : null);
  const defaultDate = start || (() => { const d = new Date(); if (d.getHours() >= RULES.groomingDayEndHour - 1) d.setDate(d.getDate() + 1); return d; })();
  const defaultTime = start ? `${String(start.getHours()).padStart(2, '0')}:${start.getMinutes() < 30 ? '00' : '30'}` : (() => { const d = new Date(); const hr = Math.min(Math.max(d.getHours() + 1, RULES.groomingDayStartHour), RULES.groomingDayEndHour - 1); return `${String(hr).padStart(2, '0')}:00`; })();
  return modal({
    title: appointment ? 'Reschedule or edit appointment' : 'Book a grooming appointment', size: 'lg',
    content: (close) => {
      const petField = field({ label: 'Pet', name: 'petId', type: 'select', options: [], required: true });
      const fillPets = (cid, selected = '') => {
        clear(petField.input);
        const mine = pets.filter((p) => p.ownerId === cid && !p.archived);
        petField.input.appendChild(h('option', { value: '' }, mine.length ? 'Choose…' : (cid ? 'No pets yet — add one first' : 'Choose the customer first')));
        for (const p of mine) petField.input.appendChild(h('option', { value: p.id, selected: p.id === selected }, `${p.name} · ${p.breed || label(p.species)}`));
      };
      const picker = customerPicker({ customers, value: a.customerId || customerId, onChange: (cid) => fillPets(cid) });
      fillPets(a.customerId || customerId, a.petId);
      const dateField = field({ label: 'Date', name: 'date', type: 'date', value: toDateInput(defaultDate), required: true });
      const timeField = field({ label: 'Start time', name: 'time', type: 'select', value: defaultTime, options: timeOptions(), required: true });
      const svcField = field({ label: 'Service', name: 'serviceId', type: 'select', value: a.serviceId || '', required: true, options: [{ value: '', label: 'Choose…' }, ...services.filter((s) => s.active || s.id === a.serviceId).map((s) => ({ value: s.id, label: `${s.name} · ${s.durationMin} min · ${formatMoney(s.pricePaise)}` }))] });
      const groomerField = field({ label: 'Groomer', name: 'groomerId', type: 'select', value: a.groomerId || groomerId || groomers[0]?.id, required: true, options: groomers.map((g) => ({ value: g.id, label: g.name })) });
      const slots = h('div', { class: 'slot-row', 'aria-live': 'polite' });
      const suggest = h('button', { class: 'btn btn-sm btn-sage', type: 'button', onclick: async () => {
        clear(slots);
        if (!svcField.input.value || !groomerField.input.value) { slots.appendChild(h('span', { class: 'hint' }, 'Pick a service and groomer first.')); return; }
        const found = await groomingSvc.suggestSlots({ date: `${dateField.input.value}T00:00:00`, serviceId: svcField.input.value, groomerId: groomerField.input.value, petId: petField.input.value || null });
        if (!found.length) { slots.appendChild(h('span', { class: 'hint' }, 'No free slots that day — try another date or groomer.')); return; }
        slots.appendChild(h('span', { class: 'hint' }, 'Free:'));
        for (const s of found) {
          const d = new Date(s);
          const val = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          slots.appendChild(h('button', { class: 'chip', type: 'button', onclick: () => { timeField.input.value = val; timeField.input.focus(); } }, formatTime(d)));
        }
      } }, icon('clock', { size: 16 }), 'Find free slots');
      const form = h('form', { class: 'form-grid', novalidate: true },
        picker.el, petField.el, svcField.el, groomerField.el, dateField.el, timeField.el,
        h('div', { class: 'span-2 slot-wrap' }, suggest, slots),
        h('div', { class: 'span-2' }, field({ label: 'Notes for the groomer', name: 'notes', type: 'textarea', value: a.notes, maxlength: '500' }).el),
        h('div', { class: 'modal-actions span-2' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('calendar', { size: 18 }), appointment ? 'Save changes' : 'Book appointment')));
      formSubmit(form, async (v) => {
        const startAt = v.date && v.time ? new Date(`${v.date}T${v.time}:00`).toISOString() : '';
        const saved = await groomingSvc.saveAppointment({ id: appointment?.id, customerId: v.customerId, petId: v.petId, serviceId: v.serviceId, groomerId: v.groomerId, startAt, notes: v.notes }, actor)
          .catch((err) => { if (err.fields?.startAt) err.fields.date = err.fields.startAt; throw err; });
        toast(appointment ? 'Appointment updated.' : 'Appointment booked (pending confirmation).');
        close(saved);
      });
      return form;
    }
  });
}

/* ---------- gaming ---------- */

export async function openStartSessionDialog({ actor, membershipId = '', stationId = '' }) {
  const [memberships, customers, stations, sessions] = await Promise.all([db.getAll('memberships'), db.getAll('customers'), db.getAll('gamingStations'), db.getAll('gamingSessions')]);
  const cust = new Map(customers.map((c) => [c.id, c]));
  const busyStations = new Set(sessions.filter((s) => s.status !== 'ended').map((s) => s.stationId));
  const busyMembers = new Set(sessions.filter((s) => s.status !== 'ended').map((s) => s.membershipId));
  const eligible = memberships.filter((m) => m.gamingSecondsPurchased > 0).sort((a, b) => (cust.get(a.customerId)?.name || '').localeCompare(cust.get(b.customerId)?.name || ''));
  return modal({
    title: 'Start a gaming session', size: 'md', className: 'modal-lavender',
    content: (close) => {
      const info = h('div', { class: 'member-check', 'aria-live': 'polite' });
      const memberSelect = field({ label: 'Member', name: 'membershipId', type: 'select', value: membershipId, required: true, options: [{ value: '', label: 'Choose or scan below…' }, ...eligible.map((m) => {
        const st = effectiveMembershipStatus(m); const bal = gamingBalance(m).available;
        return { value: m.id, label: `${cust.get(m.customerId)?.name || 'Member'} · ${m.code} · ${st !== 'active' ? st : `${hoursLabel(bal)} left`}${busyMembers.has(m.id) ? ' · in session' : ''}` };
      })] });
      const code = h('input', { type: 'text', id: 'session-code', placeholder: 'Scan or type CP-XXXX-XXXX', autocomplete: 'off', 'aria-label': 'Membership code' });
      const showInfo = () => {
        clear(info);
        const m = memberships.find((x) => x.id === memberSelect.input.value);
        if (!m) return;
        const st = effectiveMembershipStatus(m); const bal = gamingBalance(m);
        const problem = st !== 'active' ? `This pass is ${st}.` : bal.available <= 0 ? 'No studio time left — top up first.' : busyMembers.has(m.id) ? 'Already in a session.' : null;
        info.append(h('p', { class: problem ? 'check-bad' : 'check-ok' }, icon(problem ? 'alert' : 'check', { size: 18 }),
          problem || `${cust.get(m.customerId)?.name} has ${hoursLabel(bal.available)} available (${hoursLabel(bal.used)} used of ${hoursLabel(bal.purchased)}).`));
      };
      memberSelect.input.addEventListener('change', showInfo);
      code.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const parsed = membershipsSvc.parseScanInput(code.value);
        const m = parsed && memberships.find((x) => x.code === parsed);
        if (!m) { clear(info).append(h('p', { class: 'check-bad' }, icon('alert', { size: 18 }), parsed ? `No pass with code ${parsed}.` : 'That doesn’t look like a pass code.')); return; }
        if (![...memberSelect.input.options].some((o) => o.value === m.id)) memberSelect.input.appendChild(h('option', { value: m.id }, `${cust.get(m.customerId)?.name} · ${m.code} · no studio hours`));
        memberSelect.input.value = m.id;
        showInfo();
      });
      const stationField = field({ label: 'Station', name: 'stationId', type: 'select', value: stationId, required: true, options: [{ value: '', label: 'Choose…' }, ...stations.filter((s) => s.active).sort((a, b) => a.order - b.order).map((s) => ({ value: s.id, label: `${s.name} · ${s.kind}${busyStations.has(s.id) ? ' (in use)' : ''}`, disabled: busyStations.has(s.id) }))] });
      const form = h('form', { novalidate: true },
        h('div', { class: 'field' }, h('label', { for: 'session-code' }, 'Scan pass (USB scanner or type, then Enter)'), code),
        memberSelect.el, info, stationField.el,
        h('p', { class: 'hint' }, 'Time is deducted when the session ends. Timers keep running across refreshes. No PC/console is actually locked.'),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('play', { size: 18 }), 'Start session')));
      formSubmit(form, async (v) => {
        const s = await gamingSvc.startSession({ membershipId: v.membershipId, stationId: v.stationId }, actor);
        toast('Session started — the clock is running.');
        close(s);
      });
      setTimeout(showInfo, 0);
      return form;
    }
  });
}

export async function openTopUpDialog({ actor, membership }) {
  const [packages, customer] = await Promise.all([db.getAll('gamingPackages'), db.get('customers', membership.customerId)]);
  const active = packages.filter((p) => p.active).sort((a, b) => (a.custom ? 1 : 0) - (b.custom ? 1 : 0) || a.hours - b.hours);
  return modal({
    title: `Top up studio time · ${customer?.name || membership.code}`, className: 'modal-lavender',
    content: (close) => {
      const custom = h('input', { type: 'number', name: 'customHours', id: 'custom-hours', min: '0.5', max: '100', step: '0.5', value: '2', inputmode: 'decimal', 'aria-label': 'Custom hours' });
      const form = h('form', { novalidate: true },
        h('p', { class: 'hint' }, `Current balance: ${hoursLabel(gamingBalance(membership).available)}. Hours are added when Billing marks the order paid.`),
        h('fieldset', { class: 'field', dataset: { field: 'packageId' } }, h('legend', null, 'Package (provisional prices)'),
          h('div', { class: 'pkg-options' }, active.map((p, i) => h('label', { class: 'pkg-option' },
            h('input', { type: 'radio', name: 'packageId', value: p.id, checked: i === 0 }),
            h('span', { class: 'pkg-body' }, h('strong', null, p.custom ? 'Custom hours' : `${p.hours} h · ${p.name}`),
              h('span', null, p.custom ? `${formatMoney(p.pricePerHourPaise || p.pricePaise)} per hour` : formatMoney(p.pricePaise)),
              p.custom ? custom : null)))),
          h('span', { class: 'error-text', role: 'alert' })),
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => close() }, 'Cancel'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, icon('receipt', { size: 18 }), 'Send to billing')));
      formSubmit(form, async (v) => {
        const order = await gamingSvc.requestTopUp({ membershipId: membership.id, packageId: v.packageId, customHours: v.customHours }, actor);
        toast(`${order.orderNumber} sent to billing · ${formatMoney(order.totalPaise)} incl. GST.`, { action: { label: 'Open handoffs', onClick: () => { location.hash = '#/handoffs'; } } });
        close(order);
      });
      return form;
    }
  });
}

export { paiseToRupees, formatDate };
