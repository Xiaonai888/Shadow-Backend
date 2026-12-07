// Share only overlapping, identical public feed reads. Never retain a completed
// response. Bound keys and followers; overload bypasses this optimization.
export function createFastFeedSingleFlight({
  clock = Date.now,
  maxKeys = 64,
  maxFollowers = 16,
  joinWindowMs = 500,
} = {}) {
  const pending = new Map()

  return function read(key, load) {
    const now = clock()
    const existing = pending.get(key)
    if (existing) {
      const age = now - existing.startedAt
      if (age >= 0 && age <= joinWindowMs && existing.followers < maxFollowers) {
        existing.followers += 1
        return existing.promise
      }
      // Do not replace the tracked request or join an older snapshot.
      return Promise.resolve().then(load)
    }
    if (pending.size >= maxKeys) return Promise.resolve().then(load)

    const entry = { startedAt: now, followers: 0, promise: null }
    entry.promise = Promise.resolve().then(load).finally(() => {
      if (pending.get(key) === entry) pending.delete(key)
    })
    pending.set(key, entry)
    return entry.promise
  }
}
