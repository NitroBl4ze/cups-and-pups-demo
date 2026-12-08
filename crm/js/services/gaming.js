/**
 * Gaming studio sessions. Time is stored as integer seconds plus persisted ISO
 * timestamps, so a page refresh never resets a timer:
 *
 *   elapsed = accumulatedSeconds + (status === 'active' ? now - lastResumedAt : 0)
 *
 * Balance is deducted ONCE, when the session ends, inside a single transaction
 * that updates the session and the membership together (no duplicate deductions:
 * an already-ended session returns without charging again). Charges are capped at
 * the available balance, so balances never go negative; over-runs are flagged.
 * No real PC/console locking happens — this is a staff-side timer.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, cleanText, rupeesToPaise, formatDuration, hoursLabel } from '../../../shared/utils.js';
import { BusinessError, logActivity, audit, effectiveMembershipStatus, gamingBalance, createBillingHandoffInTx, HANDOFF_STORES } from '../../../shared/transactions.js';
import { triggerLowBalance } from './automation.js';

const SESSION_STORES = ['gamingSessions', 'memberships', 'gamingStations', 'customers', 'activities', 'auditLogs'];

export function elapsedSeconds(session, now = Date.now()) {
  if (!session) return 0;
  let s = Math.max(0, Math.floor(session.accumulatedSeconds || 0));
  if (session.status === 'active' && session.lastResumedAt) {
    s += Math.max(0, Math.floor((new Date(now).getTime() - new Date(session.lastResumedAt).getTime()) / 1000));
  }
  return s;
}

/** Live remaining = available balance minus what this open session has used so far. */
export function remainingSeconds(session, membership, now = Date.now()) {
  return Math.max(0, gamingBalance(membership).available - elapsedSeconds(session, now));
}

export async function startSession({ membershipId, stationId }, actor) {
  if (!membershipId) throw new BusinessError('Scan or choose a membership first.', 'validation');
  if (!stationId) throw new BusinessError('Choose a station.', 'validation');
  return db.transaction(SESSION_STORES, 'readwrite', async (tx) => {
    const m = await tx.get('memberships', membershipId);
    if (!m) throw new BusinessError('Membership not found.', 'not_found');
    const status = effectiveMembershipStatus(m);
    if (status !== 'active') throw new BusinessError(`This pass is ${status}. Sessions need an active pass.`, status);
    const bal = gamingBalance(m);
    if (bal.available <= 0) throw new BusinessError('No studio time left on this pass. Top up first.', 'insufficient_balance');
    const station = await tx.get('gamingStations', stationId);
    if (!station || !station.active) throw new BusinessError('That station is not available.', 'validation');
    const memberOpen = (await tx.getAllByIndex('gamingSessions', 'membershipId', membershipId)).filter((s) => s.status !== 'ended');
    if (memberOpen.length) throw new BusinessError('This member already has a session running or paused. End it before starting another.', 'overlap_member');
    const stationOpen = (await tx.getAllByIndex('gamingSessions', 'stationId', stationId)).filter((s) => s.status !== 'ended');
    if (stationOpen.length) throw new BusinessError(`${station.name} is already in use.`, 'overlap_station');
    const t = nowISO();
    const session = {
      id: uid('gs'), membershipId, customerId: m.customerId, stationId, status: 'active', startedAt: t, lastResumedAt: t, pausedAt: null,
      accumulatedSeconds: 0, endedAt: null, chargedSeconds: 0, endReason: null, flagged: false, staffId: actor?.id || null,
      pauses: [], balanceAtStart: bal.available, createdAt: t, updatedAt: t
    };
    await tx.add('gamingSessions', session);
    await logActivity(tx, { type: 'gaming_started', customerId: m.customerId, entityId: session.id, actorId: actor?.id, summary: `Started session on ${station.name} · ${hoursLabel(bal.available)} available` });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'start', store: 'gamingSessions', recordId: session.id });
    return session;
  }, { source: 'gaming' });
}

export async function pauseSession(sessionId, actor, reason = '') {
  return db.transaction(SESSION_STORES, 'readwrite', async (tx) => {
    const s = await tx.get('gamingSessions', sessionId);
    if (!s) throw new BusinessError('Session not found.', 'not_found');
    if (s.status !== 'active') throw new BusinessError('Only running sessions can be paused.');
    const t = nowISO();
    s.accumulatedSeconds = elapsedSeconds(s, Date.parse(t));
    s.status = 'paused';
    s.lastResumedAt = null;
    s.pausedAt = t;
    s.pauses = [...(s.pauses || []), { at: t, reason: cleanText(reason, 120) }];
    s.updatedAt = t;
    await tx.put('gamingSessions', s);
    await logActivity(tx, { type: 'gaming_paused', customerId: s.customerId, entityId: s.id, actorId: actor?.id, summary: `Session paused at ${formatDuration(s.accumulatedSeconds)}` });
    return s;
  }, { source: 'gaming' });
}

