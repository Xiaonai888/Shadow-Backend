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

export function createSystemUsageReportBundleBuilder({
  normalizeRange, loadHistory, loadIncidents, buildStats, renderers, maxPending = 4,
} = {}) {
  if ([normalizeRange, loadHistory, loadIncidents, buildStats, ...RENDERERS.map(key => renderers?.[key])]
    .some(fn => typeof fn !== 'function') || !Number.isSafeInteger(maxPending) || maxPending < 1) {
    throw new TypeError('Invalid system report bundle configuration.')
  }
  const pending = new Map()
  const loadUsage = range => loadHistory({ from: range.from, to: range.to })
  async function loadContext(range) {
    const [history, incidents] = await Promise.all([
      loadUsage(range), loadIncidents(range.from, range.to),
    ])
    return { range, history, incidents, stats: await buildStats(range, history, incidents) }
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
    if (!Object.hasOwn(FORMATS, kind)) throw new Error('Unsupported report type.')
    const range = normalizeRange(from, to)
    const formats = FORMATS[kind]
    // Usage CSV reads only the existing history API; no incident query or
    // diagnostic aggregation is needed. All other formats retain full evidence.
    const context = kind === 'usage-csv'
      ? { range, history: await loadUsage(range) }
      : await sharedContext(range)
    const bundle = { range }
    for (const format of formats) bundle[format] = await renderers[format](context)
    return bundle
  }
}
