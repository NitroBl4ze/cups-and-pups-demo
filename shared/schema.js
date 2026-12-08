/**
 * Cups & Pups — shared IndexedDB schema (database `cups_pups_demo`, version 1).
 *
 * All 29 object stores use `id` (string) as keyPath. Indexes are listed per store.
 * `owner` documents which module owns writes; other modules read, or write only
 * through the shared transaction functions in shared/transactions.js.
 *
 * Note: the requirements text says "29 stores" but lists 28 names. The 29th store,
 * `gamingStations`, was added by the shared-layer owner because station allocation
 * (FR-5) needs a persistent station list. See INTEGRATION-CONTRACT.md.
 */

export const SCHEMA = Object.freeze([
  { name: 'settings', owner: 'shared', indexes: [] },
  { name: 'users', owner: 'shared', indexes: [['email', 'email', { unique: true }], ['role', 'role']] },
  { name: 'customers', owner: 'crm', indexes: [['phoneNormalized', 'phoneNormalized'], ['emailNormalized', 'emailNormalized'], ['createdAt', 'createdAt']] },
  { name: 'leads', owner: 'crm', indexes: [['status', 'status'], ['phoneNormalized', 'phoneNormalized'], ['emailNormalized', 'emailNormalized'], ['assigneeId', 'assigneeId'], ['externalRef', 'externalRef'], ['campaignId', 'campaignId']] },
  { name: 'activities', owner: 'shared', indexes: [['customerId', 'customerId'], ['entityId', 'entityId'], ['createdAt', 'createdAt'], ['type', 'type']] },
  { name: 'memberships', owner: 'crm', indexes: [['code', 'code', { unique: true }], ['customerId', 'customerId']] },
  { name: 'gamingPackages', owner: 'crm', indexes: [] },
  { name: 'gamingStations', owner: 'crm', indexes: [] },
  { name: 'gamingSessions', owner: 'crm', indexes: [['membershipId', 'membershipId'], ['stationId', 'stationId'], ['status', 'status'], ['customerId', 'customerId']] },
  { name: 'pets', owner: 'crm', indexes: [['ownerId', 'ownerId']] },
  { name: 'groomingServices', owner: 'crm', indexes: [] },
  { name: 'appointments', owner: 'crm', indexes: [['customerId', 'customerId'], ['petId', 'petId'], ['groomerId', 'groomerId'], ['startAt', 'startAt'], ['status', 'status']] },
  { name: 'automationRules', owner: 'crm', indexes: [['trigger', 'trigger']] },
  { name: 'messages', owner: 'crm', indexes: [['status', 'status'], ['customerId', 'customerId'], ['dedupeKey', 'dedupeKey', { unique: true }]] },
  { name: 'campaigns', owner: 'crm', indexes: [['platform', 'platform']] },
  { name: 'menuItems', owner: 'billing', indexes: [['category', 'category']] },
  { name: 'inventoryItems', owner: 'billing', indexes: [['sku', 'sku']] },
  { name: 'stockMovements', owner: 'billing', indexes: [['itemId', 'itemId']] },
  { name: 'tables', owner: 'billing', indexes: [] },
  { name: 'orders', owner: 'billing', indexes: [['customerId', 'customerId'], ['status', 'status'], ['idempotencyKey', 'idempotencyKey', { unique: true }], ['createdAt', 'createdAt']] },
  { name: 'kitchenTickets', owner: 'billing', indexes: [['orderId', 'orderId'], ['status', 'status']] },
  { name: 'invoices', owner: 'billing', indexes: [['orderId', 'orderId'], ['customerId', 'customerId'], ['idempotencyKey', 'idempotencyKey', { unique: true }]] },
  { name: 'payments', owner: 'billing', indexes: [['invoiceId', 'invoiceId'], ['customerId', 'customerId'], ['paidAt', 'paidAt']] },
  { name: 'events', owner: 'website', indexes: [['startAt', 'startAt'], ['status', 'status']] },
  { name: 'eventRegistrations', owner: 'website', indexes: [['eventId', 'eventId'], ['customerId', 'customerId']] },
  { name: 'websiteContent', owner: 'website', indexes: [['section', 'section']] },
  { name: 'media', owner: 'website', indexes: [] },
  { name: 'syncQueue', owner: 'shared', indexes: [['status', 'status'], ['target', 'target']] },
  { name: 'auditLogs', owner: 'shared', indexes: [['at', 'at'], ['store', 'store']] }
]);

export const STORE_NAMES = Object.freeze(SCHEMA.map((s) => s.name));

export function hasStore(name) {
  return STORE_NAMES.includes(name);
}
