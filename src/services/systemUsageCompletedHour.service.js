import { materializeCompletedUsagePeriods } from './systemUsageCompletedPeriod.service.js'

// Build only completed, fully covered hourly rollups. Reuses the existing
// rollup table and builder, without invoking retention or opening archives.
const HOUR_MS = 60 * 60 * 1000
const SNAPSHOT_MS = 15 * 60 * 1000
const CONFLICT = 'granularity,bucket_start,bucket_end'
const COUNTERS = ['request_count', 'bytes', 'errors']
const iso = ms => new Date(ms).toISOString()

function counter(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new TypeError('Invalid usage rollup counter.')
  }
  if (typeof value === 'string' && !/^\d+$/.test(value)) {
    throw new TypeError('Invalid usage rollup counter.')
  }
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid usage rollup counter.')
  return n
}

function sum(rows, fields) {
  const result = Object.fromEntries(fields.map(field => [field, 0]))
  for (const row of rows) {
    for (const field of fields) result[field] = counter(result[field] + counter(row[field]))
  }
  return result
}

export function buildCompletedUsageHour({ windowEnd, snapshots, buildRollups } = {}) {
  if (!Number.isSafeInteger(windowEnd) || windowEnd <= HOUR_MS || windowEnd % HOUR_MS !== 0 ||
      typeof buildRollups !== 'function' || !Array.isArray(snapshots)) {
    throw new TypeError('Invalid completed hour input.')
  }
  if (snapshots.length !== 4) return null
  const windowStart = windowEnd - HOUR_MS
  const ordered = [...snapshots].sort((a, b) => Date.parse(a?.window_start) - Date.parse(b?.window_start))
  for (let i = 0; i < ordered.length; i++) {
    const row = ordered[i]
    if (Date.parse(row?.window_start) !== windowStart + i * SNAPSHOT_MS ||
        Date.parse(row?.window_end) !== windowStart + (i + 1) * SNAPSHOT_MS ||
        row?.payload?.interval_minutes !== 15 || row?.payload?.available_minutes !== 15 ||
        !Array.isArray(row?.payload?.summary_rows) || !Array.isArray(row?.payload?.top_rows)) return null
  }
  const expected = sum(ordered, COUNTERS)
  const rows = buildRollups(ordered, 'hour', 'snapshot')
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Completed hour builder returned an invalid bucket.')
  const row = rows[0]
  if (row.granularity !== 'hour' || Date.parse(row.bucket_start) !== windowStart ||
      Date.parse(row.bucket_end) !== windowEnd || row.source_rows !== 4 ||
      COUNTERS.some(field => counter(row[field]) !== expected[field]) ||
      !Array.isArray(row.payload?.summary_rows) || !Array.isArray(row.payload?.top_rows)) {
    throw new Error('Completed hour rollup totals or coverage do not reconcile.')
  }
  const classified = sum(row.payload.summary_rows, ['count', 'bytes', 'errors'])
  if (classified.count !== expected.request_count || classified.bytes !== expected.bytes ||
      classified.errors !== expected.errors || row.payload.resource_cost_attribution?.coverage?.totals_discrepancy === true) {
    throw new Error('Completed hour rollup breakdown does not reconcile.')
  }
  return {
    ...row,
    payload: {
      ...row.payload,
      materialization: {
        version: 1,
        source: 'completed_15_minute_snapshots',
        timezone: 'UTC',
        expected_snapshots: 4,
        observed_snapshots: 4,
        observed_minutes: 60,
        counters_reconciled: true,
        detail_scope: 'bounded_rollup; original snapshot evidence retained',
      },
    },
  }
}

