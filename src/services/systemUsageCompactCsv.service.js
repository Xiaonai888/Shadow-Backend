// Compact usage export; unknown measurements remain blank, not zero.
// The first seven columns preserve the existing CSV contract. Coverage columns
// are appended for consumers that need to distinguish partial observations.
const fields = ['started_at', 'ended_at', 'source', 'requests', 'bytes', 'mb', 'errors', 'observed_minutes', 'expected_minutes', 'partial']
const cell = value => `"${String(value ?? '').replaceAll('"', '""')}"`
const metric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

export function renderSystemUsageCompactCsv(history) {
  if (history?.view !== 'summary' || !Array.isArray(history.series)) {
    throw new Error('Compact usage CSV requires verified summary history.')
  }
  return [fields.map(cell).join(','), ...history.series.map(row => [
    row.started_at, row.ended_at, row.source,
    metric(row.count), metric(row.bytes), metric(row.mb), metric(row.errors),
    metric(row.observed_minutes), metric(row.expected_minutes),
    typeof row.partial === 'boolean' ? row.partial : null,
  ].map(cell).join(','))].join('\n')
}

export async function buildSystemUsageCompactCsvBundle({ from, to, normalizeRange, loadSummary } = {}) {
  if (typeof normalizeRange !== 'function' || typeof loadSummary !== 'function') {
    throw new TypeError('Compact usage CSV dependencies required.')
  }
  const range = normalizeRange(from, to)
  // Use the same exact effective range as the existing report filename and
  // summary Dashboard; no full history or incidents are loaded here.
  const history = await loadSummary({ from: range.from, to: range.to })
  if (Date.parse(history?.range?.requested_from) !== Date.parse(range.from) ||
      Date.parse(history?.range?.effective_to) !== Date.parse(range.to)) {
    throw new Error('Compact usage CSV history range mismatch.')
  }
  return { range, csv: renderSystemUsageCompactCsv(history) }
}
