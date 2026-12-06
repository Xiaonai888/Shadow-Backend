import { SEO_MAINTENANCE_LIMITS, maintenanceError, validateMaintenanceJob, validateMaintenanceReply } from './seoMaintenancePolicy.service.js'

// A bounded, explicitly invoked unit of maintenance. Reconciliation starts only
// with mode=begin; advancing pages never restarts a completed full scan.
// A DB advisory lock serializes individual RPCs; this local guard also rejects
// concurrent invocations on the same runner. No distributed job lock is implied.
export function createSeoMaintenanceRunner({ source, now = Date.now } = {}) {
  if (typeof source?.execute !== 'function' || typeof now !== 'function') throw maintenanceError('SEO_MAINTENANCE_SOURCE_REQUIRED')
  let active = false
  return Object.freeze({
    async run(input) {
      const job = validateMaintenanceJob(input)
      if (active) return Object.freeze({ status: 'busy', calls: 0, processed: 0, changed: 0, deleted: 0 })
      active = true
      let calls = 0, processed = 0, changed = 0, deleted = 0, revision = null, lastStatus = null
      const result = status => Object.freeze({ status, calls, processed, changed, deleted, revision, lastStatus })
      try {
        const start = now()
        if (!Number.isFinite(start)) throw maintenanceError('SEO_MAINTENANCE_INVALID_CLOCK')
        while (calls < job.maxCalls) {
          const elapsed = now() - start
          if (!Number.isFinite(elapsed) || elapsed < 0) throw maintenanceError('SEO_MAINTENANCE_INVALID_CLOCK')
          if (elapsed + SEO_MAINTENANCE_LIMITS.timeoutMs > SEO_MAINTENANCE_LIMITS.maxElapsedMs) return result('budget')
          calls++
          const raw = await source.execute(job)
          const reply = validateMaintenanceReply(job.mode, raw, job.batchSize, job.ackRevision)
          lastStatus = reply.status
          if (reply.revision !== undefined) {
            if (revision !== null && reply.revision < revision) throw maintenanceError('SEO_MAINTENANCE_REVISION_REGRESSED')
            revision = reply.revision
          }
          processed += reply.processed ?? 0
          changed += reply.changed ?? 0
          deleted += reply.deleted ?? 0
          if (reply.status === 'busy') return result('busy')
          if (job.mode === 'begin') return result(reply.status)
          if (['idle','done'].includes(reply.status) || (job.mode === 'drain' && reply.pending === false)) return result('done')
        }
        return result('budget')
      } finally { active = false }
    },
  })
}
