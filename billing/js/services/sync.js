/**
 * Local sync queue. THERE IS NO BACKEND in this demo, so entries stay `pending`
 * no matter what the network does — a returning connection never marks anything
 * uploaded. Staff can run an explicitly labelled *simulation* (which records that it
 * was simulated) or export the queue as JSON for a future server to replay.
 */
import * as db from '../../../shared/db.js';
import { nowISO } from '../../../shared/utils.js';
import { audit } from '../../../shared/transactions.js';

export const isOutbound = (q) => q.type === 'outbound';

export async function queueSummary() {
  const all = await db.getAll('syncQueue');
  const out = all.filter(isOutbound);
  const by = (s) => out.filter((q) => q.status === s).length;
  return { total: out.length, pending: by('pending'), failed: by('failed'), simulated: by('simulated'), handoffs: all.filter((q) => q.type === 'billing_handoff' && q.status === 'pending').length };
}

/**
 * Simulates a sync attempt: each pending/failed entry is either marked `simulated`
 * (never "uploaded") or fails with a simulated error, at `failureRate`.
 */
export async function simulateSync({ failureRate = 0, actor } = {}) {
  const rate = Math.min(1, Math.max(0, Number(failureRate) || 0));
  return db.transaction(['syncQueue', 'auditLogs'], 'readwrite', async (tx) => {
    const all = (await tx.getAll('syncQueue')).filter((q) => isOutbound(q) && (q.status === 'pending' || q.status === 'failed'));
    const t = nowISO();
    let ok = 0; let failed = 0;
    for (const q of all) {
      if (Math.random() < rate) {
        failed++;
        await tx.put('syncQueue', { ...q, status: 'failed', retryCount: (q.retryCount || 0) + 1, lastError: 'Simulated: server unreachable (no backend exists in this demo)', lastAttemptAt: t, updatedAt: t });
      } else {
        ok++;
        await tx.put('syncQueue', { ...q, status: 'simulated', retryCount: (q.retryCount || 0) + (q.status === 'failed' ? 1 : 0), lastError: null, simulatedAt: t, note: 'Marked by the sync SIMULATION — nothing was uploaded.', lastAttemptAt: t, updatedAt: t });
      }
    }
    await audit(tx, { actorId: actor?.id, actorRole: actor?.role, action: 'sync_simulation', store: 'syncQueue', recordId: '-', summary: `${ok} simulated, ${failed} failed (no backend)` });
    return { attempted: all.length, ok, failed };
  }, { source: 'sync' });
}

export async function exportQueue() {
  const all = (await db.getAll('syncQueue')).filter(isOutbound).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    format: 'cups-pups-sync-queue', version: 1, exportedAt: nowISO(),
    note: 'Pending local operations for a future backend. No server exists in this demo; nothing here has been uploaded.',
    entries: all.map(({ id, entityType, entityId, operation, payload, createdAt, status, retryCount, lastError }) => ({ id, entityType, entityId, operation, payload, createdAt, status, retryCount, lastError }))
  };
}
