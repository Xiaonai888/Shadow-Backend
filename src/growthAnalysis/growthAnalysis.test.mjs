import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GROWTH_POLICY, isDay, shiftDay, cambodiaDay, validateCompletedDay, yesterday } from './growthConfig.js'
import { loadReaderMetrics, normalizeReaderMetrics } from './readerMetrics.service.js'
import { createDailyGrowthAggregator } from './dailyAggregation.service.js'

const NOW=Date.parse('2026-12-26T03:00:00Z')
const DAY='2026-12-25'
const row=(date=DAY,overrides={})=>({
  date,source:'reader_daily_activity',coverage:'observed_history',lookback_days:180,
  history_method:'indexed_predecessor',partial_reason:null,active_readers:11,registrations:4,
  new_readers:3,returning_readers:6,recovered_readers:4,unclassified_readers:2,
  recovered_7_29:2,recovered_30_89:1,recovered_90_plus:1,...overrides,
})
function partial(reason='HISTORY_BUDGET_EXCEEDED',active=11) {
  return row(DAY,{coverage:'partial',history_method:'none',partial_reason:reason,active_readers:active,
    new_readers:null,returning_readers:null,recovered_readers:null,unclassified_readers:null,
    recovered_7_29:null,recovered_30_89:null,recovered_90_plus:null})
}
function fakeDb(handler) {
  const calls=[]
  return {calls,rpc(name,args){
    calls.push({name,args})
    return {abortSignal(signal){return Promise.resolve().then(()=>handler(args.p_day,signal))},
      then(resolve,reject){return Promise.resolve().then(()=>handler(args.p_day,undefined)).then(resolve,reject)}}
  }}
}

