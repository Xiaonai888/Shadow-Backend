// Only prepare the requested report formats. Share identical in-flight
// diagnostic work, but never retain incidents or reports after completion.
const FORMATS = Object.freeze({
  'summary-md': ['summaryMd'],
  'summary-pdf': ['summaryMd'],
  'usage-csv': ['csv'],
  'problems-md': ['problemsMd'],
  'problems-pdf': ['problemsMd'],
  'evidence-json': ['json'],
  'full-zip': ['summaryMd', 'problemsMd', 'csv', 'breakdownCsv', 'json'],
})
const RENDERERS = ['summaryMd', 'problemsMd', 'csv', 'breakdownCsv', 'json']


// Passive process-local report measurements, with bounded metric names.
const reportCostSince = Date.now()
const reportCost = new Map()
async function measureReportPart(name, operation) {
  let item = reportCost.get(name)
  if (!item) {
    if (reportCost.size >= 24) return operation()
    item = { calls: 0, success: 0, errors: 0, in_flight: 0, ns: 0n, max_ns: 0n }
    reportCost.set(name, item)
  }
  item.calls += 1
  item.in_flight += 1
  const start = process.hrtime.bigint()
  try {
    const result = await operation()
    item.success += 1
    return result
  } catch (error) {
    item.errors += 1
    throw error
  } finally {
    const ns = process.hrtime.bigint() - start
    item.ns += ns
    if (ns > item.max_ns) item.max_ns = ns
    item.in_flight -= 1
  }
}
export function getSystemUsageReportBundleSelfCost() {
  return {
    process_started_at: new Date(reportCostSince).toISOString(),
    measurement: 'wall_time_process_local',
    provider_requests_measured: false,
    new_network_requests: 0,
    new_timers: 0,
    operations: Object.fromEntries([...reportCost].map(([name, m]) => [name, {
      calls: m.calls, success: m.success, errors: m.errors,
      in_flight: m.in_flight, total_ms: Number(m.ns) / 1e6,
      max_ms: Number(m.max_ns) / 1e6,
    }])),
  }
}

export function createSystemUsageReportBundleBuilder({
  normalizeRange, loadHistory, loadIncidents, buildStats, renderers, maxPending = 4,
} = {}) {
  if ([normalizeRange, loadHistory, loadIncidents, buildStats, ...RENDERERS.map(key => renderers?.[key])]
    .some(fn => typeof fn !== 'function') || !Number.isSafeInteger(maxPending) || maxPending < 1) {
    throw new TypeError('Invalid system report bundle configuration.')
  }
  const pending = new Map()
  const loadUsage = range => measureReportPart('load_history', () => loadHistory({ from: range.from, to: range.to }))
  async function loadContext(range) {
    const [history, incidents] = await Promise.all([
      loadUsage(range), measureReportPart('load_incidents', () => loadIncidents(range.from, range.to)),
    ])
    return { range, history, incidents, stats: await measureReportPart('build_stats', () => buildStats(range, history, incidents)) }
  }
  async function sharedContext(range) {
    const key = JSON.stringify([range.from, range.to, range.requested_to])
    if (pending.has(key)) return pending.get(key)
    // A limit on retained in-flight keys is not a global concurrency limit.
    // Overflow preserves the existing report behavior instead of rejecting it.
    if (pending.size >= maxPending) return loadContext(range)
    const job = Promise.resolve().then(() => loadContext(range))
    pending.set(key, job)
    try { return await job }
    finally { if (pending.get(key) === job) pending.delete(key) }
  }
  return async function buildReportBundle(from, to, kind) {
    return measureReportPart('bundle', async () => {
    if (!Object.hasOwn(FORMATS, kind)) throw new Error('Unsupported report type.')
    const range = normalizeRange(from, to)
    const formats = FORMATS[kind]
    // Usage CSV reads only the existing history API; no incident query or
    // diagnostic aggregation is needed. All other formats retain full evidence.
    const context = kind === 'usage-csv'
      ? { range, history: await loadUsage(range) }
      : await sharedContext(range)
    const bundle = { range }
    for (const format of formats) bundle[format] = await measureReportPart(`render_${format}`, () => renderers[format](context))
    return bundle
    })
  }
}
