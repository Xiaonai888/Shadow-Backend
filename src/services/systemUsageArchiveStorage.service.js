import { supabase } from '../config/supabase.js'
import { verifySystemUsageGroupArchive } from './systemUsageGroupedArchive.service.js'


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

export function getSystemUsageArchiveStorageSelfCost() {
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

export const SYSTEM_USAGE_ARCHIVE_BUCKET = 'shadow-system-usage-archives'

function validatePath(path) {
  if (typeof path !== 'string' || !/^v1\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{64}\.json\.gz$/.test(path)) {
    throw new TypeError('Invalid system usage archive object path.')
  }
  return path
}

async function readSystemUsageArchiveObjectImpl({ path, manifest, client = supabase }) {
  validatePath(path)
  const { data, error } = await client.storage.from(SYSTEM_USAGE_ARCHIVE_BUCKET).download(path)
  if (error) throw new Error('System usage archive object is unavailable.', { cause: error })
  if (!data || typeof data.arrayBuffer !== 'function') {
    throw new TypeError('System usage archive download returned invalid data.')
  }
  const archive = Buffer.from(await data.arrayBuffer())
  const recovered = verifySystemUsageGroupArchive(archive, manifest)
  observeBytes('readSystemUsageArchiveObject', archive.length)
  return { archive, recovered }
}

async function writeSystemUsageArchiveObjectImpl({ path, archive, manifest, client = supabase }) {
  validatePath(path)
  if (!Buffer.isBuffer(archive)) throw new TypeError('System usage archive must be a Buffer.')
  verifySystemUsageGroupArchive(archive, manifest)

  const { error } = await client.storage.from(SYSTEM_USAGE_ARCHIVE_BUCKET).upload(path, archive, {
    contentType: 'application/gzip',
    cacheControl: '31536000',
    upsert: false,
  })

  try {
    await readSystemUsageArchiveObject({ path, manifest, client })
  } catch (verificationError) {
    if (error) throw new Error('System usage archive upload failed and could not be verified.', { cause: error })
    throw verificationError
  }

  observeBytes('writeSystemUsageArchiveObject', archive.length)
  return { bucket: SYSTEM_USAGE_ARCHIVE_BUCKET, path, verified: true }
}

// Keep the existing public signatures and return values.
export async function readSystemUsageArchiveObject(...args) {
  return observeOperation('readSystemUsageArchiveObject', () => readSystemUsageArchiveObjectImpl(...args))
}

export async function writeSystemUsageArchiveObject(...args) {
  return observeOperation('writeSystemUsageArchiveObject', () => writeSystemUsageArchiveObjectImpl(...args))
}

