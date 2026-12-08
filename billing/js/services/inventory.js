/**
 * Inventory: items in grams, millilitres or pieces (whole numbers), and a complete,
 * append-only movement ledger. Quantity only ever changes through a movement, and no
 * movement may take stock below zero.
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, cleanText, rupeesToPaise } from '../../../shared/utils.js';
import { ENUMS } from '../../../shared/config.js';
import { BusinessError, audit } from '../../../shared/transactions.js';
import { recordMovementInTx, enqueueSync } from '../../../shared/orders.js';

export const isLow = (it) => !it.archived && (it.quantity || 0) <= (it.reorderLevel || 0);
const STORES = ['inventoryItems', 'stockMovements', 'syncQueue', 'auditLogs'];

export async function saveItem(data, actor) {
  const errors = {};
  const name = cleanText(data.name, 80);
  const sku = cleanText(data.sku, 24).toUpperCase();
  if (name.length < 2) errors.name = 'Enter a name.';
  if (!/^[A-Z0-9-]{2,24}$/.test(sku)) errors.sku = 'SKU: 2–24 letters, numbers or dashes.';
  if (!ENUMS.inventoryCategories.includes(data.category)) errors.category = 'Choose a category.';
  if (!ENUMS.inventoryUnits.includes(data.unit) && !data.id) errors.unit = 'Choose grams, millilitres or pieces.';
  const reorderLevel = Math.round(Number(data.reorderLevel));
  if (!Number.isFinite(reorderLevel) || reorderLevel < 0) errors.reorderLevel = 'Reorder level must be zero or more.';
  const unitCostPaise = data.unitCost === '' || data.unitCost == null ? 0 : rupeesToPaise(data.unitCost);
  if (!Number.isFinite(unitCostPaise)) errors.unitCost = 'Enter a valid cost.';
  const opening = data.id ? 0 : Math.round(Number(data.openingQty || 0));
  if (!data.id && (!Number.isFinite(opening) || opening < 0)) errors.openingQty = 'Opening stock must be zero or more.';
  if (Object.keys(errors).length) throw Object.assign(new BusinessError('Please fix the highlighted fields.', 'validation'), { fields: errors });
  return db.transaction(STORES, 'readwrite', async (tx) => {
    const all = await tx.getAll('inventoryItems');
    if (all.some((i) => i.id !== data.id && (i.sku || '').toUpperCase() === sku)) throw Object.assign(new BusinessError('That SKU is already used.', 'validation'), { fields: { sku: 'That SKU is already used.' } });
    const t = nowISO();
    const existing = data.id ? all.find((i) => i.id === data.id) : null;
    const rec = {
      ...(existing || { id: uid('inv'), quantity: 0, archived: false, createdAt: t }),
      name, sku, category: data.category, unit: existing ? existing.unit : data.unit, reorderLevel, unitCostPaise, supplier: cleanText(data.supplier, 80), updatedAt: t
    };
    await tx.put('inventoryItems', rec);
    if (!existing && opening > 0) await recordMovementInTx(tx, { itemId: rec.id, delta: opening, type: 'opening', reason: 'Opening stock', actor });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: existing ? 'update' : 'create', store: 'inventoryItems', recordId: rec.id, summary: `${rec.name} (${rec.sku})` });
    await enqueueSync(tx, { entityType: 'inventoryItem', entityId: rec.id, operation: existing ? 'update' : 'create', payload: rec });
    return tx.get('inventoryItems', rec.id);
  }, { source: 'inventory' });
}

/**
 * kind: inward (+qty, supplier & cost), outward (−qty), wastage (−qty, reason required),
 * adjustment (set the counted quantity; the difference is recorded).
 */
export async function recordStock({ itemId, kind, qty, countedQty, reason = '', unitCost = '', supplier = '' }, actor) {
  if (!['inward', 'outward', 'wastage', 'adjustment'].includes(kind)) throw new BusinessError('Choose a movement type.', 'validation');
  const errors = {};
  let n = 0;
  if (kind === 'adjustment') {
    n = Math.round(Number(countedQty));
    if (countedQty === '' || !Number.isFinite(n) || n < 0) errors.countedQty = 'Enter the counted quantity (zero or more).';
  } else {
    n = Math.round(Number(qty));
    if (!Number.isFinite(n) || n <= 0) errors.qty = 'Enter a whole number above zero.';
  }
  if ((kind === 'wastage' || kind === 'adjustment' || kind === 'outward') && cleanText(reason, 200).length < 3) errors.reason = 'Say why (at least 3 characters).';
  const cost = unitCost === '' || unitCost == null ? null : rupeesToPaise(unitCost);
  if (kind === 'inward' && cost != null && !Number.isFinite(cost)) errors.unitCost = 'Enter a valid cost.';
  if (Object.keys(errors).length) throw Object.assign(new BusinessError('Please fix the highlighted fields.', 'validation'), { fields: errors });
  return db.transaction(STORES, 'readwrite', async (tx) => {
    const item = await tx.get('inventoryItems', itemId);
    if (!item) throw new BusinessError('Item not found.', 'not_found');
    if (item.archived) throw new BusinessError('Restore this item before recording stock.', 'archived');
    const delta = kind === 'inward' ? n : kind === 'adjustment' ? n - (item.quantity || 0) : -n;
    if (delta === 0) throw new BusinessError('The counted quantity matches the system — nothing to adjust.', 'no_change');
    const why = cleanText(reason, 200) || (kind === 'inward' ? `Delivery${supplier ? ` from ${cleanText(supplier, 80)}` : ''}` : '');
    const { movement, item: after } = await recordMovementInTx(tx, { itemId, delta, type: kind, reason: why, actor, unitCostPaise: kind === 'inward' ? cost : null, supplier: kind === 'inward' ? supplier : null });
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: `stock_${kind}`, store: 'stockMovements', recordId: movement.id, summary: `${item.name} ${delta > 0 ? '+' : ''}${delta} ${item.unit}` });
    await enqueueSync(tx, { entityType: 'stockMovement', entityId: movement.id, operation: 'create', payload: movement });
    return { movement, item: after };
  }, { source: 'inventory' });
}

export async function setItemArchived(itemId, archived, actor) {
  return db.transaction(STORES, 'readwrite', async (tx) => {
    const item = await tx.get('inventoryItems', itemId);
    if (!item) throw new BusinessError('Item not found.', 'not_found');
    item.archived = Boolean(archived);
    item.updatedAt = nowISO();
    await tx.put('inventoryItems', item);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: archived ? 'archive' : 'restore', store: 'inventoryItems', recordId: itemId, summary: item.name });
    return item;
  }, { source: 'inventory' });
}
