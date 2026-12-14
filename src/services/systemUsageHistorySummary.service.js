// Compact, opt-in history. The existing detailed history remains unchanged.
// Verified UTC rollups take priority; snapshot counters remain observed-only.
const MINUTE = 60_000
const QUARTER = 15 * MINUTE
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MAX_RANGE = 31 * DAY
const PAGE = 500
const METRICS = ['request_count', 'bytes', 'errors']
const iso = n => new Date(n).toISOString()
const startOf = (n, step) => Math.floor(n / step) * step
const blank = () => ({ count: 0, bytes: 0, errors: 0 })

function exact(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) {
    throw new TypeError('Invalid history summary counter.')
  }
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid history summary counter.')
  return n
}
function add(to, from) {
  for (const key of ['count', 'bytes', 'errors']) to[key] = exact(to[key] + exact(from[key]))
}
function bounds(row, kind) {
  if (kind === 'live') return [row.started_at, row.ended_at]
  return kind === 'snapshot'
    ? [Date.parse(row.window_start), Date.parse(row.window_end)]
    : [Date.parse(row.bucket_start), Date.parse(row.bucket_end)]
}
function gapsFor(from, to, accepted) {
  let cursor = from
  const gaps = []
  for (const r of [...accepted].sort((a,b) => a.start-b.start)) {
    if (r.start > cursor) gaps.push({ start: cursor, end: r.start })
    cursor = Math.max(cursor, r.end)
  }
  if (cursor < to) gaps.push({ start: cursor, end: to })
  return gaps
}
function alignGaps(gaps, step) {
  return gaps.map(g => ({ start: Math.ceil(g.start/step)*step, end: startOf(g.end,step) }))
    .filter(g => g.end > g.start)
}
function verifiedRollup(row, kind, step) {
  const m = row.materialization
  return row.granularity === kind && m?.version === 1 && m.timezone === 'UTC' &&
    m.source === (kind === 'day' ? 'completed_hourly_rollups' : 'completed_15_minute_snapshots') &&
    m.counters_reconciled === true && m.observed_minutes === step/MINUTE &&
    exact(row.source_rows) === step/QUARTER && row.attribution_discrepancy === false
}
function acceptRows(rows, kind, step, gaps) {
  if (!Array.isArray(rows)) throw new TypeError('Invalid history summary rows.')
  const accepted = []
  const seen = new Set()
  for (const row of rows) {
    const [start,end] = bounds(row,kind)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start % step !== 0 || end-start !== step ||
        !gaps.some(g => start >= g.start && end <= g.end)) continue
    if (seen.has(start)) throw new Error('Duplicate history summary windows.')
    seen.add(start)
    let observed = step
    if (kind === 'day' || kind === 'hour') {
      if (!verifiedRollup(row,kind,step)) continue
    } else if (kind === 'snapshot') {
      // Idle minutes are not persisted by the monitor. Preserve the observed
      // counters of a partial snapshot, but reserve its whole window to avoid
      // adding the same events again from live memory. Unknown minutes remain
      // unknown, not zero. Legacy rows without metadata retain their counters.
      if (row.interval_minutes != null && row.interval_minutes !== 15) continue
      const minutes = row.available_minutes
      if (minutes != null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 15)) continue
      observed = (minutes ?? 0) * MINUTE
    }
    const values = kind === 'live' ? [row.count,row.bytes,row.errors] : METRICS.map(k=>row[k])
    accepted.push({ start,end,kind,observed,count:exact(values[0]),bytes:exact(values[1]),errors:exact(values[2]) })
  }
  return accepted
}

// Read only projected counters + verification metadata. Never load the full
// payload or raw archive. For fragmented gaps, use one bounded compact scan
// rather than issuing a request for every gap. Filter again in acceptRows.
export async function readHistorySummaryRows({client,kind,gaps}) {
  if (!gaps.length) return []
  if (!['day','hour','snapshot'].includes(kind)) throw new TypeError('Invalid history summary source.')
  const snapshot = kind === 'snapshot'
  const step = snapshot ? QUARTER : kind === 'hour' ? HOUR : DAY
  const start = snapshot ? 'window_start' : 'bucket_start'
  const end = snapshot ? 'window_end' : 'bucket_end'
  const columns = snapshot
    ? 'window_start,window_end,request_count,bytes,errors,interval_minutes:payload->interval_minutes,available_minutes:payload->available_minutes'
    : 'granularity,bucket_start,bucket_end,request_count,bytes,errors,source_rows,materialization:payload->materialization,attribution_discrepancy:payload->resource_cost_attribution->coverage->totals_discrepancy'
  const earliest = gaps[0].start, latest = gaps.at(-1).end
  const cap = Math.ceil((latest-earliest)/step) + 1
  if (cap > MAX_RANGE/step + 2) throw new RangeError('History summary scan exceeds range limit.')
  const rows = []
  for (let offset = 0; offset < cap; offset += PAGE) {
    const limit = Math.min(PAGE,cap-offset)
    let query = client.from(snapshot?'system_usage_snapshots':'system_usage_rollups').select(columns)
      .gte(start,iso(earliest)).lte(end,iso(latest))
    if (!snapshot) query = query.eq('granularity',kind)
    if (gaps.length > 1 && gaps.length <= 8) {
      query = query.or(gaps.map(g=>`and(${start}.gte.${iso(g.start)},${end}.lte.${iso(g.end)})`).join(','))
    }
    const {data,error} = await query.order(start,{ascending:true}).order(end,{ascending:true}).range(offset,offset+limit-1)
    if (error) throw new Error('History summary database lookup failed.',{cause:error})
    if (!Array.isArray(data) || data.length > limit) throw new Error('Invalid history summary page.')
    rows.push(...data)
    if (data.length < limit) return rows
  }
  // One more row than the mathematically possible number of valid buckets
  // means the table has unexpected/malformed overlapping data. Fail closed.
  if (rows.length >= cap) throw new Error('History summary scan exceeded expected bucket count.')
  return rows
}

