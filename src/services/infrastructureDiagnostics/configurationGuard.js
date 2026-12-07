// Owner's observed post-incident baseline (2026-12-06). Drift is a review signal, not proof of outage.
export const EXPECTED_ROUTES = Object.freeze({
  'www.shadowerabook.site/story-preview/*': 'shadow-story-seo',
  'www.shadowerabook.site/sitemap-stories*': 'shadow-story-seo',
  'www.shadowerabook.site/api/reader-network-ticket': 'shadow-reader-network',
  'www.shadowerabook.site/character-media/*': 'shadow-character-media',
  'www.shadowerabook.site/character-preview/*': 'shadow-character-seo',
})
export const EXPECTED_DNS = Object.freeze({
  'www.shadowerabook.site': { target: '2a142f1406dd2e1b.vercel-dns-017.com', proxied: true },
  'shadowerabook.site': { target: '2a142f1406dd2e1b.vercel-dns-017.com', proxied: false },
  'admin.shadowerabook.site': { target: 'ff7dcaf657533b8d.vercel-dns-017.com', proxied: false },
  'chat.shadowerabook.site': { proxied: false },
  'cdn.shadowerabook.site': { proxied: true },
})
const knownHosts = Object.keys(EXPECTED_DNS)
const normalize = s => String(s || '').toLowerCase().replace(/\.$/, '')
function parse(pattern) {
  const m = /^(?:(https?):\/\/)?([^/]+)(\/.*)?$/.exec(pattern)
  if (!m || /[?#]/.test(pattern)) return null
  const host = m[2].toLowerCase(), path = m[3] || '/'
  if (!/^\*?\.?[a-z0-9.-]+$/.test(host) || !/^\/[\x21-\x7e]*$/.test(path) || /\*/.test(path.slice(0,-1))) return null
  return { scheme: m[1] || null, host, path }
}
function hostMatches(pattern, host) { return pattern.startsWith('*') ? host.endsWith(pattern.slice(1)) : pattern === host }
const summary = findings => ({ status: findings.some(f => f.severity === 'HIGH') ? 'DEGRADED' : findings.length ? 'REVIEW' : 'HEALTHY', findings })
export function inspectWorkerRoutes(routes, { complete = true } = {}) {
  if (!Array.isArray(routes)) return { status: 'UNKNOWN', findings: [] }
  const findings = [], seen = new Set()
  for (const route of routes) {
    const { pattern, script } = route
    if (typeof pattern !== 'string') continue
    const parsed = parse(pattern)
    if (!parsed) { findings.push({ code: 'UNRECOGNIZED_ROUTE_PATTERN', severity: 'REVIEW', pattern }); continue }
    const canonical = parsed.host + parsed.path
    if (!parsed.scheme && Object.hasOwn(EXPECTED_ROUTES, canonical) && EXPECTED_ROUTES[canonical] === script) { seen.add(canonical); continue }
    if (!script) {
      findings.push({ code: 'WORKER_EXCLUSION_REVIEW', severity: 'REVIEW', pattern }); continue
    }
    const affected = knownHosts.filter(host => hostMatches(parsed.host, host))
    const broad = parsed.host.startsWith('*') || parsed.path === '/*'
    const protectedHost = affected.some(host => host !== 'www.shadowerabook.site')
    findings.push({ code: broad && affected.length ? 'BROAD_WORKER_ROUTE' : protectedHost ? 'PROTECTED_HOST_ROUTE' : 'UNEXPECTED_WORKER_ROUTE', severity: broad && affected.length || protectedHost ? 'HIGH' : 'REVIEW', pattern, script, potential_hosts: affected, next_check: 'Cloudflare > Workers Routes; verify proxy, path and route precedence before changing anything.' })
  }
  if (complete) for (const [pattern, script] of Object.entries(EXPECTED_ROUTES)) if (!seen.has(pattern)) findings.push({ code: 'EXPECTED_ROUTE_NOT_VERIFIED', severity: 'REVIEW', pattern, script })
  const result = summary(findings)
  return { ...result, status: !complete && !findings.length ? 'UNKNOWN' : result.status, complete }
}
export function inspectDnsRecords(records, { complete = true } = {}) {
  if (!Array.isArray(records)) return { status: 'UNKNOWN', findings: [] }
  const findings = []; let verified = 0
  for (const [host, expected] of Object.entries(EXPECTED_DNS)) {
    const matches = records.filter(r => normalize(r.name) === host && ['A','AAAA','CNAME','R2'].includes(r.type))
    if (!matches.length) {
      if (complete) findings.push({ code: host.startsWith('cdn.') ? 'R2_CUSTOM_DOMAIN_NOT_VERIFIED_BY_DNS_API' : 'DNS_RECORD_NOT_VERIFIED', severity: 'REVIEW', host }); continue
    }
    if (typeof matches[0].proxied !== 'boolean' || matches.length !== 1) { findings.push({ code: 'DNS_RECORD_AMBIGUOUS', severity: 'REVIEW', host }); continue }
    const actual = matches[0]; verified++
    if (actual.proxied !== expected.proxied) findings.push({ code: 'DNS_PROXY_DRIFT', severity: host.startsWith('www.') || host.startsWith('cdn.') ? 'HIGH' : 'REVIEW', host, expected: expected.proxied, actual: actual.proxied })
    if (expected.target && (actual.type !== 'CNAME' || normalize(actual.content) !== expected.target)) findings.push({ code: 'DNS_TARGET_DRIFT', severity: 'REVIEW', host, expected: expected.target, actual: actual.content, actual_type: actual.type })
  }
  const result = summary(findings)
  return { ...result, status: !complete && !findings.length ? 'UNKNOWN' : result.status, complete, verified_hosts: verified }
}
