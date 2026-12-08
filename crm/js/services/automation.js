/**
 * WhatsApp demo automation — EVERY message is SIMULATED. Nothing leaves the browser.
 *
 * - Triggers are connected to real local actions (lead created, appointment
 *   confirmed/completed, session ended, registration found, expiry approaching).
 * - Consent is respected: no WhatsApp consent → message stored as `skipped`.
 * - Each message has a unique `dedupeKey`, so re-running a trigger never duplicates.
 * - Scheduled messages are evaluated while the CRM is open (every 15 s) and when it
 *   is reopened. There is NO background delivery when every tab is closed.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, formatDateTime, formatDate, hoursLabel, isValidPhone, normalizePhone, cleanText } from '../../../shared/utils.js';
import { BusinessError, logActivity, gamingBalance, effectiveMembershipStatus } from '../../../shared/transactions.js';
import { RULES } from '../../../shared/config.js';

export const TRIGGERS = Object.freeze({
  enquiry_welcome: { label: 'Enquiry welcome', when: 'A new lead is created (manual or Instagram import)', vars: ['customer'] },
  grooming_confirmation: { label: 'Grooming confirmation', when: 'An appointment is confirmed or rescheduled', vars: ['customer', 'pet', 'appointment_date'] },
  grooming_reminder: { label: 'Grooming reminder', when: 'Before a confirmed appointment (offset)', vars: ['customer', 'pet', 'appointment_date'] },
  grooming_completion: { label: 'Grooming completed', when: 'An appointment is marked completed', vars: ['customer', 'pet'] },
  gaming_low_balance: { label: 'Low gaming balance', when: 'A session ends with less than 1 h left', vars: ['customer', 'membership_id', 'remaining_hours'] },
  membership_expiry: { label: 'Membership expiry', when: 'Before a pass expires (offset)', vars: ['customer', 'membership_id', 'expiry_date'] },
  event_registration: { label: 'Event registration', when: 'A website registration is found', vars: ['customer', 'event_name', 'event_date'] },
  event_reminder: { label: 'Event reminder', when: 'Before an event starts (offset)', vars: ['customer', 'event_name', 'event_date'] }
});

export const ALL_VARIABLES = ['customer', 'pet', 'appointment_date', 'membership_id', 'remaining_hours', 'event_name', 'event_date', 'expiry_date'];

export const SAMPLE_VARS = {
  customer: 'Aanya Sharma', pet: 'Biscuit', appointment_date: 'Sat 6 Dec, 11:00 am', membership_id: 'CP-7KQ2-M9XA',
  remaining_hours: '0.5 h', event_name: 'Puppy Social Hour', event_date: 'Sat 6 Dec, 5:00 pm', expiry_date: '12 Dec 2026'
};

/** Replaces {{variable}} tokens. Unknown tokens are left visible so staff notice them. */
export function renderTemplate(template, vars = {}) {
  return String(template || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, key) => (vars[key] != null && vars[key] !== '' ? String(vars[key]) : m));
}

export function unknownVariables(template) {
  const found = [...String(template || '').matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]);
  return [...new Set(found.filter((v) => !ALL_VARIABLES.includes(v)))];
}

const MSG_STORES = ['messages', 'automationRules', 'customers', 'leads', 'activities'];

/**
 * Queues a message for a trigger. Returns the message (existing one if the
 * dedupeKey was already used) or null when the rule is disabled/missing.
 */
export async function queueTrigger({ trigger, customerId = null, leadId = null, vars = {}, dedupeKey, scheduledFor = null, relatedType = null, relatedId = null }) {
  if (!TRIGGERS[trigger]) throw new Error(`Unknown trigger ${trigger}`);
  if (!dedupeKey) throw new Error('queueTrigger needs a dedupeKey');
  return db.transaction(MSG_STORES, 'readwrite', (tx) => queueTriggerInTx(tx, { trigger, customerId, leadId, vars, dedupeKey, scheduledFor, relatedType, relatedId }), { source: 'automation' });
}

