import { GROWTH_POLICY, validateCompletedDay, yesterday, shiftDay } from './growthConfig.js'
import { checkedGrowthQuery, createGrowthTask, growthError } from './dailySnapshot.service.js'
export const RETENTION_HORIZONS=Object.freeze([1,7,30])
const REASONS=new Set(['ACTIVITY_INDEX_REQUIRED','TARGET_SNAPSHOT_MISSING','TARGET_LIMIT','COHORT_EXPIRED','COHORT_SNAPSHOT_MISSING','COHORT_LIMIT','ACTIVITY_COUNT_CHANGED','NOT_MEASURED'])
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=GROWTH_POLICY.activeCohortLimit

export function normalizeRetention(raw,target) {
  const invalid=()=>growthError('GROWTH_INVALID_RETENTION','reader_retention')
  if (!Array.isArray(raw)||raw.length!==3) throw invalid()
  const byHorizon=new Map()
  for(const row of raw) {
    if (!row || !RETENTION_HORIZONS.includes(row.horizon) || byHorizon.has(row.horizon)
        || row.target_date!==target || row.cohort_date!==shiftDay(target,-row.horizon)) throw invalid()
    const {horizon,cohort_date,target_date,status,reason,cohort_count,returned_count}=row
    if (status==='observed') {
      if (reason!==null || !count(cohort_count) || !count(returned_count) || returned_count>cohort_count) throw invalid()
    } else if (status!=='unavailable'||!REASONS.has(reason)||cohort_count!==null||returned_count!==null) throw invalid()
    byHorizon.set(horizon,Object.freeze({horizon,cohort_date,target_date,status,reason,cohort_count,returned_count,
      rate_percent:status==='observed'&&cohort_count>0?Math.round(returned_count/cohort_count*10000)/100:null}))
  }
  return Object.freeze(RETENTION_HORIZONS.map(h=>byHorizon.get(h)))
}

// Exact-day retention among observed authenticated readers (all active readers,
// not only first-time registrations). One target date per call, no backfill loop.
export function createReaderRetentionService({db,clock=Date.now}={}) {
  if(typeof db?.rpc!=='function') throw new TypeError('GROWTH_DB_REQUIRED')
  const task=createGrowthTask('reader_retention',clock)
  function measure(target=yesterday(clock())) {
    validateCompletedDay(target,clock())
    return task(target,async signal=>{
      const raw=await checkedGrowthQuery(db.rpc('get_shadow_growth_retention_v1',{p_target:target}),'reader_retention',signal)
      return Object.freeze({target_date:target,definition:'observed_active_exact_day',results:normalizeRetention(raw,target)})
    })
  }
  const readTask=createGrowthTask('retention_read',clock)
  let cache=null
  function read(target=yesterday(clock())) {
    validateCompletedDay(target,clock())
    if(cache?.target===target && clock()<cache.expires) return Promise.resolve(cache.value)
    return readTask(target,async signal=>{
      const rows=await checkedGrowthQuery(db.from('shadow_growth_reader_retention')
        .select('horizon,cohort_date,target_date,cohort_count,returned_count')
        .eq('target_date',target).limit(4),'retention_read',signal)
      if(!Array.isArray(rows)||rows.length>3||new Set(rows.map(r=>r.horizon)).size!==rows.length||rows.some(r=>!RETENTION_HORIZONS.includes(r.horizon)))
        throw growthError('GROWTH_INVALID_RETENTION','retention_read')
      const raw=RETENTION_HORIZONS.map(horizon=>{
        const row=rows.find(r=>r.horizon===horizon)
        return row?{...row,status:'observed',reason:null}:{horizon,cohort_date:shiftDay(target,-horizon),target_date:target,status:'unavailable',reason:'NOT_MEASURED',cohort_count:null,returned_count:null}
      })
      const value=Object.freeze({target_date:target,definition:'observed_active_exact_day',results:normalizeRetention(raw,target)})
      cache={target,value,expires:clock()+GROWTH_POLICY.cacheTtlMs}
      return value
    })
  }
  return Object.freeze({measure,read})
}
