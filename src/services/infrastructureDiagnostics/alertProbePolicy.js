// Shared critical-probe policy for internal and independent external alerts.
// No network, environment reads, persistence, or automatic repairs.
const PUBLIC_CHECKS = Object.freeze({
  reader_domain: 'Reader website',
  admin_domain: 'Admin website',
  render_health: 'Render backend health',
  public_api: 'Public story API',
  cdn_dns: 'CDN DNS',
  cdn_delivery: 'Multiple public story covers',
})
const PRIVATE_CHECKS = Object.freeze({supabase_db: 'Database query'})

export function criticalAlertChecks(scope) {
  if (scope === 'public') return new Map(Object.entries(PUBLIC_CHECKS))
  if (scope === 'private') return new Map(Object.entries(PRIVATE_CHECKS))
  if (scope === 'all') return new Map(Object.entries({...PUBLIC_CHECKS, ...PRIVATE_CHECKS}))
  throw new Error('INVALID_ALERT_PROBE_SCOPE')
}

function validCdnCounts(probe) {
  const {sample_count: total, healthy_count: healthy, failed_count: failed, unknown_count: unknown} = probe
  return Number.isInteger(total) && total >= 2 && total <= 3 &&
    [healthy, failed, unknown].every(n => Number.isInteger(n) && n >= 0 && n <= total) &&
    total === healthy + failed + unknown
}

// Classify evidence, not provider availability. Missing, mixed, or malformed
// observations stay UNKNOWN and cannot cause an outage or a recovery alert.
export function criticalProbeObservation(probe) {
  if (!probe || (!Object.hasOwn(PUBLIC_CHECKS, probe.id) && !Object.hasOwn(PRIVATE_CHECKS, probe.id))) return 'UNKNOWN'
  if (probe.id !== 'cdn_delivery') {
    return ['HEALTHY', 'FAILED'].includes(probe.status) ? probe.status : 'UNKNOWN'
  }
  if (!validCdnCounts(probe)) return 'UNKNOWN'
  if (probe.status === 'FAILED' && probe.code === 'CDN_MULTIPLE_IMAGES_FAILED' && probe.failed_count === probe.sample_count) return 'FAILED'
  if (probe.status === 'HEALTHY' && probe.healthy_count === probe.sample_count) return 'HEALTHY'
  return 'UNKNOWN'
}
