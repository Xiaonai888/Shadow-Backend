import { createHash } from 'node:crypto'

export const SYSTEM_USAGE_COUNTER_FIELDS = Object.freeze([
  'count', 'bytes', 'errors', 'requests', 'attempts', 'successes',
  'failures', 'ingress_bytes', 'egress_bytes', 'object_bytes',
])

const DAY_MS = 86_400_000
const KH_OFFSET_MS = 25_200_000
const BREAKDOWN_KEYS = ['provider', 'service_id', 'kind', 'dependency', 'feature']

export function systemUsageCambodiaDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new RangeError('Invalid Cambodia summary date.')
  }
  const local = Date.parse(`${day}T00:00:00.000Z`)
  if (!Number.isFinite(local) || new Date(local).toISOString().slice(0, 10) !== day) {
    throw new RangeError('Invalid Cambodia calendar day.')
  }
  const start = local - KH_OFFSET_MS
  return { day, from: new Date(start).toISOString(), to: new Date(start + DAY_MS).toISOString() }
}

function addCounter(a, b, field) {
  if (b === null || b === undefined) return a
  if (!Number.isSafeInteger(b) || b < 0) throw new RangeError(`Invalid usage counter: ${field}`)
  const value = (a ?? 0) + b
  if (!Number.isSafeInteger(value)) throw new RangeError(`Usage counter overflow: ${field}`)
  return value
}

function emptyCounters() {
  return Object.fromEntries(SYSTEM_USAGE_COUNTER_FIELDS.map((field) => [field, null]))
}

function mergeCounters(to, from) {
  for (const field of SYSTEM_USAGE_COUNTER_FIELDS) {
    to[field] = addCounter(to[field], from?.[field], field)
  }
  return to
}

function sameCounters(a, b) {
  return SYSTEM_USAGE_COUNTER_FIELDS.every((field) => (a?.[field] ?? null) === (b?.[field] ?? null))
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function stringDimension(value) {
  return value === undefined || value === null ? '' : String(value)
}

export function buildSystemUsageDailySummary({ day, sourceKind = 'observed_aggregates', archives } = {}) {
  const period = systemUsageCambodiaDay(day)
  if (!/^[a-z0-9_:-]{1,80}$/.test(sourceKind)) throw new TypeError('Invalid summary source kind.')
  if (!Array.isArray(archives) || archives.length === 0 || archives.length > 512) {
    throw new RangeError('Daily summary requires between 1 and 512 verified archives.')
  }

  const ordered = [...archives].sort((a, b) =>
    String(a?.entry?.window_from).localeCompare(String(b?.entry?.window_from)) ||
    String(a?.entry?.archive_key).localeCompare(String(b?.entry?.archive_key)))
  const seenKeys = new Set()
  const groups = new Map()
  const totals = emptyCounters()
  let sourceRows = 0
  let groupRows = 0
  let measuredMs = 0
  let previousEnd = Date.parse(period.from)
  let fullSourceCoverage = true
  const archiveKeys = []

  for (const item of ordered) {
    const entry = item?.entry
    const recovered = item?.recovered
    const summary = recovered?.summary
    if (!entry || !summary?.complete_group_list || !Array.isArray(summary.groups) ||
        entry.source_kind !== sourceKind || !/^[0-9a-f]{64}$/.test(String(entry.archive_key))) {
      throw new Error('Daily summary requires valid, fully verified source archives.')
    }
    if (seenKeys.has(entry.archive_key)) throw new Error('Duplicate archive in daily summary.')
    seenKeys.add(entry.archive_key)
    const start = Date.parse(entry.window_from)
    const end = Date.parse(entry.window_to)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < Date.parse(period.from) ||
        end > Date.parse(period.to) || start >= end) {
      throw new RangeError('Archive crosses the Cambodia date boundary; split it before summarizing.')
    }
    if (start < previousEnd) throw new Error('Overlapping archive windows could double-count usage.')
    previousEnd = end
    measuredMs += end - start
    if (entry.source_rows !== summary.source_rows || entry.group_count !== summary.group_count ||
        entry.manifest?.sha256 !== recovered?.manifest_sha256 || !sameCounters(entry.totals, summary.totals)) {
      throw new Error('Archive index totals or verification digest do not match source content.')
    }
    archiveKeys.push(entry.archive_key)
    sourceRows = addCounter(sourceRows, summary.source_rows, 'source_rows')
    groupRows = addCounter(groupRows, summary.group_count, 'group_count')
    mergeCounters(totals, summary.totals)
    fullSourceCoverage = fullSourceCoverage && entry.source_complete === true &&
      entry.coverage?.event_level_complete === true

    for (const group of summary.groups) {
      const dimensions = Object.fromEntries(BREAKDOWN_KEYS.map((field) =>
        [field, stringDimension(group.dimensions?.[field])]))
      const key = JSON.stringify(dimensions)
      const current = groups.get(key) || { dimensions, counters: emptyCounters() }
      mergeCounters(current.counters, group.counters)
      groups.set(key, current)
    }
  }

  const checkTotals = emptyCounters()
  for (const group of groups.values()) mergeCounters(checkTotals, group.counters)
  if (!sameCounters(totals, checkTotals)) throw new Error('Daily grouped counters did not reconcile.')

  const breakdown = [...groups.values()].sort((a, b) =>
    (b.counters.bytes ?? 0) - (a.counters.bytes ?? 0) ||
    (b.counters.errors ?? 0) - (a.counters.errors ?? 0) ||
    JSON.stringify(a.dimensions).localeCompare(JSON.stringify(b.dimensions)))
  const coverage = {
    archived_windows: archiveKeys.length,
    archived_group_rows: groupRows,
    observed_window_seconds: Math.floor(measuredMs / 1000),
    expected_window_seconds: 86_400,
    full_day_windows: measuredMs === DAY_MS,
    event_level_complete: fullSourceCoverage && measuredMs === DAY_MS,
    status: fullSourceCoverage && measuredMs === DAY_MS ? 'complete' : 'partial',
    archive_validation: 'sha256_verified',
    counter_reconciliation: 'verified',
    provider_billing_verified: false,
  }
  const archiveSetSha256 = sha256(archiveKeys)
  const payload = {
    summary_date: day,
    source_kind: sourceKind,
    archive_set_sha256: archiveSetSha256,
    archive_keys: archiveKeys,
    source_rows: sourceRows,
    group_count: groups.size,
    totals,
    breakdown,
    coverage,
  }
  return { ...payload, summary_sha256: sha256(payload) }
}

