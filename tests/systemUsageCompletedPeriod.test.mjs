import test from 'node:test'
import assert from 'node:assert/strict'
import { completedUsagePeriod, buildCompletedUsagePeriod, materializeCompletedUsagePeriod, materializeCompletedUsagePeriods } from '../src/services/systemUsageCompletedPeriod.service.js'
const dayEnd = Date.parse('2026-12-14T00:00:00Z')
const monthEnd = Date.parse('2027-01-01T00:00:00Z')
const iso = n=>new Date(n).toISOString()
const coverage = {totals_discrepancy:false}
function sources(end, granularity) {
  const p=completedUsagePeriod(end,granularity), minutes=p.step/60000
  return Array.from({length:p.expected},(_,i)=>({granularity:p.source,bucket_start:iso(p.start+i*p.step),bucket_end:iso(p.start+(i+1)*p.step),request_count:i+1,bytes:(i+1)*10,errors:0,source_rows:minutes/15,payload:{summary_rows:[{count:i+1,bytes:(i+1)*10,errors:0}],top_rows:[],resource_cost_attribution:{coverage},materialization:{version:1,source:p.source==='hour'?'completed_15_minute_snapshots':'completed_hourly_rollups',timezone:'UTC',observed_minutes:minutes,counters_reconciled:true}}}))
}
function builder(rows,granularity,sourceType) {
  assert.equal(sourceType,'rollup')
  const sum=k=>rows.reduce((n,r)=>n+Number(r[k]),0)
  return [{granularity,bucket_start:rows[0].bucket_start,bucket_end:rows.at(-1).bucket_end,request_count:sum('request_count'),bytes:sum('bytes'),errors:sum('errors'),source_rows:sum('source_rows'),payload:{top_rows:[],summary_rows:[{count:sum('request_count'),bytes:sum('bytes'),errors:sum('errors')}],resource_cost_attribution:{coverage}}}]
}
function build(rows, granularity='day',windowEnd=dayEnd,buildRollups=builder){return buildCompletedUsagePeriod({windowEnd,granularity,sourceRows:rows,buildRollups})}
function fixture({existing=false,rows=sources(dayEnd,'day'),fail}={}){
  const calls=[];let saved
  const client={from(table){assert.equal(table,'system_usage_rollups');return {select(c){calls.push(['select',c]);return this},eq(){return this},gte(){return this},lt(){return this},order(){return this},async maybeSingle(){return {data:existing?{id:1}:null,error:fail==='identity'?Error():null}},async limit(n){calls.push(['limit',n]);return {data:rows,error:fail==='source'?Error():null}},async upsert(row,opts){calls.push(['upsert',opts]);saved=row;return {error:fail==='write'?Error():null}}}}}
  return {client,calls,get saved(){return saved},run:(windowEnd=dayEnd,granularity='day')=>materializeCompletedUsagePeriod({client,windowEnd,granularity,buildRollups:builder})}
}
test('UTC calendar boundaries, leap February and year rollover',()=>{
  assert.equal(completedUsagePeriod(dayEnd,'day').expected,24)
  assert.equal(completedUsagePeriod(monthEnd,'month').expected,31)
  assert.equal(completedUsagePeriod(Date.parse('2028-03-01T00:00:00Z'),'month').expected,29)
  assert.equal(completedUsagePeriod(Date.parse('2027-03-01T00:00:00Z'),'month').expected,28)
  assert.equal(completedUsagePeriod(dayEnd,'month'),null)
})
test('daily totals reconcile from 24 verified hours',()=>{const r=build(sources(dayEnd,'day').reverse());assert.equal(r.request_count,300);assert.equal(r.bytes,3000);assert.equal(r.source_rows,96);assert.equal(r.payload.materialization.observed_minutes,1440)})
test('monthly totals reconcile from 31 verified days',()=>{const r=build(sources(monthEnd,'month'),'month',monthEnd);assert.equal(r.request_count,496);assert.equal(r.source_rows,31*96)})
test('missing, duplicate, overlap and legacy source are not finalized',()=>{const rows=sources(dayEnd,'day');const dup=[rows[0],...rows.slice(0,-1)];const overlap=structuredClone(rows);overlap[0].bucket_end=overlap[1].bucket_end;const legacy=structuredClone(rows);delete legacy[0].payload.materialization;for(const r of [rows.slice(1),dup,overlap,legacy])assert.equal(build(r),null)})
test('unverified or partial coverage never finalizes',()=>{for(const key of ['counters_reconciled','observed_minutes','timezone','source']){const rows=sources(dayEnd,'day');rows[0].payload.materialization[key]=null;assert.equal(build(rows),null)}})
test('incorrect source or output counters fail closed',()=>{const rows=sources(dayEnd,'day');rows[0].payload.summary_rows[0].count++;assert.throws(()=>build(rows),/breakdown/);assert.throws(()=>build(sources(dayEnd,'day'),'day',dayEnd,(...args)=>{const r=builder(...args);r[0].bytes++;return r}),/reconcile/)})
test('unsafe integer and negative source counters rejected',()=>{for(const n of [-1,Number.MAX_SAFE_INTEGER+1]){const rows=sources(dayEnd,'day');rows[0].request_count=n;assert.throws(()=>build(rows),/counter/)}})
test('not due performs no database calls',async()=>{const f=fixture();assert.equal((await f.run(dayEnd-3600000)).status,'not_due');assert.equal((await f.run(dayEnd,'month')).status,'not_due');assert.deepEqual(f.calls,[])})
test('persisted row identity survives restart',async()=>{const f=fixture({existing:true});assert.equal((await f.run()).status,'already_present');assert.deepEqual(f.calls,[['select','id']])})
test('bounded source lookup and insert-only write',async()=>{const f=fixture();assert.equal((await f.run()).status,'persisted_or_already_present');assert.ok(f.calls.some(c=>c[0]==='limit'&&c[1]===25));assert.deepEqual(f.calls.at(-1),['upsert',{onConflict:'granularity,bucket_start,bucket_end',ignoreDuplicates:true}]);assert.equal(f.saved.request_count,300)})
test('incomplete source does not write',async()=>{const f=fixture({rows:[]});assert.equal((await f.run()).status,'incomplete');assert.equal(f.saved,undefined)})
test('database errors are not silent success',async()=>{for(const fail of ['identity','source','write'])await assert.rejects(fixture({fail}).run(),/failed/)})
test('orchestration skips non-midnight and isolates day/month failure',async()=>{const f=fixture({fail:'identity'});const errors=[];const args={client:f.client,buildRollups:builder,onError:(g,e)=>errors.push(g)};assert.equal((await materializeCompletedUsagePeriods({...args,windowEnd:dayEnd-3600000})).status,'not_due');assert.deepEqual(f.calls,[]);assert.deepEqual(await materializeCompletedUsagePeriods({...args,windowEnd:monthEnd}),{day:{status:'error'},month:{status:'error'}});assert.deepEqual(errors,['day','month'])})
