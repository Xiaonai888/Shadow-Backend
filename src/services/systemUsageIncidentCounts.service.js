// Optional read-only rollup. A missing SQL function preserves the original
// count-only queries until the migration is installed on Supabase.
const FIELDS = Object.freeze({
  overview: ['total', 'critical', 'high', 'medium', 'resolved_today'],
  problem_center: ['new', 'active', 'monitoring', 'resolved', 'recovered', 'resolved_new'],
})

function normalizeCounts(data, fields) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid incident counts RPC payload')
  }
  const normalized = {}
  for (const key of fields) {
    const number = data[key]
    if (!Number.isSafeInteger(number) || number < 0) {
      throw new Error(`Invalid incident counts RPC field: ${key}`)
    }
    normalized[key] = number
  }
  if (fields === FIELDS.overview &&
      normalized.critical + normalized.high + normalized.medium > normalized.total) {
    throw new Error('Incident count inconsistent during read')
  }
  return normalized
}

export async function getSystemUsageIncidentCounts({
  db, mode, from = null, to = null, dayStart = null, now = new Date().toISOString(),
} = {}) {
  if (!db || typeof db.rpc !== 'function') throw new TypeError('Database is required')
  const fields = FIELDS[mode]
  if (!fields) throw new TypeError('Unsupported incident count mode')
  const { data, error } = await db.rpc('system_usage_incident_counts_v1', {
    p_mode: mode,
    p_from: from,
    p_to: to,
    p_day_start: dayStart,
    p_now: now,
  })
  if (error) {
    // Rolling deployment: do not break the existing Admin API if SQL is absent.
    if (['PGRST202', '42883'].includes(String(error.code || ''))) return null
    throw error
  }
  return normalizeCounts(data, fields)
}
