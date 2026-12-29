import { createHash } from 'node:crypto'
import {
  createSystemUsageGroupArchive,
  paginateSystemUsageGroups,
} from './systemUsageGroupedArchive.service.js'
import {
  readSystemUsageArchiveObject,
  writeSystemUsageArchiveObject,
  SYSTEM_USAGE_ARCHIVE_BUCKET,
} from './systemUsageArchiveStorage.service.js'
import {
  getSystemUsageArchiveIndex,
  listSystemUsageArchiveIndex,
  saveSystemUsageArchiveIndex,
} from './systemUsageArchiveIndex.service.js'


// Passive, process-local timing only. Does not emit network requests, timers,
// logs, or persistence writes. These counts are operation invocations, not bills.
const OBSERVED_OPERATION_LIMIT = 16
const observedCostStartedAt = Date.now()
const observedOperationCosts = new Map()

async function observeOperation(label, run) {
  let metric = observedOperationCosts.get(label)
  if (!metric) {
    if (observedOperationCosts.size >= OBSERVED_OPERATION_LIMIT) return run()
    metric = { attempts: 0, successes: 0, errors: 0, in_flight: 0,
      elapsed_ns: 0n, max_ns: 0n, observed_bytes: 0 }
    observedOperationCosts.set(label, metric)
  }
  metric.attempts += 1
  metric.in_flight += 1
  const started = process.hrtime.bigint()
  try {
    const result = await run()
    metric.successes += 1
    return result
  } catch (error) {
    metric.errors += 1
    throw error
  } finally {
    const elapsed = process.hrtime.bigint() - started
    metric.elapsed_ns += elapsed
    if (elapsed > metric.max_ns) metric.max_ns = elapsed
    metric.in_flight -= 1
  }
}

function observeBytes(label, bytes) {
  const metric = observedOperationCosts.get(label)
  if (metric && Number.isSafeInteger(bytes) && bytes >= 0) {
    metric.observed_bytes += bytes
  }
}

export function getSystemUsageArchivePipelineSelfCost() {
  return {
    process_started_at: new Date(observedCostStartedAt).toISOString(),
    measurement: 'operation_wall_time_process_local',
    provider_requests_measured: false,
    billed_cost_measured: false,
    new_timers: 0,
    new_network_requests: 0,
    operations: Object.fromEntries([...observedOperationCosts].map(([name, m]) => [name, {
      attempts: m.attempts,
      successes: m.successes,
      errors: m.errors,
      in_flight: m.in_flight,
      elapsed_ms: Number(m.elapsed_ns) / 1e6,
      max_ms: Number(m.max_ns) / 1e6,
      average_ms: m.attempts ? Number(m.elapsed_ns) / 1e6 / m.attempts : 0,
      observed_bytes: m.observed_bytes,
    }])),
  }
}

function totalsMatch(a, b) {
  const fields = Object.keys(a || {})
  return fields.length === Object.keys(b || {}).length &&
    fields.every((field) => a[field] === b[field])
}

function normalizedRange(from, to) {
  const start = Date.parse(from)
  const end = Date.parse(to)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
    throw new RangeError('Invalid system usage archive window.')
  }
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() }
}

function archiveIdentity({ from, to, sha256, sourceKind }) {
  return createHash('sha256').update(JSON.stringify([from, to, sha256, sourceKind])).digest('hex')
}

async function persistSystemUsageGroupedArchiveImpl({
  rows, from, to, sourceKind = 'observed_aggregates', coverage = {}, client,
} = {}) {
  const range = normalizedRange(from, to)
  if (!sourceKind || typeof sourceKind !== 'string' || sourceKind.length > 80 ||
      !/^[a-z0-9_:-]+$/.test(sourceKind)) {
    throw new TypeError('Invalid archive source kind.')
  }
  if (!coverage || typeof coverage !== 'object' || Array.isArray(coverage)) {
    throw new TypeError('System usage archive coverage must be an object.')
  }

  const { summary, manifest, archive } = createSystemUsageGroupArchive(rows, range)
  observeBytes('persistSystemUsageGroupedArchive', archive.length)
  const archiveKey = archiveIdentity({ ...range, sha256: manifest.sha256, sourceKind })
  const path = `v1/${range.from.slice(0, 10)}/${archiveKey}.json.gz`
  const database = client ? { client } : {}
  await writeSystemUsageArchiveObject({ path, archive, manifest, ...database })

  const entry = await saveSystemUsageArchiveIndex({
    archive_key: archiveKey,
    bucket: SYSTEM_USAGE_ARCHIVE_BUCKET,
    object_path: path,
    window_from: range.from,
    window_to: range.to,
    source_kind: sourceKind,
    source_complete: false,
    source_rows: summary.source_rows,
    group_count: summary.group_count,
    totals: summary.totals,
    coverage: { ...coverage, archival_capture: 'supplied_rows_only', event_level_complete: false },
    manifest,
  }, database)

  return { entry, summary, verified: true }
}

async function readSystemUsageGroupedArchiveImpl({ archiveKey, offset = 0, limit = 50, client } = {}) {
  const database = client ? { client } : {}
  const entry = await getSystemUsageArchiveIndex(archiveKey, database)
  if (!entry) return null
  const { recovered } = await readSystemUsageArchiveObject({
    path: entry.object_path, manifest: entry.manifest, ...database,
  })
  if (entry.bucket !== SYSTEM_USAGE_ARCHIVE_BUCKET ||
      recovered.summary.source_rows !== entry.source_rows ||
      recovered.summary.group_count !== entry.group_count ||
      !totalsMatch(recovered.summary.totals, entry.totals)) {
    throw new Error('System usage archive index totals do not match verified source data.')
  }
  return {
    entry,
    page: paginateSystemUsageGroups(recovered.summary, { offset, limit }),
    verification: { sha256: entry.manifest.sha256, verified: true },
  }
}

async function findSystemUsageGroupedArchivesImpl(options = {}) {
  return listSystemUsageArchiveIndex(options)
}

// Keep the existing public signatures and return values.
export async function persistSystemUsageGroupedArchive(...args) {
  return observeOperation('persistSystemUsageGroupedArchive', () => persistSystemUsageGroupedArchiveImpl(...args))
}

export async function readSystemUsageGroupedArchive(...args) {
  return observeOperation('readSystemUsageGroupedArchive', () => readSystemUsageGroupedArchiveImpl(...args))
}

export async function findSystemUsageGroupedArchives(...args) {
  return observeOperation('findSystemUsageGroupedArchives', () => findSystemUsageGroupedArchivesImpl(...args))
}