async function queueTriggerInTx(tx, { trigger, customerId, leadId, vars, dedupeKey, scheduledFor, relatedType, relatedId }) {
  const existing = await tx.getOneByIndex('messages', 'dedupeKey', dedupeKey);
  if (existing) return existing;
  const rules = await tx.getAllByIndex('automationRules', 'trigger', trigger);
  const rule = rules[0];
  if (!rule || !rule.enabled) return null;
  const person = customerId ? await tx.get('customers', customerId) : (leadId ? await tx.get('leads', leadId) : null);
  if (!person) return null;
  const t = nowISO();
  const consent = Boolean(person.consent?.whatsapp) && person.contactPreference !== 'none';
  const body = renderTemplate(rule.template, { customer: person.name, ...vars });
  const message = {
    id: uid('msg'), ruleId: rule.id, trigger, customerId: customerId || null, leadId: leadId || null, channel: 'whatsapp',
    to: person.phone || '', body, status: consent ? 'scheduled' : 'skipped',
    scheduledFor: scheduledFor || t, sentAt: null, attempts: 0,
    error: consent ? null : 'No WhatsApp consent recorded — not sent', dedupeKey, simulated: true,
    relatedType, relatedId, createdAt: t, updatedAt: t
  };
  await tx.add('messages', message);
  return message;
}

/** Simulated provider: invalid numbers fail; optional random failure rate for demos. */
function simulateSend(message, failureRate) {
  if (!isValidPhone(message.to)) return { ok: false, error: 'Simulated failure: not a valid WhatsApp number' };
  if (failureRate > 0 && Math.random() < failureRate) return { ok: false, error: 'Simulated provider timeout' };
  return { ok: true };
}

/** Sends every due scheduled message (simulated). Returns counts. Writes nothing when nothing is due. */
export async function processDueMessages(now = new Date()) {
  const pending = await db.getAllByIndex('messages', 'status', 'scheduled');
  if (!pending.some((m) => new Date(m.scheduledFor) <= now)) return { sent: 0, failed: 0 };
  const settings = (await db.get('settings', 'automation')) || {};
  const failureRate = Math.min(1, Math.max(0, Number(settings.simulatedFailureRate) || 0));
  return db.transaction(['messages', 'settings'], 'readwrite', async (tx) => {
    const scheduled = await tx.getAllByIndex('messages', 'status', 'scheduled');
    let sent = 0; let failed = 0;
    for (const m of scheduled) {
      if (new Date(m.scheduledFor) > now) continue;
      const result = simulateSend(m, failureRate);
      const t = nowISO();
      m.attempts = (m.attempts || 0) + 1;
      m.updatedAt = t;
      if (result.ok) { m.status = 'sent'; m.sentAt = t; m.error = null; sent++; } else { m.status = 'failed'; m.error = result.error; failed++; }
      await tx.put('messages', m);
    }
    const s = (await tx.get('settings', 'automation')) || { id: 'automation', createdAt: nowISO() };
    s.lastRunAt = nowISO(); s.updatedAt = s.lastRunAt;
    await tx.put('settings', s);
    return { sent, failed };
  }, { source: 'automation' });
}

export async function retryMessage(messageId) {
  await db.transaction(['messages'], 'readwrite', async (tx) => {
    const m = await tx.get('messages', messageId);
    if (!m) throw new BusinessError('Message not found.', 'not_found');
    if (m.status !== 'failed') throw new BusinessError('Only failed messages can be retried.');
    m.status = 'scheduled';
    m.scheduledFor = nowISO();
    m.error = null;
    m.updatedAt = nowISO();
    await tx.put('messages', m);
  }, { source: 'automation' });
  return processDueMessages(new Date());
}

