/**
 * Seed addenda — additive upgrades for databases that were seeded by an earlier build.
 *
 * Rules (so "seed once, never overwrite" still holds):
 *  - A record is ADDED only if no record with that id exists.
 *  - A legacy seed record is REPLACED only if it was never edited (updatedAt === createdAt)
 *    and still has the legacy shape described below. Anything a person changed is kept.
 *  - Each addendum runs once; its id is recorded in settings/seedInfo.addenda.
 * A fresh seed (or "Reset demo data") already contains every addendum's data.
 */

const untouched = (r) => r && r.createdAt && r.updatedAt === r.createdAt;

export const ADDENDA = [
  {
    id: 'billing-v1',
    description: 'Billing & kitchen: cashier/kitchen/inventory demo users, full café menu with recipes, inventory in g/ml/pcs, table codes, billing settings, live table orders and kitchen tickets.',
    addStores: ['users', 'menuItems', 'inventoryItems', 'stockMovements', 'tables', 'orders', 'kitchenTickets', 'settings'],
    /** Only these seed records are considered for adding (others in those stores are left alone). */
    filter: {
      users: (r) => ['cashier', 'kitchen', 'inventory'].includes(r.role),
      settings: (r) => r.id === 'billing' || r.id === 'counters',
      orders: (r) => r.id.startsWith('ord_live_'),
      stockMovements: () => true,
      kitchenTickets: () => true,
      menuItems: () => true,
      inventoryItems: () => true,
      tables: () => true
    },
    /** Legacy shapes from the first seed that may be replaced when untouched. */
    replaceIfLegacy: {
      menuItems: (old) => untouched(old) && !Array.isArray(old.recipe),
      inventoryItems: (old) => untouched(old) && ['kg', 'L', 'bottle'].includes(old.unit),
      tables: (old) => untouched(old) && !old.code
    },
    /** Legacy records to delete: the old opening-stock entries of inventory items replaced above (their new opening entry is added). */
    deleteIfLegacy: {
      stockMovements: (old, replaced) => untouched(old) && !old.type && replaced.inventoryItems.has(old.itemId)
    },
    /** Live demo orders only make sense if their table is still free. */
    skipIf: {
      orders: (rec, existing) => rec.tableId && existing.orders.some((o) => o.tableId === rec.tableId && !['paid', 'cancelled'].includes(o.status)),
      settings: (rec, existing) => rec.id === 'counters' && existing.settings.some((s) => s.id === 'counters')
    }
  }
];

/**
 * Applies `addendum` using records from a freshly built seed. `existing` holds the
 * current contents of every store in addendum.addStores. Returns { puts, deletes }.
 */
export function planAddendum(addendum, seed, existing) {
  const puts = [];
  const deletes = [];
  const addedOrderIds = new Set();
  const replaced = Object.fromEntries(addendum.addStores.map((st) => [st, new Set()]));
  const added = Object.fromEntries(addendum.addStores.map((st) => [st, new Set()]));
  for (const store of addendum.addStores) {
    const have = new Map(existing[store].map((r) => [r.id, r]));
    const filter = addendum.filter[store] || (() => false);
    const legacy = addendum.replaceIfLegacy[store];
    const skip = addendum.skipIf?.[store];
    for (const rec of seed[store] || []) {
      if (!filter(rec)) continue;
      if (store === 'stockMovements' && !have.has(rec.id) && !replaced.inventoryItems.has(rec.itemId) && !added.inventoryItems.has(rec.itemId)) {
        continue; // opening entries only accompany inventory items this addendum added or replaced
      }
      if (store === 'kitchenTickets' && !addedOrderIds.has(rec.orderId) && !have.has(rec.id)) {
        // Tickets come with their live order; skip if that order was not added.
        continue;
      }
      const old = have.get(rec.id);
      if (!old) {
        if (skip && skip(rec, existing)) continue;
        puts.push([store, rec]);
        added[store].add(rec.id);
        if (store === 'orders') addedOrderIds.add(rec.id);
      } else if (legacy && legacy(old)) {
        puts.push([store, rec]);
        replaced[store].add(rec.id);
      }
    }
  }
  for (const [store, test] of Object.entries(addendum.deleteIfLegacy || {})) {
    for (const old of existing[store] || []) if (test(old, replaced)) deletes.push([store, old.id]);
  }
  return { puts, deletes };
}