// Reconstruct the original canonical payload using immutable index metadata
// and already verified breakdowns. JSONB may reorder object keys, so do not
// hash the raw database response. This helper never claims to verify a new
// object; new objects must first pass buildSystemUsageDailySummary.
function summaryFromVerifiedParts({ day, sourceKind, entries, breakdowns }) {
  const period = systemUsageCambodiaDay(day)
  if (!Array.isArray(entries) || !entries.length || entries.length > 512) {
    throw new RangeError('Invalid verified daily archive set.')
  }
  const ordered = [...entries].sort((a, b) =>
    String(a.window_from).localeCompare(String(b.window_from)) ||
    String(a.archive_key).localeCompare(String(b.archive_key)))
  const keys = new Set(), groups = new Map(), totals = emptyCounters()
  let sourceRows = 0, groupRows = 0, measuredMs = 0
  let previousEnd = Date.parse(period.from), fullSourceCoverage = true
  for (const entry of ordered) {
    const start = Date.parse(entry.window_from), end = Date.parse(entry.window_to)
    if (entry.source_kind !== sourceKind || !/^[0-9a-f]{64}$/.test(String(entry.archive_key)) ||
        keys.has(entry.archive_key) || !Number.isFinite(start) || !Number.isFinite(end) ||
        start < previousEnd || end > Date.parse(period.to) || start >= end ||
        !Number.isSafeInteger(entry.source_rows) || entry.source_rows < 0 ||
        !Number.isSafeInteger(entry.group_count) || entry.group_count < 0 ||
        !entry.totals || typeof entry.totals !== 'object' ||
        !/^[0-9a-f]{64}$/.test(String(entry.manifest?.sha256))) {
      throw new Error('Invalid or overlapping verified daily archive index.')
    }
    keys.add(entry.archive_key)
    previousEnd = end
    measuredMs += end - start
    sourceRows = addCounter(sourceRows, entry.source_rows, 'source_rows')
    groupRows = addCounter(groupRows, entry.group_count, 'group_count')
    mergeCounters(totals, entry.totals)
    fullSourceCoverage = fullSourceCoverage && entry.source_complete === true &&
      entry.coverage?.event_level_complete === true
  }
  for (const part of breakdowns) {
    if (!Array.isArray(part)) throw new Error('Invalid saved daily breakdown.')
    const seen = new Set()
    for (const row of part) {
      if (!row?.dimensions || !row?.counters) throw new Error('Invalid saved daily breakdown row.')
      const dimensions = Object.fromEntries(BREAKDOWN_KEYS.map(field =>
        [field, stringDimension(row.dimensions[field])]))
      const key = JSON.stringify(dimensions)
      if (seen.has(key)) throw new Error('Duplicate saved daily breakdown group.')
      seen.add(key)
      const current = groups.get(key) || { dimensions, counters: emptyCounters() }
      mergeCounters(current.counters, row.counters)
      groups.set(key, current)
    }
  }
  const checkTotals = emptyCounters()
  for (const group of groups.values()) mergeCounters(checkTotals, group.counters)
  if (!sameCounters(totals, checkTotals)) throw new Error('Incremental daily grouped counters did not reconcile.')
  const breakdown = [...groups.values()].sort((a, b) =>
    (b.counters.bytes ?? 0) - (a.counters.bytes ?? 0) ||
    (b.counters.errors ?? 0) - (a.counters.errors ?? 0) ||
    JSON.stringify(a.dimensions).localeCompare(JSON.stringify(b.dimensions)))
  const archiveKeys = [...keys]
  const coverage = {
    archived_windows: archiveKeys.length,
    archived_group_rows: groupRows,
    observed_window_seconds: Math.floor(measuredMs / 1000),
    expected_window_seconds: 86_400,
    full_day_windows: measuredMs === DAY_MS,
    event_level_complete: fullSourceCoverage && measuredMs === DAY_MS,
    status: fullSourceCoverage && measuredMs === DAY_MS ? 'complete' : 'partial',
    archive_validation: 'sha256_verified',
    counter_reconciliation: 'verified',
    provider_billing_verified: false,
  }
  const payload = {
    summary_date: day, source_kind: sourceKind,
    archive_set_sha256: sha256(archiveKeys), archive_keys: archiveKeys,
    source_rows: sourceRows, group_count: groups.size,
    totals, breakdown, coverage,
  }
  return { ...payload, summary_sha256: sha256(payload) }
}

