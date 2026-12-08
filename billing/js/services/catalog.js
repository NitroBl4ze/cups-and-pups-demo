/**
 * Menu & sellable catalogue. Billing owns `menuItems`; grooming services, gaming packages
 * and membership types are read from CRM-owned records so prices stay in one place.
 * Menu images are stored as Blobs (resized locally with a canvas — nothing is uploaded).
 */
import * as db from '../../../shared/db.js';
import { uid, nowISO, cleanText, rupeesToPaise } from '../../../shared/utils.js';
import { ENUMS } from '../../../shared/config.js';
import { BusinessError, audit } from '../../../shared/transactions.js';
import { getBillingSettings, enqueueSync } from '../../../shared/orders.js';

export async function loadCatalog() {
  const snap = await db.snapshot(['menuItems', 'groomingServices', 'gamingPackages', 'settings', 'inventoryItems']);
  const settings = await getBillingSettings();
  const membershipTypes = snap.settings.find((s) => s.id === 'membershipTypes')?.items || [];
  return {
    menu: snap.menuItems.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name)),
    services: snap.groomingServices.filter((s) => s.active !== false),
    packages: snap.gamingPackages.filter((p) => p.active !== false),
    membershipTypes, settings, inventory: snap.inventoryItems
  };
}

export function modifiersFor(category, settings) {
  return (settings.modifiers || []).filter((m) => (m.categories || []).includes(category));
}

export function validateMenuItem(data, existing, inventory) {
  const errors = {};
  const name = cleanText(data.name, 80);
  if (name.length < 2) errors.name = 'Enter a name (at least 2 characters).';
  if (!ENUMS.menuCategories.includes(data.category)) errors.category = 'Choose a category.';
  const pricePaise = typeof data.pricePaise === 'number' ? data.pricePaise : rupeesToPaise(data.price);
  if (!Number.isFinite(pricePaise) || pricePaise <= 0) errors.price = 'Enter a price above ₹0.';
  else if (pricePaise > 10000000) errors.price = 'That price looks too high (max ₹1,00,000).';
  const recipe = [];
  for (const r of data.recipe || []) {
    if (!r.itemId) continue;
    const qty = Math.round(Number(r.qty));
    if (!inventory.some((i) => i.id === r.itemId)) { errors.recipe = 'A recipe ingredient no longer exists.'; break; }
    if (!Number.isFinite(qty) || qty <= 0) { errors.recipe = 'Recipe quantities must be whole numbers above zero.'; break; }
    if (recipe.some((x) => x.itemId === r.itemId)) { errors.recipe = 'Each ingredient can appear only once.'; break; }
    recipe.push({ itemId: r.itemId, qty });
  }
  return { errors, clean: { name, category: data.category, pricePaise, description: cleanText(data.description, 220), recipe } };
}

export async function saveMenuItem(data, actor) {
  const inventory = await db.getAll('inventoryItems');
  const existing = data.id ? await db.get('menuItems', data.id) : null;
  const { errors, clean } = validateMenuItem(data, existing, inventory);
  if (Object.keys(errors).length) throw Object.assign(new BusinessError('Please fix the highlighted fields.', 'validation'), { fields: errors });
  return db.transaction(['menuItems', 'syncQueue', 'auditLogs'], 'readwrite', async (tx) => {
    const all = await tx.getAll('menuItems');
    const clash = all.find((m) => m.id !== data.id && !m.archived && m.name.toLowerCase() === clean.name.toLowerCase());
    if (clash) throw Object.assign(new BusinessError('Another menu item already has this name.', 'validation'), { fields: { name: 'Another menu item already has this name.' } });
    const t = nowISO();
    const rec = {
      ...(existing || { id: uid('mnu'), archived: false, sortOrder: all.length, createdAt: t }),
      ...clean, available: data.available !== false, kitchen: data.kitchen !== false, vegetarian: data.vegetarian !== false,
      image: data.image === undefined ? (existing?.image || null) : data.image, updatedAt: t
    };
    await tx.put('menuItems', rec);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: existing ? 'update' : 'create', store: 'menuItems', recordId: rec.id, summary: rec.name });
    await enqueueSync(tx, { entityType: 'menuItem', entityId: rec.id, operation: existing ? 'update' : 'create', payload: { ...rec, image: rec.image ? '[image blob]' : null } });
    return rec;
  }, { source: 'billing' });
}

