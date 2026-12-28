// A small queue driven exclusively by the existing 15-minute persistence tick.
// Durable progress is the saved summary's archive_keys, never this RAM queue.
const TICK_MS = 15 * 60_000
const MAX_DAYS = 14
export const SYSTEM_USAGE_AUTO_ARCHIVE_BATCH = 4

export function createSystemUsageSummaryBackfillQueue({ refresh, onError = () => {} } = {}) {
  if (typeof refresh !== 'function' || typeof onError !== 'function') throw new TypeError('Invalid usage backfill dependencies.')
  const queued = new Set()
  let active = null
  let lastTick = null

  function enqueue(day) {
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day) {
      throw new RangeError('Invalid usage backfill date.')
    }
    if (day === active || queued.has(day)) return false
    // Never silently evict a queued date. A subsequent capture slot can enqueue
    // any date that could not fit, while the verified checkpoint is retained.
    if (queued.size + Number(active !== null) >= MAX_DAYS) return false
    queued.add(day)
    return true
  }

  async function tick(now = Date.now()) {
    if (!Number.isFinite(now)) throw new TypeError('Invalid usage backfill tick.')
    const slot = Math.floor(now / TICK_MS)
    if (active !== null || queued.size === 0 || (lastTick !== null && slot <= lastTick)) {
      return { status: 'idle' }
    }
    lastTick = slot
    const day = queued.values().next().value
    queued.delete(day)
    active = day
    try {
      const result = await refresh({ day, maxArchiveReads: SYSTEM_USAGE_AUTO_ARCHIVE_BATCH })
      if (result?.status === 'deferred' || result?.status === 'busy') {
        // DB contention is transient. Requeue behind the other days; never
        // retry in the same 15-minute slot and never exceed the 14-day cap.
        queued.add(day)
      }
      return { ...result, day }
    } catch (error) {
      // No tight retry loop. The existing morning/afternoon discovery will
      // enqueue again if needed; the saved verified prefix remains intact.
      try { onError(day, error) } catch { /* A diagnostic failure must not stop the queue. */ }
      return { status: 'error', day }
    } finally { active = null }
  }

  return { enqueue, tick }
}
