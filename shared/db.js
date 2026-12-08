/**
 * Cups & Pups — shared IndexedDB API.
 *
 *   init(), get(store,id), getAll(store), add(store,record), put(store,record),
 *   remove(store,id), transaction(storeNames, mode, callback), subscribe(callback)
 *
 * plus helpers: getAllByIndex, getOneByIndex, count, resetDemoData, replaceAllData.
 *
 * Transaction rules (native IndexedDB lifetimes):
 *  - Inside `transaction(..., cb)`, `cb` receives a `tx` API whose methods return
 *    promises tied to IDB requests. Awaiting THOSE is safe. Awaiting anything else
 *    (fetch, timers, other transactions) lets the transaction auto-commit and later
 *    requests will throw TransactionInactiveError. Do non-DB work before or after.
 *  - Throwing inside `cb` aborts the whole transaction; nothing is written.
 *  - Change notifications are broadcast only after the transaction COMMITS.
 */
import { DB_NAME, DB_VERSION } from './config.js';
import { SCHEMA, STORE_NAMES, hasStore } from './schema.js';
import { notifyChange, onChange } from './events.js';
import { buildSeed, SEED_VERSION } from './seed.js';
import { ADDENDA, planAddendum } from './seed-addenda.js';
import { nowISO } from './utils.js';

let dbPromise = null;

function req2promise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function assertStores(names) {
  for (const n of names) if (!hasStore(n)) throw new Error(`Unknown store "${n}"`);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this browser (private mode or unsupported).'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const def of SCHEMA) {
        let store;
        if (!db.objectStoreNames.contains(def.name)) {
          store = db.createObjectStore(def.name, { keyPath: 'id' });
        } else {
          store = request.transaction.objectStore(def.name);
        }
        for (const [idxName, keyPath, opts] of def.indexes) {
          if (!store.indexNames.contains(idxName)) store.createIndex(idxName, keyPath, opts || {});
        }
      }
    };
    request.onblocked = () => {
      console.warn('[db] Database upgrade blocked — close other Cups & Pups tabs.');
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

/** Opens the DB (once) and seeds fictional demo data if it has never been seeded. */
export function init() {
  if (!dbPromise) {
    dbPromise = openDatabase().then(async (db) => {
      await ensureSeeded(db);
      await applyAddenda(db);
      return db;
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

async function ensureSeeded(db) {
  const check = db.transaction(['settings'], 'readonly');
  const marker = await req2promise(check.objectStore('settings').get('seedInfo'));
  if (marker) return false;
  // Re-check inside a readwrite transaction so two tabs never seed twice.
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAMES, 'readwrite');
    let seeded = false;
    const settings = tx.objectStore('settings');
    const r = settings.get('seedInfo');
    r.onsuccess = () => {
      if (r.result) return;
      writeSeed(tx);
      seeded = true;
    };
    tx.oncomplete = () => {
      if (seeded) notifyChange({ stores: ['*'], source: 'seed' });
      resolve(seeded);
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Seeding aborted'));
  });
}

function writeSeed(tx) {
  const seed = buildSeed(new Date());
  for (const [storeName, records] of Object.entries(seed)) {
    const store = tx.objectStore(storeName);
    for (const rec of records) store.put(rec);
  }
  // A fresh seed already contains every addendum's data.
  tx.objectStore('settings').put({ id: 'seedInfo', version: SEED_VERSION, seededAt: nowISO(), addenda: ADDENDA.map((a) => a.id), createdAt: nowISO(), updatedAt: nowISO() });
}

/**
 * Brings databases seeded by an earlier build up to date, additively (see seed-addenda.js).
 * Runs each addendum once, inside one readwrite transaction that re-checks the marker,
 * so two tabs opening at the same time cannot apply it twice.
 */
async function applyAddenda(db) {
  const check = db.transaction(['settings'], 'readonly');
  const marker = await req2promise(check.objectStore('settings').get('seedInfo'));
  const done = new Set(marker?.addenda || []);
  const pending = ADDENDA.filter((a) => !done.has(a.id));
  if (!marker || !pending.length) return [];
  const seed = buildSeed(new Date());
  const applied = [];
  for (const addendum of pending) {
    const stores = [...new Set([...addendum.addStores, 'settings'])];
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      const existing = {};
      const m = tx.objectStore('settings').get('seedInfo');
      m.onsuccess = () => {
        const info = m.result;
        if (!info || (info.addenda || []).includes(addendum.id)) return; // another tab got here first
        let left = addendum.addStores.length;
        for (const store of addendum.addStores) {
          const r = tx.objectStore(store).getAll();
          r.onsuccess = () => {
            existing[store] = r.result;
            if (--left === 0) {
              const { puts, deletes } = planAddendum(addendum, seed, existing);
              for (const [store2, id] of deletes) tx.objectStore(store2).delete(id);
              for (const [store2, rec] of puts) tx.objectStore(store2).put(rec);
              tx.objectStore('settings').put({ ...info, addenda: [...(info.addenda || []), addendum.id], updatedAt: nowISO() });
              applied.push({ id: addendum.id, puts: puts.length, deletes: deletes.length });
            }
          };
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Seed addendum aborted'));
    });
  }
  if (applied.length) notifyChange({ stores: ['*'], source: 'seed-addendum' });
  return applied;
}

function makeTxApi(tx) {
  const os = (name) => tx.objectStore(name);
  return {
    raw: tx,
    get: (store, id) => req2promise(os(store).get(id)),
    getAll: (store) => req2promise(os(store).getAll()),
    getAllByIndex: (store, index, value) => req2promise(os(store).index(index).getAll(value)),
    getOneByIndex: (store, index, value) => req2promise(os(store).index(index).get(value)),
    count: (store) => req2promise(os(store).count()),
    add: (store, record) => req2promise(os(store).add(record)).then(() => record),
    put: (store, record) => req2promise(os(store).put(record)).then(() => record),
    delete: (store, id) => req2promise(os(store).delete(id)),
    clear: (store) => req2promise(os(store).clear())
  };
}

/**
 * Runs `callback(tx)` in one native transaction. Resolves with the callback's
 * return value after commit; rejects (and writes nothing) on any error/throw.
 */
export async function transaction(storeNames, mode, callback, meta = {}) {
  const names = Array.isArray(storeNames) ? storeNames : [storeNames];
  assertStores(names);
  const db = await init();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(names, mode);
    } catch (err) {
      reject(err);
      return;
    }
    let result;
    let failure = null;
    tx.oncomplete = () => {
      if (mode === 'readwrite') notifyChange({ stores: names, source: meta.source || 'db' });
      resolve(result);
    };
    tx.onabort = () => reject(failure || tx.error || new Error('Transaction aborted'));
    let ret;
    try {
      ret = callback(makeTxApi(tx));
    } catch (err) {
      failure = err;
      try { tx.abort(); } catch (_) { /* already finished */ }
      return;
    }
    Promise.resolve(ret).then(
      (value) => { result = value; },
      (err) => {
        failure = err;
        try { tx.abort(); } catch (_) { /* already finished */ }
      }
    );
  });
}

