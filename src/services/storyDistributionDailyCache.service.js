const REPORT_LIMIT = 10
const MAX_CACHED_DAYS = 2
const FAILURE_COOLDOWN = 60000

export function createDailyReportCache(
  load,
  {
    ttl = 900000,
    now = Date.now,
  } = {}
) {
  const cache = new Map()
  const pending = new Map()
  const failures = new Map()

  function prune(map) {
    while (map.size > MAX_CACHED_DAYS) {
      map.delete(map.keys().next().value)
    }
  }

  return async function read(day) {
    if (
      typeof day !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day)
    ) {
      throw new Error('INVALID_DAY')
    }

    const time = now()
    const hit = cache.get(day)

    if (hit && hit.until > time) {
      return hit.rows
    }

    if (pending.has(day)) {
      return pending.get(day)
    }

    if ((failures.get(day) || 0) > time) {
      throw new Error('REPORT_COOLDOWN')
    }

    if (pending.size >= MAX_CACHED_DAYS) {
      throw new Error('REPORT_BUSY')
    }

    const task = Promise.resolve()
      .then(() => load(day))
      .then(rows => {
        if (!Array.isArray(rows)) {
          throw new Error('INVALID_REPORT')
        }

        const result = rows.slice(
          0,
          REPORT_LIMIT
        )

        cache.delete(day)

        cache.set(day, {
          rows: result,
          until: now() + ttl,
        })

        failures.delete(day)

        prune(cache)

        return result
      })
      .catch(error => {
        failures.delete(day)

        failures.set(
          day,
          now() + FAILURE_COOLDOWN
        )

        prune(failures)

        throw error
      })
      .finally(() => {
        pending.delete(day)
      })

    pending.set(day, task)

    return task
  }
}
