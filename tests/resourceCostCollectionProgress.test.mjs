import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getResourceCostCompactData } from '../src/services/resourceCostCompactData.service.js'

const HOUR=3600000, QUARTER=HOUR/4, DAY=24*HOUR
const asOf=new Date('2026-12-16T17:00:00Z')
const end=Number(asOf), start=end-DAY
const iso=n=>new Date(n).toISOString()
const service='srv-test'

function fixture({from=start,to=end,empty=false,fail=false,busy=false}={}) {
  const progress=[], calls=[]
  const db={from(table){calls.push(table);return {select(){return this},eq(){return this},async maybeSingle(){return {data:null,error:null}}}}}
  const readRows=async ({table,from,to,pageSize,onPage,beforePage,timeField})=>{
    calls.push(table)
    const lo=Date.parse(from),hi=Date.parse(to)
    if(table==='render_bandwidth_hourly'){
      await beforePage();await onPage(empty?[]:[{service_id:service,hour_start:iso(lo),total_bytes:10,breakdown_available:false}]);return []
    }
    if(fail)throw new Error('fixture source unavailable')
    if(busy)throw Object.assign(new Error('busy'),{code:'RESOURCE_COST_BUSY'})
    const step=table==='system_usage_rollups'?HOUR:QUARTER
    const endField=table==='system_usage_rollups'?'bucket_end':'window_end'
    const rows=[]
    if(!empty) for(let w=lo;w<hi;w+=step)rows.push({[timeField]:iso(w),[endField]:iso(w+step),request_count:1,bytes:10,errors:0,attribution:null})
    for(let i=0;i<=rows.length;i+=pageSize){await beforePage();const page=rows.slice(i,i+pageSize);await onPage(page);if(page.length<pageSize)break}
    return []
  }
  const opts={from:iso(from),to:iso(to),asOf,client:db,readRows,serviceIds:[service],onProgress(stage,value){assert.equal(stage,'collecting_data');progress.push(value)}}
  return {opts,progress,calls}
}
function assertProgress(values){assert.equal(values[0],5);assert.equal(values.at(-1),60);assert.ok(values.every((n,i)=>Number.isInteger(n)&&n>=5&&n<=60&&(!i||n>values[i-1])))}

test('one full day reports incremental page progress and preserves counters',async()=>{
  const f=fixture();const report=await getResourceCostCompactData(f.opts)
  assertProgress(f.progress);assert.ok(f.progress.length>=10)
  assert.equal(report.days[0].application_windows,96);assert.equal(report.days[0].application_count,96)
  assert.equal(report.days[0].application_bytes,960);assert.equal(report.days[0].application_status,'partial')
  assert.equal(report.totalRender,10)
  assert.deepEqual(f.calls,['render_bandwidth_hourly','system_usage_snapshots','system_usage_daily_summaries','resource_cost_daily_snapshots'])
})
test('multiple days remain monotonic with hourly and quarterly data',async()=>{
  const f=fixture({from:end-9*DAY});const report=await getResourceCostCompactData(f.opts)
  assertProgress(f.progress);assert.equal(report.days.length,9);assert.ok(f.calls.includes('system_usage_rollups'));assert.ok(f.calls.includes('system_usage_snapshots'))
})
test('empty source completes collection without claiming coverage',async()=>{
  const f=fixture({empty:true});const report=await getResourceCostCompactData(f.opts)
  assertProgress(f.progress);assert.equal(report.days[0].application_windows,0);assert.equal(report.days[0].application_status,'missing');assert.equal(report.totalRender,null)
})
test('partial source failure preserves coverage warning',async()=>{
  const f=fixture({fail:true});const report=await getResourceCostCompactData(f.opts)
  assertProgress(f.progress);assert.equal(report.days[0].application_status,'partial_or_unavailable');assert.ok(report.coverage.issues.some(x=>x.source==='application'))
})
test('memory guard error still stops before collection completion',async()=>{
  const f=fixture({busy:true});await assert.rejects(getResourceCostCompactData(f.opts),{code:'RESOURCE_COST_BUSY'});assert.ok(f.progress.at(-1)<60)
})
test('partial day skips daily archive and still completes collection',async()=>{
  const f=fixture({from:end-2*HOUR});const report=await getResourceCostCompactData(f.opts)
  assertProgress(f.progress);assert.equal(report.days[0].application_windows,8);assert.equal(report.days[0].full_day,false);assert.ok(!f.calls.includes('resource_cost_daily_snapshots'))
})
