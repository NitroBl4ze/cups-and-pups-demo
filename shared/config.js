/**
 * Cups & Pups — shared configuration.
 * Owned by the shared layer. Change values here, never inline in modules.
 * Branding is provisional and configurable: the `brand` settings record in
 * IndexedDB overrides these defaults at runtime (see shared/branding.js usage in modules).
 */

export const BRAND = Object.freeze({
  name: 'Cups & Pups',
  tagline: 'Café · Grooming · Gaming · Events',
  poweredBy: 'Powered by Z3Connect',
  city: 'Bengaluru',
  currency: 'INR',
  locale: 'en-IN',
  timezoneNote: 'All times shown in the browser’s local time zone.'
});

/** Database identity. Do NOT change DB_VERSION without agreement from all three developers. */
export const DB_NAME = (typeof globalThis !== 'undefined' && globalThis.CP_DB_NAME_OVERRIDE) || 'cups_pups_demo';
export const DB_VERSION = 1;
export const CHANNEL_NAME = 'cups_pups_updates';
export const EXPORT_FORMAT = 'cups-pups-export';
export const EXPORT_FORMAT_VERSION = 1;

/** Demo roles. Client-side only — NOT secure authentication. */
export const ROLES = Object.freeze({
  owner: { key: 'owner', label: 'Owner / Super Admin' },
  manager: { key: 'manager', label: 'Manager' },
  crm: { key: 'crm', label: 'CRM & Marketing' },
  grooming: { key: 'grooming', label: 'Grooming Staff' },
  gaming: { key: 'gaming', label: 'Gaming Staff' },
  cashier: { key: 'cashier', label: 'Cashier' },
  kitchen: { key: 'kitchen', label: 'Kitchen Staff' },
  inventory: { key: 'inventory', label: 'Inventory Staff' }
});

/**
 * Route permissions for the CRM, by role. `read` means view-only access.
 * Owner sees every department.
 */
export const CRM_PERMISSIONS = Object.freeze({
  owner: { dashboard: 'write', customers: 'write', leads: 'write', instagram: 'write', whatsapp: 'write', memberships: 'write', scan: 'write', gaming: 'write', grooming: 'write', events: 'read', handoffs: 'write', data: 'write' },
  manager: { dashboard: 'write', customers: 'write', leads: 'write', instagram: 'write', whatsapp: 'write', memberships: 'write', scan: 'write', gaming: 'write', grooming: 'write', events: 'read', handoffs: 'write', data: 'read' },
  crm: { dashboard: 'write', customers: 'write', leads: 'write', instagram: 'write', whatsapp: 'write', memberships: 'write', scan: 'write', events: 'read' },
  grooming: { dashboard: 'write', customers: 'read', grooming: 'write', scan: 'write', handoffs: 'read' },
  gaming: { dashboard: 'write', customers: 'read', memberships: 'read', scan: 'write', gaming: 'write', handoffs: 'read' }
});

/**
 * Route permissions for Billing (/billing/), by role. Kitchen display access is
 * KITCHEN_ROLES. Roles not listed here cannot sign in to Billing.
 */
export const BILLING_PERMISSIONS = Object.freeze({
  owner: { dashboard: 'write', pos: 'write', tables: 'write', orders: 'write', receipts: 'write', menu: 'write', inventory: 'write', reports: 'write', customers: 'write', settings: 'write', sync: 'write' },
  manager: { dashboard: 'write', pos: 'write', tables: 'write', orders: 'write', receipts: 'write', menu: 'write', inventory: 'write', reports: 'write', customers: 'write', settings: 'read', sync: 'write' },
  cashier: { dashboard: 'write', pos: 'write', tables: 'write', orders: 'write', receipts: 'read', menu: 'read', inventory: 'read', customers: 'write', sync: 'read' },
  inventory: { dashboard: 'write', menu: 'read', inventory: 'write', reports: 'read', sync: 'read' },
  kitchen: { dashboard: 'write', orders: 'read' }
});
export const KITCHEN_ROLES = Object.freeze(['owner', 'manager', 'kitchen', 'cashier']);
/** Only these roles may refund/void a paid invoice. */
export const REFUND_ROLES = Object.freeze(['owner', 'manager']);

