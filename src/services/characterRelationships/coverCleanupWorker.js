import { randomUUID } from 'node:crypto'
import { cleanupEnabled, cleanupError, cleanupId, CLEANUP_LIMIT, CLEANUP_WORK_BUDGET_MS } from './coverCleanupPolicy.js'

// Injection allows tests without real R2/SQL. A failed or ambiguous claim must
// not delete anything. SQL permanently retires IDs and supplies exclusive leases.
export function createCoverCleanupWorker({ repository, storage, enabled = cleanupEnabled, now = Date.now, newLease = randomUUID }) {
  let running = false
  return async function cleanupOnce() {
    if (running || !enabled()) return { skipped: true }
    running = true
    const stats = { observed: 0, claimed: 0, deleted: 0, failed: 0, unconfirmed: 0, deferred: 0 }
    try {
      await storage.assertReady()
      const started = now()
      stats.observed = await repository.observe()
      if (!enabled()) return stats
      await storage.assertReady()
      const lease = cleanupId(newLease())
      const ids = await repository.claim(lease)
      if (!Array.isArray(ids) || ids.length > CLEANUP_LIMIT) throw cleanupError('CR_CLEANUP_INVALID_CLAIM')
      const normalized = ids.map(cleanupId)
      if (new Set(normalized).size !== normalized.length) throw cleanupError('CR_CLEANUP_DUPLICATE_CLAIM')
      stats.claimed = normalized.length
      for (const [index, id] of normalized.entries()) {
        // Leave unprocessed leases to expire. Do not start work close to expiry.
        if (!enabled() || now() - started >= CLEANUP_WORK_BUDGET_MS) { stats.deferred = normalized.length - index; break }
        let success = false
        try { await storage.deleteObjects(id); success = true } catch { stats.failed++ }
        try {
          const result = await repository.finish(id, lease, success)
          if (success && result?.done === true && !result.stale) stats.deleted++
          else if (success || result?.stale || result?.done !== false) stats.unconfirmed++
        } catch { stats.unconfirmed++ }
      }
      return stats
    } finally { running = false }
  }
}