export async function cancelMessage(messageId) {
  return db.transaction(['messages'], 'readwrite', async (tx) => {
    const m = await tx.get('messages', messageId);
    if (!m) throw new BusinessError('Message not found.', 'not_found');
    if (m.status !== 'scheduled') throw new BusinessError('Only scheduled messages can be cancelled.');
    m.status = 'cancelled';
    m.updatedAt = nowISO();
    await tx.put('messages', m);
    return m;
  }, { source: 'automation' });
}

/** Correct a number on a failed message, then retry. */
export async function updateRecipient(messageId, phone) {
  if (!isValidPhone(phone)) throw new BusinessError('Enter a valid 10-digit mobile number.', 'validation');
  await db.transaction(['messages'], 'readwrite', async (tx) => {
    const m = await tx.get('messages', messageId);
    if (!m) throw new BusinessError('Message not found.', 'not_found');
    m.to = normalizePhone(phone);
    m.updatedAt = nowISO();
    await tx.put('messages', m);
  }, { source: 'automation' });
}

export async function saveRule(rule, actor) {
  const template = cleanText(rule.template, 1000);
  if (template.length < 5) throw new BusinessError('The template is too short.', 'validation');
  const unknown = unknownVariables(template);
  if (unknown.length) throw new BusinessError(`Unknown variable${unknown.length > 1 ? 's' : ''}: ${unknown.map((u) => `{{${u}}}`).join(', ')}`, 'validation');
  const offset = Math.round(Number(rule.offsetMinutes) || 0);
  if (offset > 0) throw new BusinessError('Reminder offsets must be zero or negative (before the event).', 'validation');
  return db.transaction(['automationRules', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const existing = await tx.get('automationRules', rule.id);
    if (!existing) throw new BusinessError('Rule not found.', 'not_found');
    const updated = { ...existing, template, enabled: Boolean(rule.enabled), offsetMinutes: offset, updatedAt: nowISO() };
    await tx.put('automationRules', updated);
    await logActivity(tx, { type: 'automation_rule', entityId: rule.id, actorId: actor?.id, summary: `Automation “${existing.name}” ${updated.enabled ? 'saved (enabled)' : 'saved (disabled)'}` });
    return updated;
  }, { source: 'automation' });
}

export async function setFailureRate(rate) {
  const r = Math.min(1, Math.max(0, Number(rate) || 0));
  return db.transaction(['settings'], 'readwrite', async (tx) => {
    const s = (await tx.get('settings', 'automation')) || { id: 'automation', createdAt: nowISO() };
    s.simulatedFailureRate = r; s.updatedAt = nowISO();
    await tx.put('settings', s);
    return s;
  }, { source: 'automation' });
}

/**
 * Evaluates time-based and website-originated triggers. Safe to call often:
 * dedupe keys make it idempotent. Returns number of new messages queued.
 */
