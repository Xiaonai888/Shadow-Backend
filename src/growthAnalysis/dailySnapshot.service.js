import { GROWTH_POLICY, validateCompletedDay, yesterday, shiftDay } from './growthConfig.js'
import { normalizeReaderMetrics } from './readerMetrics.service.js'
import { createDailyGrowthAggregator } from './dailyAggregation.service.js'

import {createContentTrafficService,normalizeContentTraffic} from './contentTraffic.service.js'

const TABLE = 'shadow_growth_daily_snapshots'
const FIELDS = 'snapshot_date,captured_at,source,coverage,history_method,partial_reason,lookback_days,active_readers,registrations,new_readers,returning_readers,recovered_readers,unclassified_readers,recovered_7_29,recovered_30_89,recovered_90_plus,content_traffic'

export function growthError(code, stage, dbCode) {
  return Object.assign(new Error(code), {code, stage, ...(typeof dbCode === 'string' ? {dbCode} : {})})
}

// Preserve error codes and never substitute zero or cached success for errors.
export async function checkedGrowthQuery(request, stage, signal) {
  if (signal.aborted) throw growthError('GROWTH_TIMEOUT',stage)
  try {
    if (typeof request?.abortSignal === 'function') request = request.abortSignal(signal)
    const result = await request
    if (signal.aborted) throw growthError('GROWTH_TIMEOUT',stage)
    if (!result || result.error) throw growthError('GROWTH_DB_FAILED',stage,result?.error?.code)
    if (!Object.hasOwn(result,'data')) throw growthError('GROWTH_INVALID_RESPONSE',stage)
    return result.data
  } catch (err) {
    if (signal.aborted) throw growthError('GROWTH_TIMEOUT',stage)
    if (err?.stage === stage) throw err
    throw growthError('GROWTH_DB_FAILED',stage,err?.code)
  }
}

// One in-flight task per instance, even after timeout until actual I/O settles.
// No background retry loop or timer except the per-operation deadline.
export function createGrowthTask(stage, clock = Date.now) {
  let active = null, failedUntil = 0
  return (key, operation) => {
    if (active) {
      if (active.key === key) return active.result
      return Promise.reject(growthError('GROWTH_BUSY',stage))
    }
    if (clock() < failedUntil) return Promise.reject(growthError('GROWTH_COOLDOWN',stage))
    const controller = new AbortController()
    const record = {key,result:null}
    active = record
    let timer
    const work = Promise.resolve().then(()=>operation(controller.signal)).then(value=>{
      if (controller.signal.aborted) throw growthError('GROWTH_TIMEOUT',stage)
      return value
    }).catch(error=>{failedUntil=clock()+GROWTH_POLICY.failureCooldownMs;throw error})
      .finally(()=>{clearTimeout(timer);if (active===record) active=null})
    const timeout = new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        controller.abort()
        failedUntil=clock()+GROWTH_POLICY.failureCooldownMs
        reject(growthError('GROWTH_TIMEOUT',stage))
      },GROWTH_POLICY.requestTimeoutMs)
    })
    record.result=Promise.race([work,timeout])
    return record.result
  }
}

function decode(row, day) {
  if (!row || row.snapshot_date !== day || typeof row.captured_at !== 'string' || !Number.isFinite(Date.parse(row.captured_at)))
    throw growthError('GROWTH_INVALID_SNAPSHOT','snapshot_read')
  const metrics = normalizeReaderMetrics({...row,date:row.snapshot_date},day)
  return Object.freeze({date:day,captured_at:row.captured_at,reader_metrics:metrics,coverage:metrics.coverage,content_traffic:row.content_traffic == null ? null : normalizeContentTraffic(row.content_traffic,day)})
}

// Instantiate once in trusted worker. Reads never trigger writes.
export function createDailySnapshotService({db,clock=Date.now,aggregator,contentTraffic}={}) {
  if (typeof db?.from !== 'function') throw new TypeError('GROWTH_DB_REQUIRED')
  const source = aggregator ?? createDailyGrowthAggregator({db,clock})
  const content = contentTraffic ?? (aggregator ? null : createContentTrafficService({db,clock}))
  const task = createGrowthTask('snapshot_capture',clock)
  const readTask = createGrowthTask('snapshot_read',clock)
  async function read(day,signal) {
    const row = await checkedGrowthQuery(db.from(TABLE).select(FIELDS).eq('snapshot_date',day).limit(1).maybeSingle(),'snapshot_read',signal)
    return row === null ? null : decode(row,day)
  }
  function capture(day=yesterday(clock())) {
    validateCompletedDay(day,clock())
    return task(day,async signal=>{
      const prior=await read(day,signal)
      if (prior) return Object.freeze({status:'existing',snapshot:prior})
      const [result, extra]=await Promise.all([source.aggregate(day),content ? content.read(day) : null])
      if (signal.aborted) throw growthError('GROWTH_TIMEOUT','snapshot_capture')
      const {date,...metrics}=normalizeReaderMetrics(result?.reader_metrics,day)
      validateCompletedDay(date,clock())
      // Insert only. Concurrent workers cannot overwrite an existing snapshot;
      // read back the authoritative row, not the locally computed candidate.
      await checkedGrowthQuery(db.from(TABLE).upsert({snapshot_date:date,...metrics,...(extra ? {content_traffic:normalizeContentTraffic(extra,day)} : {})},
        {onConflict:'snapshot_date',ignoreDuplicates:true}),'snapshot_insert',signal)
      const saved=await read(day,signal)
      if (!saved) throw growthError('GROWTH_SNAPSHOT_NOT_PERSISTED','snapshot_capture')
      return Object.freeze({status:'persisted',snapshot:saved})
    })
  }
  function list({days=30,end=yesterday(clock())}={}) {
    if (!GROWTH_POLICY.reportDays.includes(days)) throw new RangeError('GROWTH_INVALID_PERIOD')
    const start=shiftDay(end,1-days)
    validateCompletedDay(end,clock());validateCompletedDay(start,clock())
    return readTask(`${start}:${end}`,async signal=>{
      const rows=await checkedGrowthQuery(db.from(TABLE).select(FIELDS)
        .gte('snapshot_date',start).lte('snapshot_date',end).order('snapshot_date',{ascending:true}).limit(days),'snapshot_list',signal)
      if (!Array.isArray(rows) || rows.length>days) throw growthError('GROWTH_INVALID_SNAPSHOT','snapshot_list')
      const byDate=new Map()
      for (const row of rows) {
        const day=row?.snapshot_date
        if (day<start || day>end || byDate.has(day)) throw growthError('GROWTH_INVALID_SNAPSHOT','snapshot_list')
        validateCompletedDay(day,clock())
        byDate.set(day,decode(row,day))
      }
      // No rows = missing observations, never synthetic zero.
      const missing_days=Array.from({length:days},(_,i)=>shiftDay(start,i)).filter(day=>!byDate.has(day))
      return Object.freeze({start,end,days,snapshots:Object.freeze([...byDate.values()]),missing_days:Object.freeze(missing_days)})
    })
  }
  return Object.freeze({capture,list})
}
