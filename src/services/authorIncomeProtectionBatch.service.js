import { getIncomeProtectionState } from './authorIncomeProtectionContext.service.js'
import { AUTHOR_INCOME_PROTECTION_LIMIT_USD } from './authorIncomeProtectionPolicy.service.js'

// In-memory projection for ONE ordered accounting batch, not a global money cache.
// The caller must load the authoritative joined DB context once and record each
// calculated net earning (including higher events) in chronological order.
// This does not serialize independent workers. Before activation, the writer
// must enforce the cross-request threshold in the atomic accounting path.
const SCALE = 1_000_000
const LIMIT = AUTHOR_INCOME_PROTECTION_LIMIT_USD * SCALE
const inactive = () => ({ active: false, minimumSharePercent: 0 })
function timestamp(value) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(time)) throw new Error('Invalid income protection timestamp')
  return time
}
function micros(value) {
  if (!['number','string'].includes(typeof value) || String(value).trim() === '' ||
      !Number.isFinite(Number(value)) || Number(value) < 0) throw new Error('Invalid income protection amount')
  const amount = Math.round(Number(value) * SCALE)
  if (!Number.isSafeInteger(amount)) throw new Error('Income protection amount exceeds supported precision')
  return amount
}
export function createAuthorIncomeProtectionBatch({ loyaltyRows = [], enabledAt = null } = {}) {
  // Explicit rollout boundary: never apply the new rule to pre-release sales.
  const cutoff = enabledAt == null ? null : timestamp(enabledAt)
  const rows = new Map()
  if (cutoff !== null) for (const row of loyaltyRows) {
    if (!row?.author_id || rows.has(row.author_id)) throw new Error('Duplicate or missing income protection author')
    rows.set(row.author_id, { row, total: micros(row.lifetime_earnings_usd), completedAt: row.completed_at || null })
  }
  function protectionAt(authorId, at) {
    if (cutoff === null || timestamp(at) < cutoff) return inactive()
    const entry = rows.get(authorId)
    if (!entry) return inactive()
    return getIncomeProtectionState({ ...entry.row, lifetime_earnings_usd: entry.total / SCALE,
      completed_at: entry.completedAt }, at)
  }
  function recordEarning(authorId, amountUsd, at) {
    if (cutoff === null || timestamp(at) < cutoff) return
    const entry = rows.get(authorId)
    if (!entry) return
    const next = entry.total + micros(amountUsd)
    if (!Number.isSafeInteger(next)) throw new Error('Income protection total exceeds supported precision')
    entry.total = next
    if (next >= LIMIT && !entry.completedAt) entry.completedAt = new Date(timestamp(at)).toISOString()
  }
  return { protectionAt, recordEarning }
}