export async function resumeSession(sessionId, actor) {
  return db.transaction(SESSION_STORES, 'readwrite', async (tx) => {
    const s = await tx.get('gamingSessions', sessionId);
    if (!s) throw new BusinessError('Session not found.', 'not_found');
    if (s.status !== 'paused') throw new BusinessError('Only paused sessions can be resumed.');
    const m = await tx.get('memberships', s.membershipId);
    if (!m || effectiveMembershipStatus(m) !== 'active') throw new BusinessError('The pass is no longer active — end this session instead.');
    if (gamingBalance(m).available - s.accumulatedSeconds <= 0) throw new BusinessError('No time left to resume. End the session or top up.', 'insufficient_balance');
    const t = nowISO();
    s.status = 'active';
    s.lastResumedAt = t;
    const last = s.pauses?.[s.pauses.length - 1];
    if (last && !last.resumedAt) last.resumedAt = t;
    s.pausedAt = null;
    s.updatedAt = t;
    await tx.put('gamingSessions', s);
    await logActivity(tx, { type: 'gaming_resumed', customerId: s.customerId, entityId: s.id, actorId: actor?.id, summary: 'Session resumed' });
    return s;
  }, { source: 'gaming' });
}

/**
 * Ends a session and deducts actual time atomically. Idempotent: ending an
 * already-ended session returns { alreadyEnded: true } and charges nothing.
 */
export async function endSession(sessionId, actor, { reason = 'staff', now = null } = {}) {
  const result = await db.transaction(SESSION_STORES, 'readwrite', async (tx) => {
    const s = await tx.get('gamingSessions', sessionId);
    if (!s) throw new BusinessError('Session not found.', 'not_found');
    if (s.status === 'ended') return { session: s, membership: await tx.get('memberships', s.membershipId), alreadyEnded: true };
    const m = await tx.get('memberships', s.membershipId);
    if (!m) throw new BusinessError('Membership for this session no longer exists.', 'not_found');
    const endTime = now ? new Date(now) : new Date();
    const elapsed = elapsedSeconds(s, endTime.getTime());
    const { available } = gamingBalance(m);
    const charge = Math.min(elapsed, available);
    const t = endTime.toISOString();
    m.gamingSecondsUsed = (m.gamingSecondsUsed || 0) + charge;
    m.updatedAt = t;
    s.status = 'ended';
    s.accumulatedSeconds = elapsed;
    s.lastResumedAt = null;
    s.pausedAt = null;
    s.endedAt = t;
    s.chargedSeconds = charge;
    s.endReason = reason;
    s.flagged = elapsed > available || reason === 'balance_exhausted';
    s.overrunSeconds = Math.max(0, elapsed - available);
    s.updatedAt = t;
    await tx.put('memberships', m);
    await tx.put('gamingSessions', s);
    const station = await tx.get('gamingStations', s.stationId);
    await logActivity(tx, {
      type: 'gaming_ended', customerId: s.customerId, entityId: s.id, actorId: actor?.id,
      summary: `Ended on ${station?.name || 'station'} · ${formatDuration(charge)} deducted${s.flagged ? ' · flagged: balance exhausted' : ''}`
    });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'end', store: 'gamingSessions', recordId: s.id, summary: `${charge}s charged` });
    return { session: s, membership: m, alreadyEnded: false };
  }, { source: 'gaming' });
  if (!result.alreadyEnded) {
    const settings = await db.get('settings', 'automation');
    await triggerLowBalance({ membership: result.membership, customerId: result.session.customerId, sessionId: result.session.id, lowBalanceSeconds: settings?.lowBalanceSeconds || 3600 });
  }
  return result;
}

/** Auto-stops active sessions that have used up the whole balance (run on every tick and on open). */
export async function enforceExhaustedSessions(actor = null, now = Date.now()) {
  const data = await db.snapshot(['gamingSessions', 'memberships']);
  const mem = new Map(data.memberships.map((m) => [m.id, m]));
  const exhausted = data.gamingSessions.filter((s) => s.status === 'active' && remainingSeconds(s, mem.get(s.membershipId), now) <= 0);
  const ended = [];
  for (const s of exhausted) {
    const r = await endSession(s.id, actor, { reason: 'balance_exhausted' });
    if (!r.alreadyEnded) ended.push(r.session);
  }
  return ended;
}

