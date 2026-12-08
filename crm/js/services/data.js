/**
 * Data tools, coordinated across modules: export every store as JSON (Blobs are
 * embedded as data URLs), validate + import (atomic replace), and confirmed reset.
 */
import * as db from '../../../shared/db.js';
import { STORE_NAMES } from '../../../shared/schema.js';
import { DB_NAME, DB_VERSION, EXPORT_FORMAT, EXPORT_FORMAT_VERSION } from '../../../shared/config.js';
import { nowISO, blobToDataURL, dataURLToBlob } from '../../../shared/utils.js';
import { BusinessError } from '../../../shared/transactions.js';

const BLOB_MARK = '__cpBlob';

async function encodeValue(v) {
  if (typeof Blob !== 'undefined' && v instanceof Blob) return { [BLOB_MARK]: true, type: v.type, data: await blobToDataURL(v) };
  if (Array.isArray(v)) return Promise.all(v.map(encodeValue));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = await encodeValue(val);
    return out;
  }
  return v;
}

async function decodeValue(v) {
  if (v && typeof v === 'object' && v[BLOB_MARK]) return dataURLToBlob(v.data);
  if (Array.isArray(v)) return Promise.all(v.map(decodeValue));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = await decodeValue(val);
    return out;
  }
  return v;
}

export async function exportAll() {
  const snap = await db.snapshot(STORE_NAMES);
  // Do not export the live login session.
  // Do not export live login sessions (CRM `session`, Billing `session:billing`, Kitchen `session:kitchen`).
  snap.settings = snap.settings.filter((s) => !/^session(:|$)/.test(s.id));
  const stores = {};
  for (const name of STORE_NAMES) stores[name] = await encodeValue(snap[name]);
  const counts = Object.fromEntries(STORE_NAMES.map((n) => [n, stores[n].length]));
  return { format: EXPORT_FORMAT, formatVersion: EXPORT_FORMAT_VERSION, database: DB_NAME, dbVersion: DB_VERSION, exportedAt: nowISO(), counts, stores };
}

/** Returns { ok, errors[], warnings[], counts } without touching the database. */
export function validateImport(payload) {
  const errors = []; const warnings = [];
  if (!payload || typeof payload !== 'object') return { ok: false, errors: ['File is not a JSON object.'], warnings, counts: {} };
  if (payload.format !== EXPORT_FORMAT) errors.push(`Not a Cups & Pups export (format "${payload.format ?? 'missing'}").`);
  if (payload.formatVersion !== EXPORT_FORMAT_VERSION) errors.push(`Unsupported export version ${payload.formatVersion ?? 'missing'}.`);
  if (payload.dbVersion !== DB_VERSION) errors.push(`Export is for database version ${payload.dbVersion ?? '?'}, this app uses ${DB_VERSION}.`);
  const stores = payload.stores;
  if (!stores || typeof stores !== 'object') { errors.push('Missing "stores" section.'); return { ok: false, errors, warnings, counts: {} }; }
  const counts = {};
  for (const key of Object.keys(stores)) if (!STORE_NAMES.includes(key)) warnings.push(`Unknown store "${key}" will be ignored.`);
  for (const name of STORE_NAMES) {
    const recs = stores[name];
    if (recs === undefined) { warnings.push(`Store "${name}" missing — it will be empty.`); counts[name] = 0; continue; }
    if (!Array.isArray(recs)) { errors.push(`Store "${name}" must be a list.`); continue; }
    const seen = new Set();
    recs.forEach((r, i) => {
      if (!r || typeof r !== 'object') { errors.push(`${name}[${i}] is not an object.`); return; }
      if (typeof r.id !== 'string' || !r.id) errors.push(`${name}[${i}] has no string id.`);
      else if (seen.has(r.id)) errors.push(`${name} has duplicate id "${r.id}".`);
      else seen.add(r.id);
    });
    counts[name] = recs.length;
  }
  const uniq = (store, field) => {
    const vals = (stores[store] || []).map((r) => r?.[field]).filter((v) => v != null);
    if (new Set(vals).size !== vals.length) errors.push(`${store}: duplicate ${field} values.`);
  };
  uniq('memberships', 'code'); uniq('orders', 'idempotencyKey'); uniq('invoices', 'idempotencyKey'); uniq('messages', 'dedupeKey'); uniq('users', 'email');
  if (!(stores.users || []).some((u) => u?.role === 'owner')) errors.push('Import must contain at least one owner user, or nobody could sign in.');
  if (errors.length > 20) errors.splice(20, errors.length - 20, '…and more.');
  return { ok: errors.length === 0, errors, warnings, counts };
}

export async function importAll(payload) {
  const v = validateImport(payload);
  if (!v.ok) throw Object.assign(new BusinessError('Import file failed validation — nothing was changed.', 'validation'), { details: v.errors });
  const data = {};
  for (const name of STORE_NAMES) data[name] = await decodeValue(payload.stores[name] || []);
  // Keep the current login so the importing user is not signed out mid-action.
  const sessions = (await db.getAll('settings')).filter((s) => /^session(:|$)/.test(s.id));
  data.settings = (data.settings || []).filter((s) => !/^session(:|$)/.test(s.id));
  for (const session of sessions) if (data.users.some((u) => u.id === session.userId)) data.settings.push(session);
  await db.replaceAllData(data);
  return v.counts;
}

export async function resetDemo() {
  await db.resetDemoData();
}

export async function storeCounts() {
  const out = {};
  await db.transaction(STORE_NAMES, 'readonly', async (tx) => {
    const counts = await Promise.all(STORE_NAMES.map((s) => tx.count(s)));
    STORE_NAMES.forEach((s, i) => { out[s] = counts[i]; });
  });
  return out;
}
