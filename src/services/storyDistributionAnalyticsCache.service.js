import { DISTRIBUTION_ANALYTICS_POLICY as POLICY } from './storyDistributionAnalyticsPolicy.service.js'
import { readDistributionAnalyticsSnapshot } from './storyDistributionAnalyticsSnapshot.service.js'

const cached = new Map()
const pending = new Map()

// Per-process TTL, no timers, no background jobs and no database writes.
export async function getDistributionAnalyticsSnapshot(day, { refresh = false } = {}) {
  const now = Date.now()
  const hit = cached.get(day)
  if (!refresh && hit && hit.expires > now) return { ...hit.snapshot, cached: true }
  if (pending.has(day)) return pending.get(day)

  const promise = (async () => {
    const snapshot = await readDistributionAnalyticsSnapshot(day)
    cached.delete(day)
    cached.set(day, { snapshot, expires: Date.now() + POLICY.ttlMs })
    while (cached.size > POLICY.maxCachedDays) cached.delete(cached.keys().next().value)
    return { ...snapshot, cached: false }
  })()
  pending.set(day, promise)
  try {
    return await promise
  } finally {
    if (pending.get(day) === promise) pending.delete(day)
  }
}
