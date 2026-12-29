// Cambodia has a fixed UTC+07:00 offset with no daylight-saving transitions.
const KH_OFFSET_MS = 7 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export function cambodiaDayKey(at = new Date()) {
  const instant = at instanceof Date ? at.getTime() : new Date(at).getTime()
  if (!Number.isFinite(instant)) throw new TypeError('INVALID_DAILY_SPIN_TIME')
  return new Date(instant + KH_OFFSET_MS).toISOString().slice(0, 10)
}

export function cambodiaNextMidnightIso(at = new Date()) {
  const key = cambodiaDayKey(at)
  const localMidnightUtc = Date.parse(`${key}T00:00:00.000Z`)
  return new Date(localMidnightUtc + DAY_MS - KH_OFFSET_MS).toISOString()
}

export function dailySpinStatus({ diamondUnlockCount = 0, usedSpins = 0, at = new Date() } = {}) {
  for (const value of [diamondUnlockCount, usedSpins]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('INVALID_DAILY_SPIN_COUNTER')
  }
  const earned = Math.min(diamondUnlockCount, 5)
  const total = 1 + earned
  if (usedSpins > total) throw new RangeError('USED_SPINS_EXCEED_EARNED_SPINS')
  return Object.freeze({
    day_key: cambodiaDayKey(at),
    next_reset_at: cambodiaNextMidnightIso(at),
    free_spins: 1,
    earned_spins: earned,
    total_spins: total,
    used_spins: usedSpins,
    available_spins: total - usedSpins,
    max_spins: 6,
  })
}
