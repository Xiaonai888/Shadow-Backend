import { cleanupEnabled, CLEANUP_INTERVAL_MS } from './coverCleanupPolicy.js'
import { coverCleanupRepository } from './coverCleanupRepository.js'
import { assertCoverCleanupStorage, deleteRetiredCoverObjects } from './coverCleanupStorage.js'
import { createCoverCleanupWorker } from './coverCleanupWorker.js'

const cleanupOnce = createCoverCleanupWorker({ repository: coverCleanupRepository, storage: {
  assertReady: assertCoverCleanupStorage, deleteObjects: deleteRetiredCoverObjects,
} })
let timer = null
export const cleanupRelationshipCovers = cleanupOnce
// Import/start once from server.js after readiness. No timers on module import.
// SQL leases also protect multiple Render instances from duplicate live claims.
export function startRelationshipCoverCleanup() {
  if (timer || !cleanupEnabled()) return false
  const tick = async () => {
    try {
      const result = await cleanupOnce()
      if (!result.skipped && (result.claimed || result.observed || result.failed || result.unconfirmed)) console.info('[relationship-cover-cleanup]', result)
    } catch { console.error('[relationship-cover-cleanup] CR_CLEANUP_RUN_FAILED') }
  }
  timer = setInterval(() => { void tick() }, CLEANUP_INTERVAL_MS)
  timer.unref?.()
  void tick()
  return true
}
export function stopRelationshipCoverCleanup() {
  if (timer) clearInterval(timer)
  timer = null
}
