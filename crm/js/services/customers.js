/**
 * Customers: validation, normalised duplicate detection, CRUD, archive, notes,
 * and the aggregated profile timeline (reads billing- and website-owned stores).
 * Duplicates are never merged silently — the caller must confirm explicitly.
 */
import * as db from '../../../shared/db.js';
import { ENUMS } from '../../../shared/config.js';
import { uid, nowISO, normalizePhone, normalizeEmail, isValidPhone, isValidEmail, cleanText } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit, effectiveMembershipStatus } from '../../../shared/transactions.js';

export function validateCustomer(data) {
  const errors = {};
  const name = cleanText(data.name, 120);
  if (name.length < 2) errors.name = 'Enter the customer’s name (at least 2 characters).';
  if (!data.phone && !data.email) errors.phone = 'Add a phone number or an email so we can reach them.';
  if (data.phone && !isValidPhone(data.phone)) errors.phone = 'Enter a 10-digit Indian mobile number (starts with 6–9).';
  if (data.email && !isValidEmail(data.email)) errors.email = 'Enter a valid email address.';
  const interests = (data.interests || []).filter((i) => ENUMS.interests.includes(i));
  if (interests.length === 0) errors.interests = 'Pick at least one interest.';
  if (data.source && !ENUMS.customerSources.includes(data.source)) errors.source = 'Unknown source.';
  if (data.contactPreference && !ENUMS.contactPreferences.includes(data.contactPreference)) errors.contactPreference = 'Unknown preference.';
  return errors;
}

/** Finds customers sharing a normalised phone or email. Runs inside `tx` if given. */
export async function findDuplicateCustomers({ phone, email, excludeId = null }, tx = null) {
  const p = normalizePhone(phone);
  const e = normalizeEmail(email);
  const run = async (t) => {
    const found = new Map();
    if (p) for (const c of await t.getAllByIndex('customers', 'phoneNormalized', p)) found.set(c.id, { customer: c, on: 'phone' });
    if (e) for (const c of await t.getAllByIndex('customers', 'emailNormalized', e)) {
      found.set(c.id, { customer: c, on: found.has(c.id) ? 'phone & email' : 'email' });
    }
    if (excludeId) found.delete(excludeId);
    return [...found.values()];
  };
  return tx ? run(tx) : db.transaction(['customers'], 'readonly', run);
}

export function buildCustomerRecord(data, existing = null) {
  const t = nowISO();
  const phone = cleanText(data.phone, 20);
  const email = cleanText(data.email, 160);
  return {
    ...(existing || {}),
    id: existing?.id || uid('cus'),
    name: cleanText(data.name, 120),
    phone, phoneNormalized: normalizePhone(phone) || undefined,
    email, emailNormalized: normalizeEmail(email) || undefined,
    interests: [...new Set((data.interests || []).filter((i) => ENUMS.interests.includes(i)))],
    source: data.source || existing?.source || 'manual',
    contactPreference: data.contactPreference || 'whatsapp',
    membershipStatus: existing?.membershipStatus || 'none',
    notes: cleanText(data.notes, 2000),
    registeredAt: existing?.registeredAt || data.registeredAt || t,
    consent: {
      whatsapp: Boolean(data.consentWhatsapp ?? existing?.consent?.whatsapp),
      marketing: Boolean(data.consentMarketing ?? existing?.consent?.marketing),
      updatedAt: t
    },
    archived: existing?.archived || false,
    createdAt: existing?.createdAt || t,
    updatedAt: t
  };
}

/**
 * Creates or updates a customer. Throws BusinessError('duplicate') with
 * `.matches` unless `allowDuplicate` is true (user explicitly confirmed).
 */
export async function saveCustomer(data, actor, { allowDuplicate = false } = {}) {
  const errors = validateCustomer(data);
  if (Object.keys(errors).length) {
    const err = new BusinessError('Please fix the highlighted fields.', 'validation');
    err.fields = errors;
    throw err;
  }
  return db.transaction(['customers', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('customers', data.id) : null;
    if (data.id && !existing) throw new BusinessError('This customer no longer exists.', 'not_found');
    const matches = await findDuplicateCustomers({ phone: data.phone, email: data.email, excludeId: data.id }, tx);
    if (matches.length && !allowDuplicate) {
      const err = new BusinessError(`Possible duplicate: ${matches.map((m) => `${m.customer.name} (same ${m.on})`).join(', ')}.`, 'duplicate');
      err.matches = matches.map((m) => ({ id: m.customer.id, name: m.customer.name, on: m.on }));
      throw err;
    }
    const record = buildCustomerRecord(data, existing);
    await tx.put('customers', record);
    await logActivity(tx, {
      type: existing ? 'customer_updated' : 'customer_created', customerId: record.id, entityId: record.id, actorId: actor?.id,
      summary: existing ? 'Profile updated' : `Customer profile created${matches.length ? ' (duplicate confirmed by staff)' : ''}`
    });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: existing ? 'update' : 'create', store: 'customers', recordId: record.id, summary: record.name });
    return record;
  }, { source: 'crm' });
}

