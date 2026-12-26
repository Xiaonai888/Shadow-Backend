// Batch 03: configuration only; no jobs, routes, new tracking or env variables.
export const GROWTH_POLICY = Object.freeze({
  timeZone: 'Asia/Phnom_Penh',
  retentionDays: 90, // proposed aggregate retention, no deletion in this batch
  lookbackDays: 180, // matches the SQL's observed-history window
  activeCohortLimit: 10000,
  unindexedHistoryLimit: 100000,
  cacheTtlMs: 15 * 60 * 1000,
  failureCooldownMs: 60 * 1000,
  requestTimeoutMs: 15000,
  cachedDaysLimit: 3,
  reportDays: Object.freeze([7, 30, 90]),
})
const DAY_MS = 86400000
export function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value
}
export function shiftDay(day, amount) {
  if (!isDay(day) || !Number.isSafeInteger(amount) || Math.abs(amount) > 366)
    throw new RangeError('INVALID_GROWTH_DATE')
  return new Date(Date.parse(day + 'T00:00:00Z') + amount * DAY_MS).toISOString().slice(0, 10)
}
export function cambodiaDay(now = Date.now()) {
  const date = new Date(now)
  if (!Number.isFinite(date.getTime())) throw new RangeError('INVALID_GROWTH_CLOCK')
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: GROWTH_POLICY.timeZone, year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(p => [p.type,p.value]))
  return `${values.year}-${values.month}-${values.day}`
}
export function validateCompletedDay(day, now = Date.now()) {
  const today = cambodiaDay(now)
  if (!isDay(day) || day >= today || day < shiftDay(today, -GROWTH_POLICY.retentionDays))
    throw new RangeError('GROWTH_DATE_OUT_OF_RANGE')
  return day
}
export function yesterday(now = Date.now()) { return shiftDay(cambodiaDay(now), -1) }
