/**
 * Demo login & role gating. CLIENT-SIDE DEMONSTRATION ONLY — not secure
 * authentication. Passwords are fictional and stored in plain text on purpose
 * so the client can see/try every role. Production needs a real identity provider.
 * The active session is kept in the IndexedDB `settings` store (record `session`).
 */
import * as db from '../../../shared/db.js';
import { CRM_PERMISSIONS } from '../../../shared/config.js';
import { normalizeEmail, nowISO } from '../../../shared/utils.js';
import { BusinessError, audit } from '../../../shared/transactions.js';

export async function listDemoUsers() {
  const users = await db.getAll('users');
  const order = ['owner', 'manager', 'crm', 'grooming', 'gaming'];
  // Billing-only roles (cashier, kitchen, inventory) have no CRM access and are not offered here.
  return users.filter((u) => u.active && CRM_PERMISSIONS[u.role]).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
}

export async function login(email, password) {
  const e = normalizeEmail(email);
  if (!e || !password) throw new BusinessError('Enter an email and password.', 'validation');
  const user = await db.getOneByIndex('users', 'email', e);
  if (!user || !user.active || user.demoPassword !== password) {
    throw new BusinessError('That email and password don’t match a demo account.', 'auth');
  }
  if (!CRM_PERMISSIONS[user.role]) throw new BusinessError('This account has no CRM access — it signs in to Billing or the kitchen display instead.', 'forbidden');
  await db.transaction(['settings', 'auditLogs'], 'readwrite', async (tx) => {
    await tx.put('settings', { id: 'session', userId: user.id, startedAt: nowISO(), createdAt: nowISO(), updatedAt: nowISO() });
    await audit(tx, { actorId: user.id, actorRole: user.role, action: 'login', store: 'users', recordId: user.id, summary: 'Demo login' });
  }, { source: 'auth' });
  return user;
}

export async function logout() {
  await db.remove('settings', 'session');
}

export async function currentUser() {
  const session = await db.get('settings', 'session');
  if (!session) return null;
  const user = await db.get('users', session.userId);
  return user && user.active && CRM_PERMISSIONS[user.role] ? user : null;
}

export function permission(user, route) {
  if (!user) return null;
  return (CRM_PERMISSIONS[user.role] || {})[route] || null;
}

export const canView = (user, route) => Boolean(permission(user, route));
export const canWrite = (user, route) => permission(user, route) === 'write';

export function requireWrite(user, route) {
  if (!canWrite(user, route)) throw new BusinessError('Your role can view this area but not change it (demo permissions).', 'forbidden');
}