/** Sends a package purchase/top-up to billing. Hours are credited when billing marks it paid. */
export async function requestTopUp({ membershipId, packageId, customHours = null }, actor) {
  const [m, pkg] = await Promise.all([db.get('memberships', membershipId), db.get('gamingPackages', packageId)]);
  if (!m) throw new BusinessError('Membership not found.', 'not_found');
  const status = effectiveMembershipStatus(m);
  if (status !== 'active') throw new BusinessError(`Can’t top up a ${status} pass.`, status);
  if (!pkg || !pkg.active) throw new BusinessError('Choose a package.', 'validation');
  let seconds; let unitPaise; let name;
  if (pkg.custom) {
    const h = Number(customHours);
    if (!Number.isFinite(h) || h <= 0 || h > 100 || Math.round(h * 2) !== h * 2) throw new BusinessError('Custom hours must be between 0.5 and 100, in half-hour steps.', 'validation');
    seconds = Math.round(h * 3600);
    unitPaise = Math.round(h * (pkg.pricePerHourPaise || pkg.pricePaise));
    name = `Custom gaming time · ${h} h`;
  } else {
    seconds = pkg.seconds;
    unitPaise = pkg.pricePaise;
    name = `${pkg.name} · ${pkg.hours} h`;
  }
  return db.transaction([...new Set([...HANDOFF_STORES, 'memberships'])], 'readwrite', async (tx) => {
    const key = `topup:${membershipId}:${uid()}`;
    const { order } = await createBillingHandoffInTx(tx, {
      kind: 'gaming_topup', customerId: m.customerId, idempotencyKey: key, createdBy: actor?.id,
      lines: [{ itemType: 'gamingPackage', refId: pkg.id, name, qty: 1, unitPaise }],
      meta: { membershipId, seconds, packageId: pkg.id }
    });
    return order;
  }, { source: 'gaming' });
}

export async function savePackage(data, actor) {
  const name = cleanText(data.name, 60);
  if (name.length < 2) throw new BusinessError('Name the package.', 'validation');
  const price = rupeesToPaise(data.price);
  if (Number.isNaN(price) || price <= 0) throw new BusinessError('Enter a price above zero.', 'validation');
  return db.transaction(['gamingPackages', 'activities'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('gamingPackages', data.id) : null;
    const t = nowISO();
    let rec;
    if (existing?.custom) {
      rec = { ...existing, name, pricePaise: price, pricePerHourPaise: price, active: Boolean(data.active), updatedAt: t };
    } else {
      const hours = Number(data.hours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 200) throw new BusinessError('Hours must be between 0.5 and 200.', 'validation');
      rec = { ...(existing || {}), id: existing?.id || uid('pkg'), name, hours, seconds: Math.round(hours * 3600), pricePaise: price, custom: false, active: Boolean(data.active ?? true), provisional: true, createdAt: existing?.createdAt || t, updatedAt: t };
    }
    await tx.put('gamingPackages', rec);
    await logActivity(tx, { type: 'gaming_package', entityId: rec.id, actorId: actor?.id, summary: `Package “${rec.name}” saved` });
    return rec;
  }, { source: 'gaming' });
}

export async function saveStation(data, actor) {
  const name = cleanText(data.name, 40);
  if (name.length < 2) throw new BusinessError('Name the station.', 'validation');
  return db.transaction(['gamingStations', 'gamingSessions', 'activities'], 'readwrite', async (tx) => {
    const existing = data.id ? await tx.get('gamingStations', data.id) : null;
    if (existing && existing.active && !data.active) {
      const open = (await tx.getAllByIndex('gamingSessions', 'stationId', existing.id)).filter((s) => s.status !== 'ended');
      if (open.length) throw new BusinessError('End the session on this station before taking it offline.');
    }
    const all = await tx.getAll('gamingStations');
    const t = nowISO();
    const rec = { ...(existing || {}), id: existing?.id || uid('stn'), name, kind: cleanText(data.kind, 20) || 'PC', spec: cleanText(data.spec, 80), active: Boolean(data.active ?? true), order: existing?.order ?? all.length, createdAt: existing?.createdAt || t, updatedAt: t };
    await tx.put('gamingStations', rec);
    await logActivity(tx, { type: 'gaming_station', entityId: rec.id, actorId: actor?.id, summary: `Station “${rec.name}” ${rec.active ? 'online' : 'offline'}` });
    return rec;
  }, { source: 'gaming' });
}
