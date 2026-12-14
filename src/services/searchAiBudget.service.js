// Process-local safety limiter. Never use as an account-wide distributed quota.
// All reservations count, including failed provider calls; no automatic refunds.
export function createSearchAiBudget({ now = Date.now, dailyLimit = 30, actorDailyLimit = 2, cooldownMs = 60_000, maxActors = 2048 } = {}) {
  for (const value of [dailyLimit, actorDailyLimit, cooldownMs, maxActors]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Invalid AI budget configuration')
  }
  let day = -1
  let used = 0
  let lastClock = -1
  const actors = new Map()
  const deny = reason => ({ allowed: false, reason })
  return function reserve(actorId) {
    if (typeof actorId !== 'string' || !actorId.trim() || actorId.length > 128) return deny('invalid_actor')
    const time = now()
    if (!Number.isFinite(time) || time < 0 || time < lastClock) return deny('invalid_clock')
    lastClock = time
    const currentDay = Math.floor(time / 86_400_000)
    if (currentDay !== day) { day = currentDay; used = 0; actors.clear() }
    if (used >= dailyLimit) return deny('daily_budget_exhausted')
    const actor = actors.get(actorId)
    if (actor && actor.used >= actorDailyLimit) return deny('actor_daily_limit')
    if (actor && time - actor.last < cooldownMs) return deny('actor_cooldown')
    if (!actor && actors.size >= maxActors) return deny('actor_capacity')
    // No await between check and reservation.
    actors.set(actorId, { used: (actor?.used || 0) + 1, last: time })
    used++
    return { allowed: true, reason: 'reserved', remaining: dailyLimit - used }
  }
}
