/**
 * Cups & Pups — cross-tab change notifications.
 *
 * After every committed write, db.js calls `notifyChange({ stores, source })`.
 * Listeners in the same tab are called immediately; other tabs of the same
 * origin + browser profile receive the message through BroadcastChannel
 * `cups_pups_updates`. When BroadcastChannel is unavailable, or a message is
 * missed while a tab is in the background, listeners also fire on window focus
 * and visibility change with `{ stores: ['*'], source: 'focus' }`.
 *
 * Different physical devices CANNOT share IndexedDB; this only syncs tabs.
 */
import { CHANNEL_NAME } from './config.js';
import { uid } from './utils.js';

const listeners = new Set();
const TAB_ID = uid('tab');
let channel = null;

try {
  if (typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || msg.tabId === TAB_ID) return;
      emit({ ...msg, remote: true });
    };
  }
} catch (err) {
  channel = null;
}

function emit(msg) {
  for (const fn of listeners) {
    try { fn(msg); } catch (err) { console.error('[events] listener failed', err); }
  }
}

export function notifyChange({ stores = [], source = 'unknown', detail = null } = {}) {
  const msg = { type: 'change', stores, source, detail, tabId: TAB_ID, at: Date.now() };
  emit({ ...msg, remote: false });
  if (channel) {
    try { channel.postMessage(msg); } catch (err) { /* structured clone failure — ignore */ }
  }
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let lastFocusEmit = 0;
function focusRefresh() {
  const now = Date.now();
  if (now - lastFocusEmit < 1000) return;
  lastFocusEmit = now;
  emit({ type: 'change', stores: ['*'], source: 'focus', remote: true, at: now });
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', focusRefresh);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') focusRefresh();
  });
}

export const broadcastSupported = () => channel !== null;
export const tabId = () => TAB_ID;
