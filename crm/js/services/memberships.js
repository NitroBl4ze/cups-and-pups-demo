/**
 * Memberships / digital passes: unique codes, configurable expiry (default one
 * calendar year), suspend/reactivate, renewal, stamps & rewards, and the scanner
 * lookup that validates a scanned or typed code.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, randomCode, addMonths, cleanText, formatDate } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit, effectiveMembershipStatus, gamingBalance, defaultExpiry, createBillingHandoffInTx, HANDOFF_STORES } from '../../../shared/transactions.js';

const MEM_STORES = [...new Set(['memberships', 'customers', 'gamingSessions', 'activities', 'auditLogs', 'settings', ...HANDOFF_STORES])];

export async function getMembershipTypes() {
  const s = await db.get('settings', 'membershipTypes');
  return s?.items || [];
}

export const findType = (types, key) => types.find((t) => t.key === key) || null;

/** Accepts "CP-7KQ2-M9XA", "cp 7kq2 m9xa", "CP7KQ2M9XA" or a pass URL containing ?code=. */
export function parseScanInput(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  const urlMatch = s.match(/[?&]code=([^&#\s]+)/i);
  if (urlMatch) s = decodeURIComponent(urlMatch[1]);
  const compact = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = compact.match(/^CP([A-Z0-9]{4})([A-Z0-9]{4})$/);
  if (!m) return null;
  return `CP-${m[1]}-${m[2]}`;
}

async function uniqueCode(tx) {
  for (let i = 0; i < 20; i++) {
    const code = `CP-${randomCode(2, 4)}`;
    // eslint-disable-next-line no-await-in-loop
    if (!(await tx.getOneByIndex('memberships', 'code', code))) return code;
  }
  throw new Error('Could not generate a unique membership code');
}

async function refreshCustomerStatus(tx, customerId) {
  const c = await tx.get('customers', customerId);
  if (!c) return;
  const all = await tx.getAllByIndex('memberships', 'customerId', customerId);
  const statuses = all.map((m) => effectiveMembershipStatus(m));
  c.membershipStatus = statuses.includes('active') ? 'active' : statuses.includes('suspended') ? 'suspended' : (statuses.length ? 'expired' : 'none');
  if (all.length && !c.interests.includes('membership')) c.interests = [...c.interests, 'membership'];
  c.updatedAt = nowISO();
  await tx.put('customers', c);
}

export async function createMembership({ customerId, typeKey, issuedAt = null, expiresAt = null, billFee = true, notes = '' }, actor) {
  if (!customerId) throw new BusinessError('Choose a customer for this pass.', 'validation');
  const types = await getMembershipTypes();
  const type = findType(types, typeKey);
  if (!type) throw new BusinessError('Choose a membership type.', 'validation');
  const issued = issuedAt ? new Date(issuedAt) : new Date();
  if (Number.isNaN(issued.getTime())) throw new BusinessError('Invalid issue date.', 'validation');
  const expiry = expiresAt ? new Date(expiresAt) : new Date(defaultExpiry(issued));
  if (Number.isNaN(expiry.getTime()) || expiry <= issued) throw new BusinessError('Expiry must be after the issue date.', 'validation');
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const customer = await tx.get('customers', customerId);
    if (!customer) throw new BusinessError('Customer not found.', 'not_found');
    if (customer.archived) throw new BusinessError('Restore this archived customer before issuing a pass.');
    const t = nowISO();
    const m = {
      id: uid('mem'), code: await uniqueCode(tx), customerId, type: type.key, issuedAt: issued.toISOString(), expiresAt: expiry.toISOString(),
      status: 'active', stamps: 0, rewardsRedeemed: 0, gamingSecondsPurchased: type.includedSeconds || 0, gamingSecondsUsed: 0,
      renewals: [], suspendedReason: null, notes: cleanText(notes, 500), createdAt: t, updatedAt: t
    };
    await tx.add('memberships', m);
    await refreshCustomerStatus(tx, customerId);
    let order = null;
    if (billFee && type.pricePaise > 0) {
      ({ order } = await createBillingHandoffInTx(tx, {
        kind: 'membership', customerId, idempotencyKey: `membership:${m.id}`, createdBy: actor?.id,
        lines: [{ itemType: 'membership', refId: m.id, name: `${type.name} membership (12 months)`, qty: 1, unitPaise: type.pricePaise }],
        meta: { membershipId: m.id }
      }));
    }
    await logActivity(tx, { type: 'membership_created', customerId, entityId: m.id, actorId: actor?.id, summary: `${type.name} pass issued · ${m.code}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'create', store: 'memberships', recordId: m.id, summary: m.code });
    return { membership: m, order };
  }, { source: 'crm' });
}

export async function renewMembership(membershipId, actor, { billFee = true } = {}) {
  const types = await getMembershipTypes();
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    if (m.status === 'suspended') throw new BusinessError('Reactivate this suspended pass before renewing it.');
    const type = findType(types, m.type);
    const base = new Date(Math.max(Date.now(), new Date(m.expiresAt).getTime()));
    const previous = m.expiresAt;
    m.expiresAt = addMonths(base, 12).toISOString();
    m.renewals = [...(m.renewals || []), { at: nowISO(), previousExpiry: previous, newExpiry: m.expiresAt, by: actor?.id || null }];
    m.updatedAt = nowISO();
    await tx.put('memberships', m);
    await refreshCustomerStatus(tx, m.customerId);
    let order = null;
    if (billFee && type?.pricePaise > 0) {
      ({ order } = await createBillingHandoffInTx(tx, {
        kind: 'membership', customerId: m.customerId, idempotencyKey: `renewal:${m.id}:${m.renewals.length}`, createdBy: actor?.id,
        lines: [{ itemType: 'membership', refId: m.id, name: `${type.name} renewal (12 months)`, qty: 1, unitPaise: type.pricePaise }],
        meta: { membershipId: m.id, renewal: m.renewals.length }
      }));
    }
    await logActivity(tx, { type: 'membership_renewed', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Pass ${m.code} renewed until ${formatDate(m.expiresAt)}` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'renew', store: 'memberships', recordId: m.id });
    return { membership: m, order };
  }, { source: 'crm' });
}

export async function setSuspended(membershipId, suspended, reason, actor) {
  if (suspended && cleanText(reason, 200).length < 3) throw new BusinessError('Give a short reason for suspending.', 'validation');
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    if (suspended) {
      const open = (await tx.getAllByIndex('gamingSessions', 'membershipId', membershipId)).filter((s) => s.status !== 'ended');
      if (open.length) throw new BusinessError('End the running gaming session before suspending this pass.');
    }
    m.status = suspended ? 'suspended' : 'active';
    m.suspendedReason = suspended ? cleanText(reason, 200) : null;
    m.updatedAt = nowISO();
    await tx.put('memberships', m);
    await refreshCustomerStatus(tx, m.customerId);
    await logActivity(tx, { type: suspended ? 'membership_suspended' : 'membership_reactivated', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: suspended ? `Pass ${m.code} suspended — ${m.suspendedReason}` : `Pass ${m.code} reactivated` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: suspended ? 'suspend' : 'reactivate', store: 'memberships', recordId: m.id });
    return m;
  }, { source: 'crm' });
}

