/**
 * One customer identity across modules: normalised phone/email lookup, duplicate-checked
 * quick add (never a silent merge), and membership-code lookup for counters and doors.
 * The CRM owns customers; these shared functions create records in the CRM's shape.
 */
import * as db from './db.js';
import { uid, nowISO, cleanText, normalizePhone, normalizeEmail, isValidPhone, isValidEmail, matchesQuery } from './utils.js';
import { BusinessError, logActivity, audit, effectiveMembershipStatus, gamingBalance } from './transactions.js';

/** Accepts "CP-7KQ2-M9XA", "cp 7kq2 m9xa", "CP7KQ2M9XA" or a pass URL containing ?code=. */
export function parseMembershipCode(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  const urlMatch = s.match(/[?&]code=([^&#\s]+)/i);
  if (urlMatch) { try { s = decodeURIComponent(urlMatch[1]); } catch { return null; } }
  const compact = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = compact.match(/^CP([A-Z0-9]{4})([A-Z0-9]{4})$/);
  return m ? `CP-${m[1]}-${m[2]}` : null;
}

/** Returns { status: ok|invalid_format|not_found|expired|suspended, membership, customer, type, balance }. */
export async function lookupMembership(raw) {
  const code = parseMembershipCode(raw);
  if (!code) return { status: 'invalid_format', code: null };
  const membership = await db.getOneByIndex('memberships', 'code', code);
  if (!membership) return { status: 'not_found', code };
  const [customer, types] = await Promise.all([db.get('customers', membership.customerId), db.get('settings', 'membershipTypes')]);
  const type = (types?.items || []).find((t) => t.key === membership.type) || null;
  const status = effectiveMembershipStatus(membership);
  return { status: status === 'active' ? 'ok' : status, code, membership, customer, type, balance: gamingBalance(membership) };
}

export async function searchCustomers(query, { limit = 12 } = {}) {
  const q = String(query || '').trim();
  const all = (await db.getAll('customers')).filter((c) => !c.archived);
  if (!q) return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit);
  const phone = normalizePhone(q);
  return all.filter((c) => (phone && phone.length >= 4 && (c.phoneNormalized || '').includes(phone)) || matchesQuery(c, q, ['name', 'email', 'phone']))
    .sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}

export async function findDuplicateCustomersInTx(tx, { phone, email }) {
  const p = normalizePhone(phone);
  const e = normalizeEmail(email);
  const found = new Map();
  if (p) for (const c of await tx.getAllByIndex('customers', 'phoneNormalized', p)) found.set(c.id, { customer: c, on: 'phone' });
  if (e) for (const c of await tx.getAllByIndex('customers', 'emailNormalized', e)) if (!found.has(c.id)) found.set(c.id, { customer: c, on: 'email' });
  return [...found.values()];
}

/**
 * Creates a customer from the counter. Throws BusinessError('duplicate') with `.matches`
 * when the phone/email already belongs to someone, unless allowDuplicate is set by a person.
 */
export function quickAddCustomer({ name, phone = '', email = '', consentWhatsapp = false, source = 'walk_in' }, actor, { allowDuplicate = false } = {}) {
  const errors = {};
  const n = cleanText(name, 120);
  if (n.length < 2) errors.name = 'Enter the customer’s name.';
  if (!phone && !email) errors.phone = 'Add a phone number or an email.';
  if (phone && !isValidPhone(phone)) errors.phone = 'Enter a 10-digit Indian mobile number (starts with 6–9).';
  if (email && !isValidEmail(email)) errors.email = 'Enter a valid email address.';
  if (Object.keys(errors).length) return Promise.reject(Object.assign(new BusinessError('Please fix the highlighted fields.', 'validation'), { fields: errors }));
  return db.transaction(['customers', 'activities', 'auditLogs'], 'readwrite', async (tx) => {
    const matches = await findDuplicateCustomersInTx(tx, { phone, email });
    if (matches.length && !allowDuplicate) throw Object.assign(new BusinessError('Someone with this phone or email already exists.', 'duplicate'), { matches });
    const t = nowISO();
    const c = {
      id: uid('cus'), name: n, phone: cleanText(phone, 20), phoneNormalized: normalizePhone(phone) || undefined,
      email: cleanText(email, 160), emailNormalized: normalizeEmail(email) || undefined, interests: ['cafe'], source,
      contactPreference: phone ? 'whatsapp' : 'email', membershipStatus: 'none', notes: '', registeredAt: t,
      consent: { whatsapp: Boolean(consentWhatsapp), marketing: false, updatedAt: t }, archived: false, createdAt: t, updatedAt: t
    };
    await tx.add('customers', c);
    await logActivity(tx, { type: 'customer_created', customerId: c.id, entityId: c.id, actorId: actor?.id, summary: 'Customer added at the café counter' });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'create', store: 'customers', recordId: c.id, summary: c.name });
    return c;
  }, { source: 'billing' });
}
