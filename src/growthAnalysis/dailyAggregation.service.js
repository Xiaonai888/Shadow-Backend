import { GROWTH_POLICY, validateCompletedDay, yesterday } from './growthConfig.js'
import { loadReaderMetrics } from './readerMetrics.service.js'

function busy(code) { return Object.assign(new Error('Growth aggregation temporarily unavailable'),{code,stage:'daily_aggregation'}) }
function snapshot(metrics) {
  // These are daily aggregate counts, not a distinct period count. Recovered
  // readers are a subset of observed returning readers; never add them together.
  const metricsForUi = Object.freeze(Object.fromEntries([
    'active_readers','new_readers','returning_readers','recovered_readers'
  ].map(key => [key,Object.freeze({value: metrics[key],previous:null})])))
  return Object.freeze({
    date:metrics.date, source:metrics.source, coverage:metrics.coverage,
    status:'partial', // episode counts and other data sources are not wired yet
    metrics:Object.freeze({...metricsForUi,new_episodes:Object.freeze({value:null,previous:null})}),
    reader_metrics:metrics,
    recovery:Object.freeze({
      observed_7_29:metrics.recovered_7_29,
      observed_30_89:metrics.recovered_30_89,
      observed_90_plus:metrics.recovered_90_plus,
      lookback_days:metrics.lookback_days,
      unknown_prior_readers:metrics.unclassified_readers,
      partial_reason:metrics.partial_reason,
    }),
  })
}

// One instance per trusted worker. Nothing starts automatically on import.
// No persisted data, no scheduler, no bypass/force refresh in Batch 03.
export function createDailyGrowthAggregator({db,clock=Date.now}={}) {
  if (!db || typeof db.rpc !== 'function') throw new TypeError('GROWTH_DB_REQUIRED')
  const cache = new Map()
  let active = null
  let failedUntil = 0

  async function aggregate(day = yesterday(clock())) {
    const now = clock()
    validateCompletedDay(day,now)
    for (const [key,value] of cache) if (value.until<=now) cache.delete(key)
    const hit = cache.get(day)
    if (hit) return hit.value
    if (active) {
      if (active.day===day) return active.result
      throw busy('GROWTH_AGGREGATION_BUSY')
    }
    if (now<failedUntil) throw busy('GROWTH_AGGREGATION_COOLDOWN')

    const controller = new AbortController()
    const record = {day,result:null}
    active = record
    const work = Promise.resolve().then(()=>loadReaderMetrics(db,day,{now,signal:controller.signal}))
      .then(metrics=>{
        if (controller.signal.aborted) throw busy('GROWTH_RPC_TIMEOUT')
        const value = snapshot(metrics)
        while(cache.size>=GROWTH_POLICY.cachedDaysLimit) cache.delete(cache.keys().next().value)
        cache.set(day,{value,until:clock()+GROWTH_POLICY.cacheTtlMs})
        return value
      })
      .catch(error=>{failedUntil=clock()+GROWTH_POLICY.failureCooldownMs;throw error})
      .finally(()=>{
        clearTimeout(timer)
        if(active===record) active=null
      })
    let timer
    const timeout = new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        controller.abort()
        failedUntil=clock()+GROWTH_POLICY.failureCooldownMs
        reject(busy('GROWTH_RPC_TIMEOUT'))
      },GROWTH_POLICY.requestTimeoutMs)
      timer.unref?.()
    })
    // Keep the global in-flight lock until the actual database request settles,
    // even when a non-cooperative client ignores abort. No overlapping retries.
    record.result=Promise.race([work,timeout])
    return record.result
  }

  return Object.freeze({aggregate})
}
