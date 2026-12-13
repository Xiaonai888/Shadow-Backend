// Materialize closed UTC day/month buckets from verified lower-tier rollups.
// No retention, archive downloads, new scheduler, or destructive writes.
const HOUR = 3_600_000
const DAY = 24 * HOUR
const FIELDS = ['request_count', 'bytes', 'errors', 'source_rows']
const SELECT = 'granularity,bucket_start,bucket_end,request_count,bytes,errors,source_rows,payload'
const CONFLICT = 'granularity,bucket_start,bucket_end'
const iso = n => new Date(n).toISOString()

function exact(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) throw new TypeError('Invalid rollup counter.')
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid rollup counter.')
  return n
}
function sum(rows, fields) {
  const totals = Object.fromEntries(fields.map(key => [key, 0]))
  for (const row of rows) for (const key of fields) totals[key] = exact(totals[key] + exact(row[key]))
  return totals
}

export function completedUsagePeriod(windowEnd, granularity) {
  if (!Number.isSafeInteger(windowEnd) || windowEnd <= DAY || !Number.isFinite(Date.parse(iso(windowEnd)))) throw new TypeError('Invalid period end.')
  if (granularity !== 'day' && granularity !== 'month') throw new TypeError('Unsupported completed period.')
  if (windowEnd % DAY !== 0) return null
  let start = windowEnd - DAY, step = HOUR, source = 'hour'
  if (granularity === 'month') {
    const date = new Date(windowEnd)
    if (date.getUTCDate() !== 1) return null
    start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)
    step = DAY; source = 'day'
  }
  return { start, end: windowEnd, step, source, granularity, expected: (windowEnd - start) / step }
}

function verifiedSource(row, period) {
  const m = row?.payload?.materialization
  const minutes = period.step / 60000
  const expectedSnapshots = minutes / 15
  const expectedSource = period.source === 'hour' ? 'completed_15_minute_snapshots' : 'completed_hourly_rollups'
  return row?.granularity === period.source && m?.version === 1 && m.source === expectedSource &&
    m.timezone === 'UTC' && m.counters_reconciled === true && m.observed_minutes === minutes &&
    exact(row.source_rows) === expectedSnapshots && Array.isArray(row.payload.summary_rows) &&
    Array.isArray(row.payload.top_rows) &&
    row.payload.resource_cost_attribution?.coverage?.totals_discrepancy === false
}
function reconcileBreakdown(row) {
  const s = sum(row.payload.summary_rows, ['count', 'bytes', 'errors'])
  if (s.count !== exact(row.request_count) || s.bytes !== exact(row.bytes) || s.errors !== exact(row.errors)) {
    throw new Error('Rollup breakdown does not reconcile.')
  }
}

export function buildCompletedUsagePeriod({ windowEnd, granularity, sourceRows, buildRollups } = {}) {
  const period = completedUsagePeriod(windowEnd, granularity)
  if (!period || !Array.isArray(sourceRows) || typeof buildRollups !== 'function') throw new TypeError('Invalid completed period input.')
  if (sourceRows.length !== period.expected) return null
  const ordered = [...sourceRows].sort((a,b) => Date.parse(a?.bucket_start) - Date.parse(b?.bucket_start))
  for (let i=0; i<ordered.length; i++) {
    const row = ordered[i]
    if (Date.parse(row?.bucket_start) !== period.start + i*period.step ||
        Date.parse(row?.bucket_end) !== period.start + (i+1)*period.step || !verifiedSource(row, period)) return null
    reconcileBreakdown(row)
  }
  const expected = sum(ordered, FIELDS)
  const built = buildRollups(ordered, granularity, 'rollup')
  if (!Array.isArray(built) || built.length !== 1) throw new Error('Completed period builder returned invalid buckets.')
  const row = built[0]
  if (row.granularity !== granularity || Date.parse(row.bucket_start) !== period.start || Date.parse(row.bucket_end) !== period.end ||
      FIELDS.some(key => exact(row[key]) !== expected[key]) || !Array.isArray(row.payload?.top_rows) ||
      !Array.isArray(row.payload?.summary_rows) || row.payload.resource_cost_attribution?.coverage?.totals_discrepancy !== false) {
    throw new Error('Completed period totals or coverage do not reconcile.')
  }
  reconcileBreakdown(row)
  return { ...row, payload: { ...row.payload, materialization: {
    version: 1, source: granularity === 'day' ? 'completed_hourly_rollups' : 'completed_daily_rollups',
    timezone: 'UTC', expected_source_buckets: period.expected, observed_source_buckets: period.expected,
    observed_minutes: (period.end-period.start)/60000, counters_reconciled: true,
    detail_scope: 'bounded_rollup; original snapshot evidence retained',
  } } }
}

export async function materializeCompletedUsagePeriod({ client, windowEnd, granularity, buildRollups } = {}) {
  const period = completedUsagePeriod(windowEnd, granularity)
  if (!period) return { status: 'not_due' }
  if (!client?.from || typeof buildRollups !== 'function') throw new TypeError('Missing completed period dependencies.')
  const from = iso(period.start), to = iso(period.end)
  const existing = await client.from('system_usage_rollups').select('id')
    .eq('granularity', granularity).eq('bucket_start', from).eq('bucket_end', to).maybeSingle()
  if (existing.error) throw new Error('Completed period identity lookup failed.', { cause: existing.error })
  if (existing.data) return { status: 'already_present' }
  const result = await client.from('system_usage_rollups').select(SELECT)
    .eq('granularity', period.source).gte('bucket_start', from).lt('bucket_start', to)
    .order('bucket_start', { ascending: true }).limit(period.expected+1)
  if (result.error) throw new Error('Completed period source lookup failed.', { cause: result.error })
  if (!Array.isArray(result.data)) throw new Error('Completed period source lookup returned invalid rows.')
  const row = buildCompletedUsagePeriod({ windowEnd, granularity, sourceRows: result.data, buildRollups })
  if (!row) return { status: 'incomplete' }
  const written = await client.from('system_usage_rollups').upsert(row, { onConflict: CONFLICT, ignoreDuplicates: true })
  if (written.error) throw new Error('Completed period insert failed.', { cause: written.error })
  return { status: 'persisted_or_already_present', bucket_start: from, bucket_end: to }
}

// Called on the existing persistence tick AFTER the hourly insert attempt.
// Independent failures must not suppress the original snapshot/archive path.
export async function materializeCompletedUsagePeriods({ client, windowEnd, buildRollups, onError = (granularity,error) => console.error('SYSTEM_USAGE_PERIOD_ROLLUP_ERROR:', granularity, error?.message || error) } = {}) {
  if (!completedUsagePeriod(windowEnd, 'day')) return { status: 'not_due' }
  const results = {}
  for (const granularity of ['day','month']) {
    if (!completedUsagePeriod(windowEnd, granularity)) continue
    try { results[granularity] = await materializeCompletedUsagePeriod({client,windowEnd,granularity,buildRollups}) }
    catch (error) { results[granularity] = {status:'error'}; onError(granularity,error) }
  }
  return results
}