async function patchMenuItem(id, patch, actor, action) {
  return db.transaction(['menuItems', 'syncQueue', 'auditLogs'], 'readwrite', async (tx) => {
    const m = await tx.get('menuItems', id);
    if (!m) throw new BusinessError('Menu item not found.', 'not_found');
    Object.assign(m, patch, { updatedAt: nowISO() });
    await tx.put('menuItems', m);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action, store: 'menuItems', recordId: id, summary: m.name });
    await enqueueSync(tx, { entityType: 'menuItem', entityId: id, operation: 'update', payload: { id, ...patch } });
    return m;
  }, { source: 'billing' });
}

export const setAvailable = (id, available, actor) => patchMenuItem(id, { available: Boolean(available) }, actor, available ? 'available' : 'sold_out');
export const setArchived = (id, archived, actor) => patchMenuItem(id, { archived: Boolean(archived), ...(archived ? { available: false } : {}) }, actor, archived ? 'archive' : 'restore');

/** Resizes an image file to at most 480 px and re-encodes it (JPEG) as a Blob. */
export async function processImage(file) {
  if (!file) return null;
  if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) throw new BusinessError('Choose a PNG, JPEG, WebP or GIF image.', 'validation');
  if (file.size > 8 * 1024 * 1024) throw new BusinessError('Image is larger than 8 MB.', 'validation');
  const bitmap = await createImageBitmap(file).catch(() => { throw new BusinessError('That image could not be read.', 'validation'); });
  const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FAF6ED';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new BusinessError('Could not process the image.'))), 'image/jpeg', 0.82));
}

/** Object URLs for Blob images, cached per Blob and revoked when replaced. */
const urlCache = new WeakMap();
export function imageUrl(blob) {
  if (!(blob instanceof Blob)) return null;
  if (!urlCache.has(blob)) urlCache.set(blob, URL.createObjectURL(blob));
  return urlCache.get(blob);
}

export async function saveBillingSettings(patch, actor) {
  return db.transaction(['settings', 'auditLogs', 'syncQueue'], 'readwrite', async (tx) => {
    const cur = await getBillingSettings(tx);
    const next = { ...cur, ...patch, id: 'billing', updatedAt: nowISO(), createdAt: cur.createdAt || nowISO() };
    await tx.put('settings', next);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'update', store: 'settings', recordId: 'billing', summary: Object.keys(patch).join(', ') });
    await enqueueSync(tx, { entityType: 'settings', entityId: 'billing', operation: 'update', payload: patch });
    return next;
  }, { source: 'billing' });
}

export async function saveTable(data, actor) {
  const name = cleanText(data.name, 40);
  const zone = cleanText(data.zone, 40) || 'Café floor';
  const seats = Math.round(Number(data.seats));
  const errors = {};
  if (name.length < 1) errors.name = 'Give the table a name.';
  if (!Number.isFinite(seats) || seats < 1 || seats > 20) errors.seats = 'Seats must be between 1 and 20.';
  if (Object.keys(errors).length) throw Object.assign(new BusinessError('Please fix the highlighted fields.', 'validation'), { fields: errors });
  return db.transaction(['tables', 'orders', 'settings', 'auditLogs', 'syncQueue'], 'readwrite', async (tx) => {
    const all = await tx.getAll('tables');
    if (all.some((t) => t.id !== data.id && t.name.toLowerCase() === name.toLowerCase())) throw Object.assign(new BusinessError('Another table has this name.', 'validation'), { fields: { name: 'Another table has this name.' } });
    const t0 = nowISO();
    let rec = data.id ? all.find((t) => t.id === data.id) : null;
    if (rec && data.active === false && rec.active !== false) {
      const orders = await tx.getAll('orders');
      if (orders.some((o) => o.tableId === rec.id && !['paid', 'cancelled'].includes(o.status))) throw new BusinessError('This table has an open order — settle it before switching the table off.', 'table_busy');
    }
    if (!rec) {
      const nextNo = all.reduce((mx, t) => Math.max(mx, Number(String(t.code || '').replace(/\D/g, '')) || 0), 0) + 1;
      rec = { id: uid('tbl'), code: `TBL-${String(nextNo).padStart(3, '0')}`, sortOrder: all.length, createdAt: t0 };
    }
    rec = { ...rec, name, zone, seats, active: data.active !== false, updatedAt: t0 };
    await tx.put('tables', rec);
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: data.id ? 'update' : 'create', store: 'tables', recordId: rec.id, summary: `${rec.name} (${rec.code})` });
    await enqueueSync(tx, { entityType: 'table', entityId: rec.id, operation: data.id ? 'update' : 'create', payload: rec });
    return rec;
  }, { source: 'billing' });
}
