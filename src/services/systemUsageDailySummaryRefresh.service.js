import { createHash } from 'node:crypto'
import { supabase } from '../config/supabase.js'
import { systemUsageCambodiaDay, buildSystemUsageDailySummary, appendSystemUsageDailySummary } from './systemUsageDailySummaryBuilder.service.js'
import { listSystemUsageArchiveIndex } from './systemUsageArchiveIndex.service.js'
import { readSystemUsageArchiveObject } from './systemUsageArchiveStorage.service.js'
import { readSystemUsageDailySummaryIdentity, readSystemUsageDailySummary, saveSystemUsageDailySummary } from './systemUsageDailySummaryStore.service.js'

export async function refreshSystemUsageDailySummary({
  day, sourceKind = 'observed_aggregates', client = supabase, maxArchiveReads = 512,
} = {}, dependencies = {}) {
  if (!Number.isSafeInteger(maxArchiveReads) || maxArchiveReads < 1 || maxArchiveReads > 512) {
    throw new RangeError('Invalid daily usage archive read budget.')
  }
  const period = systemUsageCambodiaDay(day)
  if (typeof sourceKind !== 'string' || !/^[a-z0-9_:-]{1,80}$/.test(sourceKind)) {
    throw new TypeError('Invalid summary source kind.')
  }
  const list = dependencies.listArchives || listSystemUsageArchiveIndex
  const read = dependencies.readArchive || readSystemUsageArchiveObject
  const save = dependencies.saveSummary || saveSystemUsageDailySummary
  const readIdentity = dependencies.readSummaryIdentity || readSystemUsageDailySummaryIdentity
  const readSummary = dependencies.readSummary || readSystemUsageDailySummary
  const selected = []
  let offset = 0
  let expectedCount = null
  let scanned = 0

  while (true) {
    const page = await list({ from: period.from, to: period.to, offset, limit: 100, client })
    if (!Array.isArray(page?.rows) || !Number.isSafeInteger(page.total_archives) || page.total_archives < 0 ||
        page.total_archives > 10_000 || page.rows.length > 100) {
      throw new Error('Archive index returned incomplete or invalid pagination metadata.')
    }
    if (expectedCount === null) expectedCount = page.total_archives
    if (page.total_archives !== expectedCount) {
      throw new Error('Archive index changed during pagination; retry later.')
    }
    scanned += page.rows.length
    if (scanned > expectedCount) throw new Error('Archive index count mismatch.')
    for (const entry of page.rows) {
      if (entry.source_kind === sourceKind) selected.push(entry)
    }
    if (page.next_offset === null || page.next_offset === undefined) {
      if (scanned !== expectedCount) throw new Error('Archive index pagination is incomplete.')
      break
    }
    if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset ||
        page.next_offset !== scanned || page.next_offset > 10_000 || selected.length > 512) {
      throw new Error('Archive index pagination limit exceeded.')
    }
    offset = page.next_offset
  }

  if (selected.length === 0) {
    return { status: 'missing', day, source_kind: sourceKind, archived_windows: 0 }
  }
  if (selected.length > 512) throw new RangeError('Daily usage archive limit exceeded.')

  // Match the existing builder's canonical order exactly. Validate the time
  // windows before trusting an unchanged identity; an overlap must never be
  // silently accepted as a successful refresh.
  selected.sort((a, b) => String(a.window_from).localeCompare(String(b.window_from)) ||
    String(a.archive_key).localeCompare(String(b.archive_key)))
  const keys = new Set()
  let previousEnd = Date.parse(period.from)
  for (const entry of selected) {
    const start = Date.parse(entry.window_from)
    const end = Date.parse(entry.window_to)
    if (!/^[0-9a-f]{64}$/.test(String(entry.archive_key)) || keys.has(entry.archive_key) ||
        !Number.isFinite(start) || !Number.isFinite(end) || start < previousEnd ||
        end > Date.parse(period.to) || end <= start) {
      throw new Error('Invalid, duplicate or overlapping daily usage archive index.')
    }
    keys.add(entry.archive_key)
    previousEnd = end
  }
  const archiveKeys = [...keys]
  const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex')
  const archiveSetSha256 = digest(archiveKeys)
  const prior = await readIdentity({ day, sourceKind, client })
  if (prior) {
    const priorKeys = prior.archive_keys
    if (prior.summary_date !== day || prior.source_kind !== sourceKind ||
        !Array.isArray(priorKeys) || !priorKeys.length || priorKeys.length > 512 ||
        new Set(priorKeys).size !== priorKeys.length ||
        priorKeys.some(key => !/^[0-9a-f]{64}$/.test(String(key))) ||
        digest(priorKeys) !== prior.archive_set_sha256 ||
        !/^[0-9a-f]{64}$/.test(String(prior.summary_sha256)) ||
        prior.coverage?.archive_validation !== 'sha256_verified' ||
        prior.coverage?.counter_reconciliation !== 'verified') {
      throw new Error('Saved daily summary identity is invalid; explicit review required.')
    }
    if (priorKeys.some(key => !keys.has(key))) {
      throw new Error('Previously verified archive keys are missing; preserve saved daily summary.')
    }
    if (prior.archive_set_sha256 === archiveSetSha256 &&
        priorKeys.length === archiveKeys.length &&
        priorKeys.every((key, index) => key === archiveKeys[index])) {
      // Persisted verification survives restarts. No Storage download, GZIP
      // decompression, aggregation or summary write for an unchanged set.
      return {
        status: 'unchanged', day, source_kind: sourceKind,
        archived_windows: archiveKeys.length,
        summary_sha256: prior.summary_sha256,
        coverage: prior.coverage,
      }
    }
  }

  // Read the compact prior breakdown only when the set grows. If another
  // process updated it since the identity read, retry rather than merge stale data.
  let previous = null
  let pendingEntries = selected
  if (prior) {
    previous = await readSummary({ day, sourceKind, client })
    if (!previous || previous.summary_sha256 !== prior.summary_sha256 ||
        previous.archive_set_sha256 !== prior.archive_set_sha256) {
      throw new Error('Daily summary changed during refresh; retry later.')
    }
    const previousKeys = new Set(prior.archive_keys)
    pendingEntries = selected.filter(entry => !previousKeys.has(entry.archive_key))
    if (!pendingEntries.length) throw new Error('Daily archive ordering changed; explicit review required.')
  }
  // Commit a verified subset, not an incomplete claim about the full index.
  // Its persisted keys are the durable checkpoint for the next batch.
  const batch = pendingEntries.slice(0, maxArchiveReads)
  const batchKeys = new Set([...(prior?.archive_keys || []), ...batch.map(entry => entry.archive_key)])
  const verifiedEntries = selected.filter(entry => batchKeys.has(entry.archive_key))
  const archives = []
  for (const entry of batch) {
    const downloaded = await read({ path: entry.object_path, manifest: entry.manifest, client })
    if (!downloaded?.recovered?.summary || Date.parse(downloaded?.recovered?.from) !== Date.parse(entry.window_from) ||
        Date.parse(downloaded?.recovered?.to) !== Date.parse(entry.window_to)) {
      throw new Error('Archive content does not match its declared time window.')
    }
    archives.push({
      entry,
      recovered: { ...downloaded.recovered, manifest_sha256: entry.manifest.sha256 },
    })
  }
  const summary = previous
    ? appendSystemUsageDailySummary({ day, sourceKind, prior: previous, entries: verifiedEntries, archives })
    : buildSystemUsageDailySummary({ day, sourceKind, archives })
  const stored = await save(summary, { client })
  return {
    status: batch.length < pendingEntries.length ? 'deferred' : 'saved',
    day,
    source_kind: sourceKind,
    archived_windows: verifiedEntries.length,
    remaining_archives: pendingEntries.length - batch.length,
    summary_sha256: stored.summary_sha256,
    coverage: summary.coverage,
  }
}