export async function scanScheduledTriggers(now = new Date()) {
  const data = await db.snapshot(['automationRules', 'appointments', 'pets', 'memberships', 'events', 'eventRegistrations', 'messages']);
  const rule = (trig) => data.automationRules.find((r) => r.trigger === trig);
  const has = new Set(data.messages.map((m) => m.dedupeKey));
  const pets = new Map(data.pets.map((p) => [p.id, p]));
  const events = new Map(data.events.map((e) => [e.id, e]));
  const jobs = [];
  const horizon = now.getTime() + 3 * 86400000;

  const rr = rule('grooming_reminder');
  if (rr?.enabled) {
    for (const a of data.appointments) {
      const start = new Date(a.startAt).getTime();
      if (a.status !== 'confirmed' || start <= now.getTime() || start > horizon) continue;
      const key = `grooming_reminder:${a.id}:${a.startAt}`;
      if (has.has(key)) continue;
      const when = Math.max(now.getTime(), start + (rr.offsetMinutes || 0) * 60000);
      jobs.push({ trigger: 'grooming_reminder', customerId: a.customerId, dedupeKey: key, scheduledFor: new Date(when).toISOString(), relatedType: 'appointment', relatedId: a.id, vars: { pet: pets.get(a.petId)?.name || 'your pet', appointment_date: formatDateTime(a.startAt) } });
    }
  }
  const re = rule('membership_expiry');
  if (re?.enabled) {
    for (const m of data.memberships) {
      if (effectiveMembershipStatus(m, now) !== 'active') continue;
      const exp = new Date(m.expiresAt).getTime();
      const sendAt = exp + (re.offsetMinutes || 0) * 60000;
      if (exp - now.getTime() > RULES.membershipExpiryWarningDays * 86400000) continue; // outside the warning window — queue later
      const key = `membership_expiry:${m.id}:${m.expiresAt}`;
      if (has.has(key)) continue;
      jobs.push({ trigger: 'membership_expiry', customerId: m.customerId, dedupeKey: key, scheduledFor: new Date(Math.max(now.getTime(), sendAt)).toISOString(), relatedType: 'membership', relatedId: m.id, vars: { membership_id: m.code, expiry_date: formatDate(m.expiresAt) } });
    }
  }
  const rg = rule('event_registration');
  const rm = rule('event_reminder');
  for (const r of data.eventRegistrations) {
    const ev = events.get(r.eventId);
    if (!ev || !r.customerId || r.attendance === 'cancelled') continue;
    const evStart = new Date(ev.startAt).getTime();
    if (rg?.enabled && evStart > now.getTime()) {
      const key = `event_registration:${r.id}`;
      if (!has.has(key)) jobs.push({ trigger: 'event_registration', customerId: r.customerId, dedupeKey: key, relatedType: 'registration', relatedId: r.id, vars: { event_name: ev.title, event_date: formatDateTime(ev.startAt) } });
    }
    if (rm?.enabled && evStart > now.getTime() && evStart <= horizon) {
      const key = `event_reminder:${r.id}:${ev.startAt}`;
      const when = Math.max(now.getTime(), evStart + (rm.offsetMinutes || 0) * 60000);
      if (!has.has(key)) jobs.push({ trigger: 'event_reminder', customerId: r.customerId, dedupeKey: key, scheduledFor: new Date(when).toISOString(), relatedType: 'registration', relatedId: r.id, vars: { event_name: ev.title, event_date: formatDateTime(ev.startAt) } });
    }
  }
  if (jobs.length === 0) return 0;
  return db.transaction(MSG_STORES, 'readwrite', async (tx) => {
    let created = 0;
    for (const j of jobs) {
      const before = await tx.getOneByIndex('messages', 'dedupeKey', j.dedupeKey);
      if (before) continue;
      const m = await queueTriggerInTx(tx, { leadId: null, scheduledFor: null, relatedType: null, relatedId: null, ...j });
      if (m) created++;
    }
    return created;
  }, { source: 'automation' });
}

/** One full cycle: scan for new scheduled triggers, then deliver what is due. */
export async function runAutomationCycle(now = new Date()) {
  const queued = await scanScheduledTriggers(now);
  const { sent, failed } = await processDueMessages(now);
  return { queued, sent, failed };
}

/* ---------- trigger helpers used by other services (after their commit) ---------- */

export function triggerLowBalance({ membership, customerId, sessionId, lowBalanceSeconds = 3600 }) {
  const { available } = gamingBalance(membership);
  if (available >= lowBalanceSeconds) return Promise.resolve(null);
  return queueTrigger({ trigger: 'gaming_low_balance', customerId, dedupeKey: `gaming_low_balance:${sessionId}`, relatedType: 'membership', relatedId: membership.id, vars: { membership_id: membership.code, remaining_hours: hoursLabel(available) } });
}

export function logAutomationActivity(summary, actor) {
  return db.transaction(['activities'], 'readwrite', (tx) => logActivity(tx, { type: 'automation', actorId: actor?.id, summary }));
}