export const get = (store, id) => transaction([store], 'readonly', (tx) => tx.get(store, id));
export const getAll = (store) => transaction([store], 'readonly', (tx) => tx.getAll(store));
export const getAllByIndex = (store, index, value) => transaction([store], 'readonly', (tx) => tx.getAllByIndex(store, index, value));
export const getOneByIndex = (store, index, value) => transaction([store], 'readonly', (tx) => tx.getOneByIndex(store, index, value));
export const count = (store) => transaction([store], 'readonly', (tx) => tx.count(store));
export const add = (store, record) => transaction([store], 'readwrite', (tx) => tx.add(store, record));
export const put = (store, record) => transaction([store], 'readwrite', (tx) => tx.put(store, record));
export const remove = (store, id) => transaction([store], 'readwrite', (tx) => tx.delete(store, id));

/** Reads several stores in one consistent snapshot: { customers: [...], ... } */
export function snapshot(storeNames) {
  return transaction(storeNames, 'readonly', async (tx) => {
    const out = {};
    const all = await Promise.all(storeNames.map((s) => tx.getAll(s)));
    storeNames.forEach((s, i) => { out[s] = all[i]; });
    return out;
  });
}

/**
 * Subscribe to committed changes (this tab, other tabs, and focus refresh).
 * callback({ stores, source, remote }) — `stores` may contain '*'.
 */
export function subscribe(callback) {
  return onChange(callback);
}

/** Clears every store and re-seeds fictional data, atomically. */
export async function resetDemoData() {
  const db = await init();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAMES, 'readwrite');
    for (const name of STORE_NAMES) tx.objectStore(name).clear();
    writeSeed(tx);
    tx.oncomplete = () => { notifyChange({ stores: ['*'], source: 'reset' }); resolve(true); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Reset aborted'));
  });
}

/** Replaces all data with a validated import payload { storeName: records[] }, atomically. */
export async function replaceAllData(data) {
  const db = await init();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAMES, 'readwrite');
    for (const name of STORE_NAMES) tx.objectStore(name).clear();
    for (const name of STORE_NAMES) {
      const store = tx.objectStore(name);
      for (const rec of data[name] || []) store.put(rec);
    }
    tx.oncomplete = () => { notifyChange({ stores: ['*'], source: 'import' }); resolve(true); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Import aborted — nothing was changed'));
  });
}

/** Test helper: closes and deletes the current database. */
export async function deleteDatabase() {
  if (dbPromise) {
    try { (await dbPromise).close(); } catch (_) { /* ignore */ }
    dbPromise = null;
  }
  await new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
    r.onblocked = () => resolve();
  });
}

export { STORE_NAMES };