// Pure, restart-safe append. Verify the saved aggregate against its canonical
// digest and the current index before reusing it. Reconstruct coverage using
// ALL index windows, including gaps filled by late arrivals. Never sum an
// archive twice or rewrite a summary if a previously verified key disappeared.
export function appendSystemUsageDailySummary({ day, sourceKind = 'observed_aggregates', prior, entries, archives } = {}) {
  if (!prior || prior.summary_date !== day || prior.source_kind !== sourceKind ||
      !Array.isArray(prior.archive_keys) || !prior.archive_keys.length ||
      new Set(prior.archive_keys).size !== prior.archive_keys.length ||
      !Array.isArray(entries) || entries.length > 512 || !Array.isArray(archives) || !archives.length) {
    throw new Error('Invalid prior or incremental daily summary input.')
  }
  const priorKeys = new Set(prior.archive_keys)
  const oldEntries = entries.filter(entry => priorKeys.has(entry.archive_key))
  const newEntries = entries.filter(entry => !priorKeys.has(entry.archive_key))
  if (oldEntries.length !== priorKeys.size || newEntries.length !== archives.length) {
    throw new Error('Incremental daily archive set is missing or inconsistent.')
  }
  const old = summaryFromVerifiedParts({ day, sourceKind, entries: oldEntries, breakdowns: [prior.breakdown] })
  if (old.summary_sha256 !== prior.summary_sha256 || old.archive_set_sha256 !== prior.archive_set_sha256 ||
      old.source_rows !== prior.source_rows || old.group_count !== prior.group_count ||
      !sameCounters(old.totals, prior.totals) ||
      old.archive_keys.some((key, i) => key !== prior.archive_keys[i]) ||
      Object.keys(old.coverage).some(key => old.coverage[key] !== prior.coverage?.[key])) {
    throw new Error('Saved daily summary failed incremental reconciliation; explicit review required.')
  }
  const delta = buildSystemUsageDailySummary({ day, sourceKind, archives })
  const verifiedDelta = summaryFromVerifiedParts({ day, sourceKind, entries: newEntries, breakdowns: [delta.breakdown] })
  if (verifiedDelta.summary_sha256 !== delta.summary_sha256 ||
      verifiedDelta.archive_set_sha256 !== delta.archive_set_sha256) {
    throw new Error('New archive index and verified incremental data do not match.')
  }
  return summaryFromVerifiedParts({ day, sourceKind, entries, breakdowns: [old.breakdown, delta.breakdown] })
}
