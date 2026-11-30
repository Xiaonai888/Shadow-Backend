import test from 'node:test'
import assert from 'node:assert/strict'
import { getResourceCostCompactData } from '../src/services/resourceCostCompactData.service.js'
import { compactReportEntries, prepareResourceCostCompactDownload } from '../src/services/resourceCostCompactExport.service.js'
import { readFile } from 'node:fs/promises'

const HOUR=3600000, DAY=24*HOUR, QUARTER=HOUR/4
const asOf=new Date('2026-11-30T17:00:00Z')
const client={from(table){return {select(){return this},eq(){return this},async maybeSingle(){return {data:null,error:null}}}}}
function fixture({empty=false,guardFailure=false}={}) {
  return async ({table,from,to,onPage,beforePage,pageSize})=>{
    beforePage?.()
    if (guardFailure) throw Object.assign(new Error('Busy'),{code:'RESOURCE_COST_BUSY'})
    if (empty) return []
    const render=table==='render_bandwidth_hourly', rollup=table==='system_usage_rollups', step=render||rollup?HOUR:QUARTER
    const rows=[]
    for (let t=Date.parse(from);t<Date.parse(to);t+=step) {
      const start=new Date(t).toISOString(), end=new Date(t+step).toISOString()
      if (render) rows.push({service_id:'srv-test',hour_start:start,total_bytes:1000,http_response_bytes:400,service_initiated_bytes:600,websocket_response_bytes:0,private_link_bytes:0,breakdown_available:true})
      else rows.push({[rollup?'bucket_start':'window_start']:start,[rollup?'bucket_end':'window_end']:end,request_count:10,bytes:100,errors:1,attribution:{version:1,rows:[{feature:'reader',kind:'http_response',direction:'outbound',dependency:'HTTP',entry_point:'public_api',classification:'exact_route',route:'GET /api/read/123',target:'CLIENT',count:6,bytes:60,errors:1},{feature:'background',kind:'external_request',direction:'outbound',dependency:'SUPABASE',entry_point:'background',classification:'exact_route',route:'BACKGROUND',target:'GET /rest/v1/stories',count:2,bytes:20,errors:0}]}})
    }
    for (let i=0;i<rows.length;i+=pageSize) {beforePage?.();await onPage(rows.slice(i,i+pageSize))}
    return []
  }
}
const options=(days,readRows=fixture())=>({from:new Date(+asOf-days*DAY).toISOString(),to:asOf.toISOString(),asOf,client,readRows,serviceIds:['srv-test']})
for (const days of [1,7,30]) test(`${days} days: totals and bounded rankings`,async()=>{
  const report=await getResourceCostCompactData(options(days))
  assert.equal(report.days.length,days)
  assert.equal(report.hours.length,days*24)
  assert.equal(report.totalRender,days*24*1000)
  assert.equal(report.selectedRender,report.totalRender)
  const windows=report.days.reduce((a,d)=>a+d.application_windows,0)
  assert.equal(report.attribution.totals.count,windows*10)
  assert.equal(report.attribution.unknown.count,windows*2)
  assert.equal(report.attribution.featureTotals.bytes,report.attribution.totals.bytes)
  assert.equal(report.attribution.byBytes[0].route,'GET /api/read/:id')
  assert.equal(report.attribution.background.length,1)
  assert.equal(report.attribution.byRequests.length,2)
  assert.ok(report.days.every(d=>d.render_status==='observed_hours'))
  assert.equal(report.coverage.verified_invoice_available,false)
  const entries=compactReportEntries(report)
  const size=entries.reduce((a,[,parts])=>a+Buffer.byteLength([...parts()].join('')),0)
  assert.ok(size<1000000)
})
test('missing is not zero',async()=>{
  const report=await getResourceCostCompactData(options(1,fixture({empty:true})))
  assert.equal(report.totalRender,null)
  assert.equal(report.days[0].application_bytes,null)
  assert.equal(report.days[0].render_status,'missing')
  assert.match([...compactReportEntries(report)[0][1]()].join(''),/Application observations unavailable/)
})
test('memory guard failure is not swallowed',async()=>{
  await assert.rejects(getResourceCostCompactData(options(1,fixture({guardFailure:true}))),{code:'RESOURCE_COST_BUSY'})
})
test('real streaming ZIP writer',async()=>{
  const file=await prepareResourceCostCompactDownload(options(30))
  try {
    const bytes=await readFile(file.path)
    assert.equal(bytes.readUInt32LE(0),0x04034b50)
    assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50)
    assert.equal(bytes.length,file.size)
    assert.ok(file.size<1000000)
  } finally {await file.cleanup()}
})
test('full-day archive can replace missing provider hours without double counting',async()=>{
  const db={from(table){return {select(){return this},eq(){return this},async maybeSingle(){return table==='resource_cost_daily_snapshots'?{data:{payload:{render_total_bytes:5000,render_observed_service_hours:24,render_coverage:'complete'}},error:null}:{data:null,error:null}}}}}
  const report=await getResourceCostCompactData({...options(1,fixture({empty:true})),client:db})
  assert.equal(report.totalRender,null)
  assert.equal(report.selectedRender,5000)
  assert.equal(report.days[0].selected_render_source,'saved_daily_snapshot')
})