async function materializeHourOnlyObservedImpl({ client, windowEnd, buildRollups } = {}) {
  if (!Number.isSafeInteger(windowEnd) || windowEnd <= HOUR_MS) throw new TypeError('Invalid completed hour end.')
  // No database work for the other three persistence ticks each hour.
  if (windowEnd % HOUR_MS !== 0) return { status: 'not_due' }
  if (!client?.from || typeof buildRollups !== 'function') throw new TypeError('Missing completed hour dependencies.')
  const from = iso(windowEnd - HOUR_MS)
  const to = iso(windowEnd)
  const existing = await client.from('system_usage_rollups').select('id')
    .eq('granularity', 'hour').eq('bucket_start', from).eq('bucket_end', to).maybeSingle()
  if (existing.error) throw new Error('Completed hour identity lookup failed.', { cause: existing.error })
  // Never overwrite a saved rollup, including a legacy rollup. Repair or
  // historical backfill is a separate, explicitly bounded operation.
  if (existing.data) return { status: 'already_present' }
  const { data, error } = await client.from('system_usage_snapshots')
    .select('window_start,window_end,request_count,bytes,errors,payload')
    .gte('window_start', from).lt('window_start', to)
    .order('window_start', { ascending: true }).limit(5)
  if (error) throw new Error('Completed hour snapshot lookup failed.', { cause: error })
  if (!Array.isArray(data)) throw new Error('Completed hour snapshot lookup returned invalid rows.')
  const row = buildCompletedUsageHour({ windowEnd, snapshots: data, buildRollups })
  if (!row) return { status: 'incomplete' }
  // Insert-only, even if a second process wins the race after the lookup.
  const inserted = await client.from('system_usage_rollups').upsert(row, {
    onConflict: CONFLICT, ignoreDuplicates: true,
  })
  if (inserted.error) throw new Error('Completed hour rollup insert failed.', { cause: inserted.error })
  return { status: 'persisted_or_already_present', bucket_start: from, bucket_end: to }
}

// Keep the existing persistence entry point. A successful hourly attempt at
// UTC midnight also closes the day and, when due, the month. No extra I/O
// on ordinary hourly/quarter-hour ticks; never reopen the original archive.
async function materializeCompletedUsageHourObservedImpl(options = {}) {
  const result = await materializeHourOnly(options)
  if (result.status !== 'not_due' && result.status !== 'incomplete' &&
      options.windowEnd % (24 * HOUR_MS) === 0) {
    await materializeCompletedUsagePeriods(options)
  }
  return result
}


// Passive process-local cost observations. Inclusive elapsed time is measured
// per operation, not counted as additional provider requests or billed usage.
// Values are bounded and retained only for the lifetime of this process.
const passiveCostStartedAt = Date.now()
const passiveMonitoringCosts = new Map()
const MAX_PASSIVE_COST_OPERATIONS = 24

async function observePassiveMonitoringOperation(operation, callback) {
  let stat = passiveMonitoringCosts.get(operation)
  if (!stat) {
    if (passiveMonitoringCosts.size >= MAX_PASSIVE_COST_OPERATIONS) return callback()
    stat = { attempts: 0, successes: 0, errors: 0, in_flight: 0,
      elapsed_ns: 0n, max_ns: 0n }
    passiveMonitoringCosts.set(operation, stat)
  }
  stat.attempts += 1
  stat.in_flight += 1
  const started = process.hrtime.bigint()
  try {
    const result = await callback()
    stat.successes += 1
    return result
  } catch (error) {
    stat.errors += 1
    throw error
  } finally {
    const elapsed = process.hrtime.bigint() - started
    stat.elapsed_ns += elapsed
    if (elapsed > stat.max_ns) stat.max_ns = elapsed
    stat.in_flight -= 1
  }
}

export function getSystemUsageCompletedHourSelfCost() {
  return {
    process_started_at: new Date(passiveCostStartedAt).toISOString(),
    measurement: 'inclusive_operation_elapsed_time_process_local',
    provider_requests_measured: false,
    billed_cost_measured: false,
    additional_network_requests: 0,
    additional_timers: 0,
    operations: Object.fromEntries([...passiveMonitoringCosts].map(([name, m]) => {
      const total = Number(m.elapsed_ns) / 1e6
      return [name, {
        attempts: m.attempts,
        successes: m.successes,
        errors: m.errors,
        in_flight: m.in_flight,
        total_ms: total,
        average_ms: m.attempts ? total / m.attempts : 0,
        max_ms: Number(m.max_ns) / 1e6,
      }]
    })),
  }
}

export async function materializeCompletedUsageHour(...args) {
  return observePassiveMonitoringOperation('materializeCompletedUsageHour', () => materializeCompletedUsageHourObservedImpl.apply(this, args))
}


async function materializeHourOnly(...args) {
  return observePassiveMonitoringOperation('materializeHourOnly', () => materializeHourOnlyObservedImpl.apply(this, args))
}