/** Status enums — agreed across modules. */
export const ENUMS = Object.freeze({
  interests: ['cafe', 'grooming', 'gaming', 'events', 'membership'],
  customerSources: ['instagram', 'whatsapp', 'website', 'walk_in', 'referral', 'manual'],
  leadSources: ['instagram', 'whatsapp', 'website', 'walk_in', 'referral', 'manual'],
  contactPreferences: ['whatsapp', 'phone', 'email', 'none'],
  leadStatuses: ['new', 'contacted', 'follow_up', 'booked', 'converted', 'lost'],
  leadPriorities: ['low', 'medium', 'high'],
  membershipStatuses: ['active', 'expired', 'suspended'],
  gamingSessionStatuses: ['active', 'paused', 'ended'],
  appointmentStatuses: ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled'],
  messageStatuses: ['scheduled', 'sent', 'failed', 'skipped', 'cancelled'],
  orderStatuses: ['open', 'sent_to_kitchen', 'served', 'billed', 'paid', 'cancelled'],
  orderChannels: ['dine_in', 'takeaway', 'qr', 'crm'],
  invoiceStatuses: ['issued', 'paid', 'refunded', 'void'],
  paymentMethods: ['cash', 'upi', 'card', 'other'],
  paymentStatuses: ['captured', 'refunded'],
  menuCategories: ['coffee', 'tea', 'cold', 'snacks', 'sandwiches', 'desserts', 'meals', 'specials'],
  lineTypes: ['menuItem', 'groomingService', 'gamingPackage', 'membership'],
  tableStatuses: ['available', 'occupied', 'order_pending', 'preparing', 'ready', 'bill_pending'],
  kitchenStatuses: ['new', 'accepted', 'preparing', 'ready', 'served', 'cancelled'],
  inventoryCategories: ['ingredients', 'beverages', 'packaged', 'cleaning', 'consumables'],
  inventoryUnits: ['g', 'ml', 'pcs'],
  stockReasons: ['opening', 'inward', 'outward', 'adjustment', 'wastage', 'sale', 'reversal'],
  syncStatuses: ['pending', 'simulated', 'failed', 'processed', 'cancelled'],
  registrationPayment: ['pending', 'paid', 'refunded'],
  registrationAttendance: ['registered', 'checked_in', 'no_show', 'cancelled'],
  species: ['dog', 'cat', 'rabbit', 'other']
});

export const LABELS = Object.freeze({
  cafe: 'Café', grooming: 'Grooming', gaming: 'Gaming', events: 'Events', membership: 'Membership',
  instagram: 'Instagram Ads', whatsapp: 'WhatsApp', website: 'Website', walk_in: 'Walk-in', referral: 'Referral', manual: 'Manual',
  phone: 'Phone call', email: 'Email', none: 'Do not contact',
  new: 'New', contacted: 'Contacted', follow_up: 'Follow-up', booked: 'Booked', converted: 'Converted', lost: 'Lost',
  low: 'Low', medium: 'Medium', high: 'High',
  active: 'Active', expired: 'Expired', suspended: 'Suspended', paused: 'Paused', ended: 'Ended',
  pending: 'Pending', confirmed: 'Confirmed', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled',
  scheduled: 'Scheduled', sent: 'Sent (simulated)', failed: 'Failed', skipped: 'Skipped',
  open: 'Awaiting billing', paid: 'Paid', billed: 'Billed', issued: 'Issued', void: 'Void',
  registered: 'Registered', checked_in: 'Checked in', no_show: 'No-show', refunded: 'Refunded',
  dog: 'Dog', cat: 'Cat', rabbit: 'Rabbit', other: 'Other',
  cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other',
  captured: 'Captured', refunded: 'Refunded',
  dine_in: 'Dine-in', takeaway: 'Takeaway', qr: 'Table QR', crm: 'From CRM',
  sent_to_kitchen: 'In kitchen', served: 'Served',
  coffee: 'Coffee', tea: 'Tea', cold: 'Cold beverages', snacks: 'Snacks', sandwiches: 'Sandwiches', desserts: 'Desserts', meals: 'Meals', specials: 'Specials',
  menuItem: 'Café', groomingService: 'Grooming', gamingPackage: 'Gaming', gaming_topup: 'Gaming top-up',
  available: 'Available', occupied: 'Occupied', order_pending: 'Order pending', preparing: 'Preparing', ready: 'Ready', bill_pending: 'Bill pending',
  accepted: 'Accepted',
  ingredients: 'Ingredients', beverages: 'Beverages', packaged: 'Packaged', cleaning: 'Cleaning', consumables: 'Consumables',
  g: 'g', ml: 'ml', pcs: 'pcs',
  opening: 'Opening stock', inward: 'Inward', outward: 'Outward', adjustment: 'Adjustment', wastage: 'Wastage', sale: 'Sale', reversal: 'Reversal',
  simulated: 'Simulated sync', processed: 'Processed',
  cashier: 'Cashier', kitchen: 'Kitchen', inventory: 'Inventory'
});

export const label = (key) => (key == null ? '' : (LABELS[key] || String(key).replace(/_/g, ' ')));

/** Provisional business rules — all demo values, configurable in settings. */
export const RULES = Object.freeze({
  membershipValidityMonths: 12,
  membershipExpiryWarningDays: 30,
  lowGamingBalanceSeconds: 3600,
  defaultStampGoal: 10,
  gstRate: 0.05,
  groomingDayStartHour: 9,
  groomingDayEndHour: 20,
  automationTickMs: 15000,
  /** Billing defaults (the `billing` settings record overrides tax, round-off etc.). */
  defaultTaxBps: 500,
  kitchenWarnMinutes: 10,
  kitchenLateMinutes: 20
});