export async function updateExpiry(membershipId, expiresAt, actor) {
  const d = new Date(expiresAt);
  if (Number.isNaN(d.getTime())) throw new BusinessError('Invalid expiry date.', 'validation');
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    if (d <= new Date(m.issuedAt)) throw new BusinessError('Expiry must be after the issue date.', 'validation');
    m.expiresAt = d.toISOString();
    m.updatedAt = nowISO();
    await tx.put('memberships', m);
    await refreshCustomerStatus(tx, m.customerId);
    await logActivity(tx, { type: 'membership_updated', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Expiry for ${m.code} set to ${formatDate(m.expiresAt)}` });
    return m;
  }, { source: 'crm' });
}

export async function addStamp(membershipId, actor) {
  const types = await getMembershipTypes();
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    const status = effectiveMembershipStatus(m);
    if (status !== 'active') throw new BusinessError(`Can’t stamp an ${status} pass.`);
    const goal = findType(types, m.type)?.stampGoal || 10;
    if ((m.stamps || 0) >= goal) throw new BusinessError('Stamp card is full — redeem the reward first.');
    m.stamps = (m.stamps || 0) + 1;
    m.updatedAt = nowISO();
    await tx.put('memberships', m);
    await logActivity(tx, { type: 'membership_stamp', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Stamp added — ${m.stamps} of ${goal}${m.stamps === goal ? ' · reward unlocked!' : ''}` });
    return { membership: m, goal, rewardReady: m.stamps >= goal };
  }, { source: 'crm' });
}

export async function redeemReward(membershipId, actor) {
  const types = await getMembershipTypes();
  return db.transaction(MEM_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    const goal = findType(types, m.type)?.stampGoal || 10;
    if ((m.stamps || 0) < goal) throw new BusinessError(`Needs ${goal - (m.stamps || 0)} more stamp(s) first.`);
    m.stamps = 0;
    m.rewardsRedeemed = (m.rewardsRedeemed || 0) + 1;
    m.updatedAt = nowISO();
    await tx.put('memberships', m);
    await logActivity(tx, { type: 'membership_reward', customerId: m.customerId, entityId: m.id, actorId: actor?.id, summary: `Reward redeemed on ${m.code} (#${m.rewardsRedeemed})` });
    return m;
  }, { source: 'crm' });
}

/**
 * Scanner lookup. result: ok | invalid_format | not_found | expired | suspended
 * `needSeconds` > 0 additionally flags insufficient gaming balance.
 */
export async function lookupMembership(raw, { needSeconds = 0 } = {}) {
  const code = parseScanInput(raw);
  if (!code) return { result: 'invalid_format', input: String(raw || '').slice(0, 80) };
  return db.transaction(['memberships', 'customers', 'gamingSessions', 'activities', 'gamingStations'], 'readonly', async (tx) => {
    const m = await tx.getOneByIndex('memberships', 'code', code);
    if (!m) return { result: 'not_found', code };
    const customer = await tx.get('customers', m.customerId);
    const sessions = (await tx.getAllByIndex('gamingSessions', 'membershipId', m.id)).sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
    const activities = (await tx.getAllByIndex('activities', 'entityId', m.id)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 6);
    const stations = await tx.getAll('gamingStations');
    const status = effectiveMembershipStatus(m);
    const balance = gamingBalance(m);
    const base = { code, membership: m, customer, sessions, activities, stations, status, balance };
    if (status === 'suspended') return { ...base, result: 'suspended' };
    if (status === 'expired') return { ...base, result: 'expired' };
    if (needSeconds > 0 && balance.available < needSeconds) return { ...base, result: 'insufficient_balance' };
    return { ...base, result: 'ok' };
  });
}
