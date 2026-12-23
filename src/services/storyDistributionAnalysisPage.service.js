export const ANALYSIS_PAGE_POLICY = Object.freeze({
  ttlMs: 15 * 60 * 1000,
  maxEntries: 8,
  maxConcurrent: 2,
  maxStoriesPerPage: 100,
})

// No background jobs, timers, extra Supabase writes, or view increments.
export function createDistributionAnalysisPageReader(
  load,
  { now = Date.now, policy = ANALYSIS_PAGE_POLICY } = {},
) {
  const cache = new Map()
  const pending = new Map()

  return async function read({ day, after = null }) {
    const key = JSON.stringify([day, after])
    const time = now()
    const hit = cache.get(key)
    if (hit && hit.until > time) return hit.result
    if (pending.has(key)) return pending.get(key)
    if (pending.size >= policy.maxConcurrent) throw new Error('ANALYSIS_BUSY')

    const task = Promise.resolve()
      .then(() => load({ day, after }))
      .then(result => {
        if (!result || result.ok !== true || result.mode !== 'report_only' ||
            !Number.isInteger(result.scanned) || result.scanned < 0 ||
            result.scanned > policy.maxStoriesPerPage ||
            result.saved !== 0 || result.proposed !== 0) {
          throw new Error('INVALID_ANALYSIS_REPORT')
        }
        const safe = {
          ok: true,
          day,
          scanned: result.scanned,
          completeSamples: Math.max(0, Number(result.completeSamples) || 0),
          evaluated: 0,
          proposed: 0,
          saved: 0,
          nextCursor: result.nextCursor ?? null,
          mode: 'report_only',
          reason: result.reason || 'INDEPENDENT_BASELINE_NOT_VERIFIED',
          limit: policy.maxStoriesPerPage,
          cacheSeconds: Math.floor(policy.ttlMs / 1000),
        }
        cache.delete(key)
        cache.set(key, { result: safe, until: now() + policy.ttlMs })
        while (cache.size > policy.maxEntries) cache.delete(cache.keys().next().value)
        return safe
      })
      .finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }
}

export const readDistributionAnalysisPage = createDistributionAnalysisPageReader(
  async options => {
    const { runDistributionDailyAnalysis } = await import('./storyDistributionDailyRunner.service.js')
    return runDistributionDailyAnalysis(options)
  },
)