test('Cambodia midnight boundary, leap day and valid prior day',()=>{
  assert.equal(cambodiaDay(Date.parse('2026-12-25T16:59:59Z')),'2026-12-25')
  assert.equal(cambodiaDay(Date.parse('2026-12-25T17:00:00Z')),'2026-12-26')
  assert.equal(yesterday(NOW),DAY)
  assert.equal(shiftDay('2024-03-01',-1),'2024-02-29')
  assert.equal(isDay('2026-02-29'),false)
  assert.equal(isDay('2026-12-2'),false)
  assert.throws(()=>validateCompletedDay('2026-12-26',NOW),/GROWTH_DATE_OUT_OF_RANGE/)
  assert.throws(()=>validateCompletedDay(shiftDay(cambodiaDay(NOW),-91),NOW),/GROWTH_DATE_OUT_OF_RANGE/)
  assert.equal(validateCompletedDay(shiftDay(cambodiaDay(NOW),-90),NOW),shiftDay(cambodiaDay(NOW),-90))
})
test('observed recovery is a subset of returning readers and totals reconcile',()=>{
  const value=normalizeReaderMetrics(row(),DAY)
  assert.equal(value.recovered_readers,4)
  assert.equal(value.returning_readers,6)
  assert.equal(value.active_readers,value.new_readers+value.returning_readers+value.unclassified_readers)
  assert.ok(Object.isFrozen(value))
})
test('legitimate zero observation differs from unknown history',()=>{
  const value=normalizeReaderMetrics(row(DAY,{history_method:'empty_day',active_readers:0,registrations:3,
    new_readers:0,returning_readers:0,recovered_readers:0,unclassified_readers:0,
    recovered_7_29:0,recovered_30_89:0,recovered_90_plus:0}),DAY)
  assert.equal(value.recovered_readers,0)
  const unknown=normalizeReaderMetrics(partial(),DAY)
  assert.equal(unknown.recovered_readers,null)
  assert.equal(unknown.active_readers,11)
})
test('over-cap day returns exact observed active count but no estimated recovery',()=>{
  const value=normalizeReaderMetrics(partial('ACTIVE_COHORT_LIMIT',10001),DAY)
  assert.equal(value.active_readers,10001)
  assert.equal(value.returning_readers,null)
})
test('reject missing, invalid, inconsistent, or wrong date aggregates',()=>{
  for(const raw of [null, row('2026-12-24'),row(DAY,{active_readers:'11'}),
    row(DAY,{new_readers:5}),row(DAY,{returning_readers:2}),
    row(DAY,{recovered_readers:7}),row(DAY,{recovered_90_plus:8}),
    row(DAY,{lookback_days:90}),row(DAY,{unclassified_readers:null}),
    {...partial(),recovered_readers:0},partial('ACTIVE_COHORT_LIMIT',3)]){
    assert.throws(()=>normalizeReaderMetrics(raw,DAY),{code:'GROWTH_INVALID_AGGREGATE'})
  }
})
test('allowlist strips raw rows and private metadata',()=>{
  const value=normalizeReaderMetrics(row(DAY,{user_id:'private',rows:[{email:'private'}]}),DAY)
  assert.ok(!('user_id' in value));assert.ok(!('rows' in value))
})
test('one bounded parameterized RPC, no fallback table scan',async()=>{
  const db=fakeDb(day=>({data:row(day),error:null}))
  const result=await loadReaderMetrics(db,DAY,{now:NOW,signal:new AbortController().signal})
  assert.equal(result.active_readers,11)
  assert.deepEqual(db.calls,[{name:'get_shadow_growth_reader_day_v1',args:{p_day:DAY}}])
  await assert.rejects(loadReaderMetrics(db,'2026-12-26',{now:NOW}),/GROWTH_DATE_OUT_OF_RANGE/)
  assert.equal(db.calls.length,1)
})
test('missing RPC and DB failures are actionable, sanitized, never zero',async()=>{
  for(const [dbError,code] of [
    [{code:'PGRST202',message:'private error'},'GROWTH_RPC_NOT_INSTALLED'],
    [{code:'42501',message:'private error'},'GROWTH_RPC_FAILED'],
  ]){
    const db=fakeDb(()=>({data:null,error:dbError}))
    await assert.rejects(loadReaderMetrics(db,DAY,{now:NOW}),err=>err.code===code&&!err.message.includes('private'))
    assert.equal(db.calls.length,1)
  }
})
test('aborted call makes no RPC',async()=>{
  const controller=new AbortController();controller.abort()
  const db=fakeDb(()=>({data:row()}))
  await assert.rejects(loadReaderMetrics(db,DAY,{now:NOW,signal:controller.signal}),{code:'GROWTH_RPC_TIMEOUT'})
  assert.equal(db.calls.length,0)
})
test('concurrent identical requests coalesce; other date rejected while busy',async()=>{
  let release
  const db=fakeDb(()=>new Promise(resolve=>{release=resolve}))
  const agg=createDailyGrowthAggregator({db,clock:()=>NOW})
  const a=agg.aggregate(),b=agg.aggregate()
  await assert.rejects(agg.aggregate('2026-12-24'),{code:'GROWTH_AGGREGATION_BUSY'})
  await Promise.resolve();await Promise.resolve()
  release({data:row(),error:null})
  const [x,y]=await Promise.all([a,b])
  assert.equal(x,y);assert.equal(db.calls.length,1)
  assert.equal(x.metrics.active_readers.value,11)
  assert.equal(x.metrics.new_episodes.value,null)
  assert.equal(x.metrics.active_readers.previous,null)
  assert.equal(x.status,'partial')
  assert.equal(x.recovery.observed_90_plus,1)
  assert.equal(await agg.aggregate(),x)
  assert.equal(db.calls.length,1)
})
test('single-day cache expires and bounded cache evicts old keys',async()=>{
  let now=NOW
  const db=fakeDb(day=>({data:row(day),error:null}))
  const agg=createDailyGrowthAggregator({db,clock:()=>now})
  const a=await agg.aggregate()
  assert.equal(await agg.aggregate(),a)
  now+=GROWTH_POLICY.cacheTtlMs+1
  assert.notEqual(await agg.aggregate(),a)
  assert.equal(db.calls.length,2)
  for(let i=1;i<=GROWTH_POLICY.cachedDaysLimit;i++) await agg.aggregate(shiftDay(DAY,-i))
  await agg.aggregate(DAY)
  assert.equal(db.calls.length,2+GROWTH_POLICY.cachedDaysLimit+1)
})
test('failures have single-attempt cooldown and are not cached as successful',async()=>{
  let now=NOW,fail=true
  const db=fakeDb(day=>fail?{error:{code:'PGRST202'}}:{data:row(day),error:null})
  const agg=createDailyGrowthAggregator({db,clock:()=>now})
  await assert.rejects(agg.aggregate(),{code:'GROWTH_RPC_NOT_INSTALLED'})
  await assert.rejects(agg.aggregate(),{code:'GROWTH_AGGREGATION_COOLDOWN'})
  assert.equal(db.calls.length,1)
  fail=false;now+=GROWTH_POLICY.failureCooldownMs+1
  const value=await agg.aggregate()
  assert.equal(value.reader_metrics.recovered_readers,4)
  assert.equal(db.calls.length,2)
})
test('partial aggregate remains partial and does not invent UI comparison',async()=>{
  const db=fakeDb(()=>({data:partial(),error:null}))
  const agg=createDailyGrowthAggregator({db,clock:()=>NOW})
  const value=await agg.aggregate()
  assert.equal(value.metrics.recovered_readers.value,null)
  assert.equal(value.recovery.partial_reason,'HISTORY_BUDGET_EXCEEDED')
  assert.equal(value.metrics.recovered_readers.previous,null)
})
test('timeout aborts cooperative client and non-cooperative requests never overlap',async(t)=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let now=NOW,release,observedSignal
  const db=fakeDb((_day,signal)=>{observedSignal=signal;return new Promise(resolve=>{release=resolve})})
  const agg=createDailyGrowthAggregator({db,clock:()=>now})
  const pending=agg.aggregate()
  const rejection=assert.rejects(pending,{code:'GROWTH_RPC_TIMEOUT'})
  await Promise.resolve();await Promise.resolve()
  t.mock.timers.tick(GROWTH_POLICY.requestTimeoutMs+1)
  await rejection
  assert.equal(observedSignal.aborted,true)
  now+=GROWTH_POLICY.failureCooldownMs+GROWTH_POLICY.requestTimeoutMs+1
  await assert.rejects(agg.aggregate('2026-12-24'),{code:'GROWTH_AGGREGATION_BUSY'})
  assert.equal(db.calls.length,1)
  release({data:row(),error:null})
  await new Promise(resolve=>setImmediate(resolve))
  await assert.rejects(agg.aggregate(),{code:'GROWTH_AGGREGATION_COOLDOWN'})
  assert.equal(db.calls.length,1)
})
test('SQL review gate: consistent caps, access roles, date guards, no table writes',()=>{
  // STATIC review only; real PostgreSQL execution and query plan are mandatory
  // in staging. This test deliberately does not claim to validate SQL syntax.
  const sql=readFileSync(new URL('../../sql/growth_analysis_reader_recovery_v1.sql',import.meta.url),'utf8')
  assert.match(sql,/SECURITY INVOKER/)
  assert.match(sql,/REVOKE ALL ON FUNCTION .* FROM PUBLIC, anon, authenticated;/)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION .* TO service_role;/)
  assert.match(sql,/p_day >= v_today OR p_day < v_today - 90/)
  assert.ok(sql.includes(`p_day - ${GROWTH_POLICY.lookbackDays}`))
  assert.ok(sql.includes(`v_active > ${GROWTH_POLICY.activeCohortLimit}`))
  assert.ok(sql.includes(`LIMIT ${GROWTH_POLICY.unindexedHistoryLimit+1}`))
  assert.equal((sql.match(/BETWEEN 8 AND 30/g)||[]).length,2)
  assert.equal((sql.match(/BETWEEN 31 AND 90/g)||[]).length,2)
  assert.equal((sql.match(/p_day - previous_day >= 91/g)||[]).length,2)
  const statements=sql.replace(/^\s*--.*$/gm,'')
  assert.doesNotMatch(statements,/\b(?:INSERT INTO|UPDATE public\.|DELETE FROM|TRUNCATE|CREATE INDEX|CREATE TABLE)\b/i)
})
