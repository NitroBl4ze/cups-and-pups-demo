/**
 * Demo sign-in for Billing and the Kitchen display. CLIENT-SIDE DEMONSTRATION ONLY —
 * not secure authentication. Each module keeps its own session record in the
 * `settings` store (e.g. `session:billing`), so signing in as a cashier never
 * changes who is signed in to the CRM in another tab.
 */
import * as db from './db.js';
import { normalizeEmail, nowISO } from './utils.js';
import { BusinessError, audit } from './transactions.js';
import { ROLES } from './config.js';

export function createAuth({ module, sessionId, permissions = null, allowedRoles = null, roleOrder = Object.keys(ROLES) }) {
  const allowed = (role) => (allowedRoles ? allowedRoles.includes(role) : Boolean(permissions?.[role]));
  const api = {
    module,
    async listDemoUsers() {
      const users = await db.getAll('users');
      return users.filter((u) => u.active && allowed(u.role)).sort((a, b) => roleOrder.indexOf(a.role) - roleOrder.indexOf(b.role));
    },
    async login(email, password) {
      const e = normalizeEmail(email);
      if (!e || !password) throw new BusinessError('Enter an email and password.', 'validation');
      const user = await db.getOneByIndex('users', 'email', e);
      if (!user || !user.active || user.demoPassword !== password) throw new BusinessError('That email and password don’t match a demo account.', 'auth');
      if (!allowed(user.role)) throw new BusinessError(`${ROLES[user.role]?.label || 'This role'} has no access to ${module}.`, 'forbidden');
      await db.transaction(['settings', 'auditLogs'], 'readwrite', async (tx) => {
        await tx.put('settings', { id: sessionId, userId: user.id, module, startedAt: nowISO(), createdAt: nowISO(), updatedAt: nowISO() });
        await audit(tx, { actorId: user.id, actorRole: user.role, action: 'login', store: 'users', recordId: user.id, summary: `Demo login (${module})` });
      }, { source: 'auth' });
      return user;
    },
    async logout() { await db.remove('settings', sessionId); },
    async currentUser() {
      const s = await db.get('settings', sessionId);
      if (!s) return null;
      const user = await db.get('users', s.userId);
      return user && user.active && allowed(user.role) ? user : null;
    },
    permission(user, route) { return user && permissions ? (permissions[user.role] || {})[route] || null : null; },
    canView(user, route) { return Boolean(api.permission(user, route)); },
    canWrite(user, route) { return api.permission(user, route) === 'write'; }
  };
  return api;
}