export async function setArchived(customerId, archived, actor) {
  return db.transaction(['customers', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const c = await tx.get('customers', customerId);
    if (!c) throw new BusinessError('Customer not found.', 'not_found');
    c.archived = Boolean(archived);
    c.updatedAt = nowISO();
    await tx.put('customers', c);
    await logActivity(tx, { type: archived ? 'customer_archived' : 'customer_restored', customerId, entityId: customerId, actorId: actor?.id, summary: archived ? 'Profile archived' : 'Profile restored' });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: archived ? 'archive' : 'restore', store: 'customers', recordId: customerId });
    return c;
  }, { source: 'crm' });
}

export async function addNote(customerId, text, actor) {
  const note = cleanText(text, 1000);
  if (note.length < 2) throw new BusinessError('Write a short note first.', 'validation');
  return db.transaction(['customers', 'activities'], 'readwrite', async (tx) => {
    const c = await tx.get('customers', customerId);
    if (!c) throw new BusinessError('Customer not found.', 'not_found');
    return logActivity(tx, { type: 'note', customerId, entityId: customerId, actorId: actor?.id, summary: note });
  }, { source: 'crm' });
}

/** Everything the profile page shows, from one consistent read snapshot. */
export async function getCustomerProfile(customerId) {
  const stores = ['customers', 'pets', 'appointments', 'groomingServices', 'memberships', 'gamingSessions', 'gamingStations',
    'orders', 'payments', 'eventRegistrations', 'events', 'messages', 'activities', 'users', 'leads'];
  return db.transaction(stores, 'readonly', async (tx) => {
    const customer = await tx.get('customers', customerId);
    if (!customer) return null;
    const [pets, appointments, memberships, sessions, orders, payments, registrations, messages, activities, leads] = await Promise.all([
      tx.getAllByIndex('pets', 'ownerId', customerId),
      tx.getAllByIndex('appointments', 'customerId', customerId),
      tx.getAllByIndex('memberships', 'customerId', customerId),
      tx.getAllByIndex('gamingSessions', 'customerId', customerId),
      tx.getAllByIndex('orders', 'customerId', customerId),
      tx.getAllByIndex('payments', 'customerId', customerId),
      tx.getAllByIndex('eventRegistrations', 'customerId', customerId),
      tx.getAllByIndex('messages', 'customerId', customerId),
      tx.getAllByIndex('activities', 'customerId', customerId),
      tx.getAll('leads')
    ]);
    const [services, events, stations, users] = await Promise.all([
      tx.getAll('groomingServices'), tx.getAll('events'), tx.getAll('gamingStations'), tx.getAll('users')
    ]);
    return {
      customer, pets, appointments, memberships, sessions, orders, payments, registrations, messages, activities,
      leads: leads.filter((l) => l.convertedCustomerId === customerId),
      services, events, stations, users
    };
  });
}

/** Derived membership status for list display (active wins over expired). */
export function membershipSummary(memberships) {
  if (!memberships || memberships.length === 0) return 'none';
  const statuses = memberships.map((m) => effectiveMembershipStatus(m));
  if (statuses.includes('active')) return 'active';
  if (statuses.includes('suspended')) return 'suspended';
  return 'expired';
}

/** Builds a merged, newest-first timeline from a profile bundle. */
export function buildTimeline(p) {
  const items = [];
  const svc = new Map(p.services.map((s) => [s.id, s]));
  const pet = new Map(p.pets.map((x) => [x.id, x]));
  const ev = new Map(p.events.map((x) => [x.id, x]));
  const stn = new Map(p.stations.map((x) => [x.id, x]));
  for (const a of p.activities) items.push({ at: a.createdAt, kind: a.type === 'note' ? 'note' : 'activity', title: a.summary, icon: a.type === 'note' ? 'edit' : 'sparkle' });
  for (const ap of p.appointments) items.push({ at: ap.startAt, kind: 'grooming', title: `${svc.get(ap.serviceId)?.name || 'Grooming'} for ${pet.get(ap.petId)?.name || 'pet'}`, status: ap.status, icon: 'scissors' });
  for (const s of p.sessions) items.push({ at: s.startedAt, kind: 'gaming', title: `Gaming on ${stn.get(s.stationId)?.name || 'station'}`, status: s.status, seconds: s.chargedSeconds, icon: 'gamepad' });
  for (const o of p.orders) items.push({ at: o.createdAt, kind: o.kind === 'cafe' ? 'cafe' : 'billing', title: o.kind === 'cafe' ? `Café order ${o.orderNumber}` : `${o.lines.map((l) => l.name).join(', ')}`, status: o.status, amount: o.totalPaise, icon: o.kind === 'cafe' ? 'cup' : 'receipt' });
  for (const r of p.registrations) items.push({ at: r.createdAt, kind: 'event', title: `Registered for ${ev.get(r.eventId)?.title || 'event'} · ${r.tickets} ticket${r.tickets > 1 ? 's' : ''}`, status: r.paymentStatus, icon: 'ticket' });
  for (const m of p.messages) items.push({ at: m.sentAt || m.scheduledFor || m.createdAt, kind: 'message', title: m.body, status: m.status, icon: 'chat' });
  return items.filter((i) => i.at).sort((a, b) => new Date(b.at) - new Date(a.at));
}
