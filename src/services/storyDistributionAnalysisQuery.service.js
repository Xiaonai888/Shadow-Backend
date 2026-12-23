import { distributionAnalyticsDay } from './storyDistributionAnalyticsPolicy.service.js'

const DAY = 86400000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Read-only status lookup: the SQL deliberately marks samples incomplete.
export function parseDistributionAnalysisQuery(query = {}, now = Date.now()) {
  const day = query.day === undefined
    ? distributionAnalyticsDay(new Date(now - DAY))
    : query.day
  const after = query.after === undefined || query.after === ''
    ? null
    : query.after

  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new TypeError('INVALID_ANALYSIS_DAY')
  }
  const parsed = new Date(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new TypeError('INVALID_ANALYSIS_DAY')
  }
  const today = distributionAnalyticsDay(new Date(now))
  const oldest = distributionAnalyticsDay(new Date(now - DAY * 29))
  if (day >= today || day < oldest) {
    throw new RangeError('INVALID_ANALYSIS_DAY')
  }
  if (after !== null && (typeof after !== 'string' || !UUID.test(after))) {
    throw new TypeError('INVALID_ANALYSIS_CURSOR')
  }
  return { day, after: after?.toLowerCase() ?? null }
}
