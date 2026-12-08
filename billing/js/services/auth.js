/** Billing demo sign-in (session `session:billing`). Client-side demonstration only — not secure. */
import { createAuth } from '../../../shared/auth.js';
import { BILLING_PERMISSIONS } from '../../../shared/config.js';

export const auth = createAuth({
  module: 'Billing',
  sessionId: 'session:billing',
  permissions: BILLING_PERMISSIONS,
  roleOrder: ['owner', 'manager', 'cashier', 'kitchen', 'inventory']
});
