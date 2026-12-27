import { expectedProtection, protectionFinding, protectionRuleCatalog, protectionRuleFor, PROTECTION_RULE_SOURCE } from './protectionReportRules.service.js'

const MINUTE = 60_000
const RETENTION_MINUTES = 60
const MAX_GROUPS_PER_MINUTE = 40
const MAX_PRIORITY_GROUPS_PER_MINUTE = 20
const MAX_REPORT_GROUPS = 500
const CACHE_MS = 15 * MINUTE
const PROBLEMS = new Set(['confirmed_uncredentialed_content','review_content_credential','review_member_gate_success','review_uninspected_success','denied_with_supabase_activity'])
const numeric = value => Number.isFinite(Number(value)) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(Number(value)))) : 0
const empty = () => ({ requests: 0, supabase_calls: 0, response_bytes: 0 })
const add = (a,b) => { for (const key of ['requests','supabase_calls','response_bytes']) a[key] += numeric(b[key]) }
const iso = n => new Date(n).toISOString()
const catalog = protectionRuleCatalog()
const rulesById = new Map(catalog.map(r => [r.id,r]))

// Fixed route labels only; never retain an IP, account ID, token, URL, query,
// request/response body, title, or story payload. This is not a limiter.
export function createProtectionReportMonitor({ clock = Date.now } = {}) {
  const loadedAt = clock()
  const minutes = new Map()
  const cached = new Map()
  function prune(at) {
    const earliest = Math.floor(at / MINUTE) * MINUTE - (RETENTION_MINUTES - 1) * MINUTE
    for (const key of minutes.keys()) if (key < earliest || key > at) minutes.delete(key)
  }

  function observe({ rule, status, auth, payload, memberEnabled, supabaseCalls, responseBytes, closeReason, now = clock() }) {
    if (!rule || !rulesById.has(rule.id) || !Number.isFinite(now)) return
    const stamp = Math.floor(now / MINUTE) * MINUTE
    prune(now)
    let bucket = minutes.get(stamp)
    if (!bucket) { bucket = { rows: new Map(), totals: empty(), byFinding: new Map(), byRoute: new Map(), dropped: 0, incomplete: 0, sampleIncomplete: 0 }; minutes.set(stamp,bucket) }
    if (closeReason !== 'finish') { bucket.incomplete++; return }
    const calls = numeric(supabaseCalls)
    const observed = { requests: 1, supabase_calls: calls, response_bytes: numeric(responseBytes) }
    add(bucket.totals, observed)
    const result = protectionFinding(rule, { status, auth, payload, memberEnabled, supabaseCalls: calls })
    bucket.byFinding.set(result,(bucket.byFinding.get(result) || 0) + 1)
    if (payload === 'list_sample_incomplete') bucket.sampleIncomplete++
    const routeTotal = bucket.byRoute.get(rule.id) || { ...empty(), blocked: 0, rate_limited: 0 }
    add(routeTotal,observed)
    if (['access_denied','denied_with_supabase_activity','rate_limited','locked'].includes(result)) routeTotal.blocked++
    if (result === 'rate_limited') routeTotal.rate_limited++
    bucket.byRoute.set(rule.id,routeTotal)
    const key = [rule.id, result, auth, payload, Boolean(memberEnabled)].join('|')
    let row = bucket.rows.get(key)
    if (!row) {
      if (bucket.rows.size >= MAX_GROUPS_PER_MINUTE + (PROBLEMS.has(result) ? MAX_PRIORITY_GROUPS_PER_MINUTE : 0)) { bucket.dropped++; return }
      row = { rule_id: rule.id, finding: result, auth, payload, member_gate_enabled: Boolean(memberEnabled), ...empty(), first_seen_at: now, last_seen_at: now }
      bucket.rows.set(key,row)
    }
    add(row,observed)
    row.last_seen_at = now
  }

  function snapshot({ minutes: selected = 60, now = clock(), diagnosticEnabled = true, memberEnabled = false, passive, optimization } = {}) {
    if (![15,60].includes(selected)) throw new RangeError('Unsupported report range')
    // Historical reads must not prune newer buckets.
    const from = Math.floor(now / MINUTE) * MINUTE - (selected - 1) * MINUTE
    const totals = empty()
    const groups = new Map()
    let dropped = 0, incomplete = 0, windowsObserved = 0, sampleIncomplete = 0
    const findingTotals = new Map(), perRoute = new Map()
    for (const [stamp, bucket] of minutes) {
      if (stamp < from || stamp > now) continue
      windowsObserved++
      add(totals,bucket.totals); dropped += bucket.dropped; incomplete += bucket.incomplete; sampleIncomplete += bucket.sampleIncomplete
      for (const [finding,n] of bucket.byFinding) findingTotals.set(finding,(findingTotals.get(finding) || 0) + n)
      for (const [id,row] of bucket.byRoute) {
        const total = perRoute.get(id) || { ...empty(), blocked:0, rate_limited:0 }
        add(total,row); total.blocked += row.blocked; total.rate_limited += row.rate_limited
        perRoute.set(id,total)
      }
      for (const [key,row] of bucket.rows) {
        const prev = groups.get(key)
        if (!prev) groups.set(key,{ ...row })
        else { add(prev,row); prev.first_seen_at = Math.min(prev.first_seen_at,row.first_seen_at); prev.last_seen_at = Math.max(prev.last_seen_at,row.last_seen_at) }
      }
    }
    const all = [...groups.values()]
    const findings = all.filter(row => PROBLEMS.has(row.finding)).sort((a,b) =>
      Number(b.finding === 'confirmed_uncredentialed_content') - Number(a.finding === 'confirmed_uncredentialed_content') ||
      b.supabase_calls - a.supabase_calls || b.requests - a.requests)
    const count = condition => [...findingTotals].filter(([finding])=>condition({finding})).reduce((sum,[,n])=>sum+n,0)
    const rows = findings.slice(0,MAX_REPORT_GROUPS).map(row => {
      const rule = rulesById.get(row.rule_id)
      return { ...row, section: rule.section, route: rule.route, expected: expectedProtection(rule,row.member_gate_enabled),
        configured_limit_source: rule.limit, source_file: rule.source, classification: row.finding === 'confirmed_uncredentialed_content' ? 'confirmed' : 'review',
        first_seen_at: iso(row.first_seen_at), last_seen_at: iso(row.last_seen_at) }
    })
    const routeTotals = catalog.map(rule => {
      const total = perRoute.get(rule.id) || { ...empty(), blocked: 0, rate_limited: 0 }
      return { route: rule.route, section: rule.section, expected: expectedProtection(rule,memberEnabled), source_file: rule.source, configured_limit_source: rule.limit, ...total,
        coverage: total.requests ? 'observed' : 'no_requests_observed' }
    })
    // Reuse the existing resource monitors; whitelist labels and numeric fields.
    // These are separate, possibly overlapping signals; never add their totals
    // to the protection observer's request count.
    const existingSignals = new Map()
    for (const row of passive?.rows || []) {
      const rule = protectionRuleFor('GET', String(row.route || '').replace(/^GET /,''))
      if (!String(row.route || '').startsWith('GET ') || !rule) continue
      const s = existingSignals.get(rule.id) || { route:rule.route, rapid_repeat_requests:0, repeated_signatures:0, repeat_supabase_calls:0, repeat_response_bytes:0, cache_hits:0, cache_misses:0 }
      s.rapid_repeat_requests += numeric(row.rapid_repeat_requests)
      existingSignals.set(rule.id,s)
    }
    for (const row of optimization?.rows || []) {
      if (row.kind !== 'HTTP' || !String(row.route || '').startsWith('GET ')) continue
      const rule = protectionRuleFor('GET',String(row.route).slice(4))
      if (!rule) continue
      const s = existingSignals.get(rule.id) || { route:rule.route, rapid_repeat_requests:0, repeated_signatures:0, repeat_supabase_calls:0, repeat_response_bytes:0, cache_hits:0, cache_misses:0 }
      for (const key of ['repeated_signatures','repeat_supabase_calls','repeat_response_bytes','cache_hits','cache_misses']) s[key] += numeric(row[key])
      existingSignals.set(rule.id,s)
    }
    return {
      schema_version: 1, title: 'Shadow — Protection Report', mode: 'passive_review_only',
      generated_at: iso(now), from: iso(from), to: iso(now), window_minutes: selected,
      summary: { ...totals, confirmed_content_responses: count(r=>r.finding==='confirmed_uncredentialed_content'),
        review_responses: count(r=>PROBLEMS.has(r.finding) && r.finding!=='confirmed_uncredentialed_content'),
        blocked_responses: count(r=>['access_denied','denied_with_supabase_activity','rate_limited','locked'].includes(r.finding)),
        rate_limited_responses: count(r=>r.finding==='rate_limited'), finding_groups: findings.length },
      findings: rows, routes: routeTotals, existing_request_signals: [...existingSignals.values()],
      coverage: { diagnostic_enabled: diagnosticEnabled, member_gate_enabled: memberEnabled, member_policy_source: PROTECTION_RULE_SOURCE,
        monitor_loaded_at: iso(loadedAt), persistence: 'single_process_memory_only', retention_minutes: RETENTION_MINUTES,
        window_coverage: !diagnosticEnabled ? 'disabled' : !windowsObserved ? 'no_observations' : loadedAt > from || dropped || incomplete || sampleIncomplete || findings.length > rows.length ? 'partial' : 'observed_backend_scope_only',
        windows_observed: windowsObserved, dropped_group_observations: dropped, incomplete_requests: incomplete, list_samples_incomplete: sampleIncomplete, detail_capped: findings.length > rows.length,
        existing_passive_detail_capped: Boolean(passive?.detail_capped), existing_optimization_detail_capped: Boolean(optimization?.detail_capped),
        existing_passive_available: Boolean(passive), existing_optimization_available: Boolean(optimization),
        notes: [
          'Only selected backend GET routes and completed responses. CDN/R2, direct Supabase, browser caches and other instances are not observed.',
          'Confirmed means a nonempty episode content/pages field was observed without a reader credential; it does not measure readable text or prove a bot.',
          'JWT-only means a signed reader credential, not independently verified device/session/account status.',
          '401/403 with observed Supabase activity and repeated/cache evidence are review signals, not proof of waste. Configured limits are source-code descriptions, not live verification; 429 counts do not prove limit effectiveness.',
          'Response bytes and Supabase calls are diagnostic observations, not provider-billed usage. Existing evidence is sampled/capped and can overlap; do not sum sources.',
          'Minute buckets include the current partial minute; reused optimization evidence uses overlapping 15-minute buckets. List payload inspection is limited to 32 entries. Zero findings does not prove safety.',
        ] },
    }
  }

  function report(selected, options = {}) {
    if (![15,60].includes(selected)) throw new RangeError('Unsupported report range')
    const now = clock()
    const cacheKey = selected + '|' + Boolean(options.diagnosticEnabled) + '|' + Boolean(options.memberEnabled)
    const item = cached.get(cacheKey)
    if (item && now >= item.at && now - item.at < CACHE_MS) return item.value
    const sources = options.readExisting?.(now, selected) || {}
    const value = snapshot({ ...sources, ...options, minutes: selected, now })
    if (cached.size >= 8) cached.delete(cached.keys().next().value)
    cached.set(cacheKey,{ at: now, value })
    return value
  }
  return { observe, snapshot, report }
}

const monitor = createProtectionReportMonitor()
export const observeProtectionReport = monitor.observe
export const getProtectionReport = monitor.report

export function getClosedProtectionReport({from,to}) {
  const start=Date.parse(from), end=Date.parse(to)
  if (!Number.isFinite(start)||end-start!==15*MINUTE||start%(15*MINUTE)!==0||end>Date.now()) throw new RangeError('Invalid closed window')
  return monitor.snapshot({minutes:15,now:end-1,diagnosticEnabled:String(process.env.TRAFFIC_DIAGNOSTIC_ENABLED ?? 'true').trim().toLowerCase()!=='false',memberEnabled:process.env.SHADOW_MEMBER_CONTENT_PROTECTION_ENABLED==='true'})
}
