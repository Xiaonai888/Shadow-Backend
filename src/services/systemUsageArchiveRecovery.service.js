// Recovery remains on the existing persistence tick; no timer or deletion.
const TICK = 15 * 60_000
const HEALTHY_SCAN_INTERVAL = 2 * TICK
const iso = ms => new Date(ms).toISOString()

export function createSystemUsageArchiveRecoveryGate({ scan, onError = () => {} } = {}) {
  if (typeof scan !== 'function' || typeof onError !== 'function') throw new TypeError('Invalid archive recovery dependencies.')
  let active = false
  let lastTick = null
  let lastHealthy = null
  let needsRetry = true
  let revision = 0

  function markPending() { needsRetry = true; revision++ }

  async function run(now = Date.now()) {
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('Invalid archive recovery time.')
    const tick = Math.floor(now / TICK) * TICK
    if (active || (lastTick !== null && tick <= lastTick)) return { status: 'idle' }
    if (!needsRetry && lastHealthy !== null && tick - lastHealthy < HEALTHY_SCAN_INTERVAL) return { status: 'idle' }
    active = true
    lastTick = tick
    const startedRevision = revision
    try {
      const result = await scan(now)
      if (typeof result?.pending !== 'boolean') throw new Error('Archive recovery scan did not report coverage.')
      needsRetry = result.pending || revision !== startedRevision
      if (!needsRetry) lastHealthy = tick
      return { ...result, status: needsRetry ? 'pending' : 'healthy' }
    } catch (error) {
      needsRetry = true
      onError(error)
      return { status: 'error' }
    } finally { active = false }
  }
  return { run, markPending }
}

function counter(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) throw new Error('Recent usage archive recovery found invalid persisted counters.')
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Recent usage archive recovery found invalid persisted counters.')
  return n
}

export async function scanRecentSystemUsageArchives({
  now, client, listArchives, persistArchive, preserved, retryAfter, onFailure = () => {},
  lookbackMs = 90 * 60_000, retryMs = 5 * 60_000, maxAttempts = 2,
} = {}) {
  if (!Number.isSafeInteger(now) || now < lookbackMs + TICK ||
      !Number.isSafeInteger(lookbackMs) || lookbackMs < TICK || lookbackMs > 90 * 60_000 || lookbackMs % TICK !== 0 ||
      !Number.isSafeInteger(retryMs) || retryMs < 1 || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 2 ||
      !client?.from || typeof listArchives !== 'function' || typeof persistArchive !== 'function' ||
      !(preserved instanceof Map) || !(retryAfter instanceof Map) || typeof onFailure !== 'function') {
    throw new TypeError('Invalid recent archive recovery input.')
  }
  const windowEnd = Math.floor(now / TICK) * TICK
  const oldestEnd = windowEnd - lookbackMs
  const expectedMax = lookbackMs / TICK + 1
  const from = iso(oldestEnd - TICK), to = iso(windowEnd)
  const [{ data, error }, index] = await Promise.all([
    client.from('system_usage_snapshots').select('window_start,window_end,request_count,bytes,errors')
      .gte('window_end', iso(oldestEnd)).lte('window_end', to)
      .order('window_end', { ascending: true }).limit(expectedMax + 1),
    listArchives({ from, to, limit: 100, client }),
  ])
  if (error) throw new Error('Recent usage archive recovery snapshot read failed.', { cause: error })
  if (!Array.isArray(data) || data.length > expectedMax || !Array.isArray(index?.rows) ||
      index.next_offset != null || !Number.isSafeInteger(index.total_archives) || index.total_archives !== index.rows.length) {
    throw new Error('Recent usage archive recovery returned incomplete database records.')
  }
  const recorded = new Set()
  for (const row of index.rows) {
    if (row.source_kind !== 'observed_aggregates') continue
    const start = Date.parse(row.window_from), end = Date.parse(row.window_to)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Invalid recent archive index window.')
    const key = `${iso(start)}:${iso(end)}`
    if (recorded.has(key)) throw new Error('Duplicate recent archive index window.')
    recorded.add(key)
  }
  // Validate the whole snapshot selection before any repair writes.
  const candidates = [], seen = new Set()
  for (const row of data) {
    const start = Date.parse(row.window_start), end = Date.parse(row.window_end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start % TICK !== 0 || end - start !== TICK || end > windowEnd || end < oldestEnd) {
      throw new Error('Invalid recent usage snapshot window.')
    }
    const key = `${iso(start)}:${iso(end)}`
    if (seen.has(key)) throw new Error('Duplicate recent usage snapshot window.')
    seen.add(key)
    candidates.push({ key, windowStart: start, windowEnd: end, totals: {
      count: counter(row.request_count), bytes: counter(row.bytes), errors: counter(row.errors),
    } })
  }
  candidates.sort((a,b) => a.windowEnd - b.windowEnd)
  let attempted = 0, repaired = 0, pending = false
  for (const {key, ...snapshot} of candidates) {
    if (recorded.has(key)) { preserved.set(key, true); retryAfter.delete(key); continue }
    // DB index is authoritative. A stale RAM marker must not hide a missing row.
    preserved.delete(key)
    if (retryAfter.get(key) > now || attempted >= maxAttempts) { pending = true; continue }
    attempted++
    try {
      await persistArchive(snapshot)
      // The existing verified writer sets this marker only after successful persistence.
      if (!preserved.has(key)) throw new Error('Archive repair did not verify persistence.')
      retryAfter.delete(key)
      repaired++
    } catch (failure) {
      retryAfter.set(key, now + retryMs)
      pending = true
      onFailure(snapshot, failure)
    }
  }
  for (const [key] of retryAfter) {
    const end = Date.parse(key.slice(25))
    if (!Number.isFinite(end) || end < oldestEnd) retryAfter.delete(key)
  }
  while (preserved.size > 32) preserved.delete(preserved.keys().next().value)
  return { pending, attempted, repaired, inspected: candidates.length }
}