export async function buildSystemUsageHistorySummary({from,to}={}, {client,now=Date.now,readRows=readHistorySummaryRows,readLive=()=>[]}={}) {
  const fromMs = new Date(from || '').getTime(), requestedTo = new Date(to || '').getTime()
  if (!Number.isFinite(fromMs) || !Number.isFinite(requestedTo)) throw new Error('Valid from and to date-times are required.')
  if (requestedTo <= fromMs) throw new Error('History end time must be after start time.')
  if (requestedTo-fromMs > MAX_RANGE) throw new Error('History range cannot exceed 31 days.')
  const at = now(), toMs = Math.min(requestedTo,at)
  if (toMs <= fromMs) throw new Error('History range must include past or current time.')
  const span = requestedTo-fromMs
  const displayStep = span > DAY ? DAY : span > 6*HOUR ? HOUR : QUARTER
  const accepted = []
  const counts = {day:0,hour:0,snapshot:0,live:0}
  for (const [kind,step] of [['day',DAY],['hour',HOUR],['snapshot',QUARTER]]) {
    if (step > displayStep) continue
    const gaps = alignGaps(gapsFor(fromMs,toMs,accepted),step)
    if (!gaps.length) continue
    const rows = await readRows({client,kind,gaps})
    const next = acceptRows(rows,kind,step,gaps)
    counts[kind] += next.length
    accepted.push(...next)
  }
  // Only the recent tail of completed in-memory minutes can fill a gap.
  // Bound cloning/aggregation to 15 minutes, not the entire monitor history.
  const liveFrom = Math.max(fromMs, startOf(at,MINUTE)-QUARTER)
  const liveTo = Math.min(toMs,startOf(at,MINUTE))
  if (liveTo > liveFrom) {
    const gaps = alignGaps(gapsFor(fromMs,toMs,accepted).map(g=>({start:Math.max(g.start,liveFrom),end:Math.min(g.end,liveTo)})),MINUTE)
    if (gaps.length) {
      const rows = await readLive({from:gaps[0].start,to:gaps.at(-1).end})
      const next = acceptRows(rows,'live',MINUTE,gaps)
      counts.live = next.length
      accepted.push(...next)
    }
  }
  const totals = blank(), buckets = new Map()
  // UTC buckets, clipped to the requested range. Do not allocate an entire
  // UTC day to a Cambodia calendar day or extrapolate across custom edges.
  for (let b=startOf(fromMs,displayStep);b<toMs;b+=displayStep) {
    const start=Math.max(b,fromMs),end=Math.min(b+displayStep,toMs)
    buckets.set(b,{start,end,covered:0,hasData:false,...blank()})
  }
  let covered = 0, partialSnapshots = 0
  for (const r of accepted) {
    const b=buckets.get(startOf(r.start,displayStep))
    if (!b || r.start<b.start || r.end>b.end) throw new Error('History summary bucket boundary mismatch.')
    add(totals,r);add(b,r);b.hasData=true;b.covered+=r.observed;covered+=r.observed
    if (r.kind === 'snapshot' && r.observed < QUARTER) partialSnapshots++
  }
  const series = [...buckets.values()].map(b=>({
    started_at:iso(b.start),ended_at:iso(b.end),
    count:b.hasData?b.count:null,bytes:b.hasData?b.bytes:null,errors:b.hasData?b.errors:null,
    mb:b.hasData?Number((b.bytes/1048576).toFixed(4)):null,
    observed_minutes:b.covered/MINUTE,expected_minutes:(b.end-b.start)/MINUTE,
    partial:b.covered<b.end-b.start,source:'verified_summary',
  }))
  const missing = Math.max(0,toMs-fromMs-covered)
  return {view:'summary',range:{requested_from:iso(fromMs),requested_to:iso(requestedTo),effective_to:iso(toMs),max_days:31},
    coverage:{partial:missing>0,missing_minutes:missing/MINUTE,observed_minutes:covered/MINUTE,
      gap_count:gapsFor(fromMs,toMs,accepted).length,partial_snapshot_windows:partialSnapshots,series_granularity:displayStep===DAY?'day':displayStep===HOUR?'hour':'15_minutes',
      timezone:'UTC',source_windows:counts,diagnostics_included:false,
      note:'Verified rollups and observed snapshot counters only. Unknown minutes (including unrecorded idle minutes) are not assumed to be zero. Partial boundary windows are excluded; use detailed history for evidence.'},
    totals:{requests:accepted.length?totals.count:null,bytes:accepted.length?totals.bytes:null,errors:accepted.length?totals.errors:null,mb:accepted.length?Number((totals.bytes/1048576).toFixed(4)):null},series}
}
