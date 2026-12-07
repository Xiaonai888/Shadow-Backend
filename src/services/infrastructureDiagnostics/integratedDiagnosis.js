import { classifyInfrastructure } from './classifier.js'

// Configuration findings confirm a configuration observation, not a causal outage.
export function integrateDiagnosis(report, configuration = {}, deployments = {}) {
  const probes = report?.probes || []
  const base = classifyInfrastructure(probes)
  const findings = [...base.findings]
  const guardStates = [configuration.routes, configuration.dns]
  for (const [index, result] of guardStates.entries()) {
    for (const finding of result?.guard?.findings || []) {
      findings.push({ code: finding.code, confidence: 'CONFIRMED_OBSERVATION', severity: finding.severity,
        evidence: [index === 0 ? 'cloudflare_routes' : 'cloudflare_dns'], configuration: finding,
        next_check: finding.next_check || 'Review Cloudflare configuration against the approved baseline.' })
    }
  }
  const has = (id, status) => probes.some(p => p.id === id && p.status === status)
  if (has('r2_object', 'HEALTHY') && has('cdn_image', 'FAILED')) {
    const candidates = (configuration.routes?.guard?.findings || []).filter(f =>
      ['BROAD_WORKER_ROUTE', 'PROTECTED_HOST_ROUTE'].includes(f.code) && f.potential_hosts?.includes('cdn.shadowerabook.site'))
    if (candidates.length) findings.unshift({ code: 'CLOUDFLARE_WORKER_ROUTE_CONFLICT', confidence: 'SUSPECTED', severity: 'HIGH',
      evidence: ['r2_object', 'cdn_image', 'cloudflare_routes'], configuration: candidates.slice(0, 10),
      next_check: 'Cloudflare > Workers Routes. Verify route precedence, proxy status, actual canary path and matching response headers. Do not remove routes automatically.' })
  }
  for (const [id, value] of Object.entries(deployments)) {
    const state = String(value?.data?.latest_attempt?.state || '').toLowerCase()
    if (['error', 'failed', 'build_failed', 'update_failed', 'canceled', 'cancelled', 'deactivated'].includes(state)) {
      findings.push({ code: 'DEPLOYMENT_ATTEMPT_UNSUCCESSFUL', confidence: 'CONFIRMED_OBSERVATION', severity: 'REVIEW', evidence: [id], next_check: 'Check deployment logs; a previous successful deployment may still serve traffic.' })
    }
  }
  const configRisk = guardStates.some(v => ['DEGRADED','REVIEW'].includes(v?.guard?.status))
  const unverified = [...guardStates, deployments.reader_vercel, deployments.admin_vercel, deployments.render].some(v => v?.status !== 'HEALTHY') || guardStates.some(v => v?.complete !== true || v?.guard?.status === 'UNKNOWN')
  const status = base.status === 'FAILED' ? 'FAILED' : configRisk || findings.some(f => f.code === 'DEPLOYMENT_ATTEMPT_UNSUCCESSFUL') ? 'DEGRADED' : base.status === 'UNKNOWN' ? 'UNKNOWN' : base.status === 'PARTIAL' || unverified ? 'PARTIAL' : 'HEALTHY'
  return { ...base, status, findings, automatic_repair: false }
}
