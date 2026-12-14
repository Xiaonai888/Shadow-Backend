import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSystemUsageHistorySummary, readHistorySummaryRows } from '../src/services/systemUsageHistorySummary.service.js'
const M=60000,Q=15*M,H=60*M,D=24*H
const base=Date.parse('2026-12-01T00:00:00Z'),iso=n=>new Date(n).toISOString()
function roll(start,kind='day',count=10) {
  const step=kind==='day'?D:H
  return {granularity:kind,bucket_start:iso(start),bucket_end:iso(start+step),request_count:count,bytes:count*10,errors:1,source_rows:step/Q,
    materialization:{version:1,timezone:'UTC',source:kind==='day'?'completed_hourly_rollups':'completed_15_minute_snapshots',counters_reconciled:true,observed_minutes:step/M},attribution_discrepancy:false}
}
function snap(start,count=2,minutes=15) {return {window_start:iso(start),window_end:iso(start+Q),request_count:count,bytes:count*10,errors:0,interval_minutes:15,available_minutes:minutes}}
function fixture(data={},at=base+32*D) {
  const calls=[]
  const run=(from,to)=>buildSystemUsageHistorySummary({from:iso(from),to:iso(to)}, {now:()=>at,
    readRows:async({kind,gaps})=>{calls.push({kind,gaps});return data[kind]||[]},
    readLive:async range=>{calls.push({kind:'live',range});return data.live||[]}})
  return {run,calls}
}
test('7 complete UTC days read exactly 7 daily records, no lower-tier queries',async()=>{
  const f=fixture({day:Array.from({length:7},(_,i)=>roll(base+i*D))});const r=await f.run(base,base+7*D)
  assert.equal(r.totals.requests,70);assert.equal(r.series.length,7);assert.equal(r.coverage.partial,false);assert.deepEqual(f.calls.map(x=>x.kind),['day'])
})
test('24-hour range uses 24 hourly records',async()=>{
  const f=fixture({hour:Array.from({length:24},(_,i)=>roll(base+i*H,'hour'))});const r=await f.run(base,base+D)
  assert.equal(r.series.length,24);assert.equal(r.totals.requests,240);assert.deepEqual(f.calls.map(x=>x.kind),['hour'])
})
test('30 UTC days use 30 daily records',async()=>{
  const f=fixture({day:Array.from({length:30},(_,i)=>roll(base+i*D))});const r=await f.run(base,base+30*D)
  assert.equal(r.series.length,30);assert.equal(r.totals.requests,300);assert.equal(f.calls.length,1)
})
test('Cambodia offset edges use only contained hourly windows, no double counting',async()=>{
  const from=base+17*H,to=from+2*D;const f=fixture({day:[roll(base),roll(base+D),roll(base+2*D)],hour:Array.from({length:72},(_,i)=>roll(base+i*H,'hour',1))});const r=await f.run(from,to)
  assert.equal(r.totals.requests,34);assert.equal(r.coverage.source_windows.day,1);assert.equal(r.coverage.source_windows.hour,24);assert.equal(r.coverage.partial,false);assert.equal(r.series.length,3)
  assert.deepEqual(f.calls[1].gaps,[{start:from,end:base+D},{start:base+2*D,end:to}])
})
test('missing day falls back to hour and only missing hour to snapshots',async()=>{
  const from=base,to=base+2*D;const f=fixture({day:[roll(base)],hour:[roll(base+D,'hour')],snapshot:[snap(base),snap(base+D+H),snap(base+D+H+Q)]});const r=await f.run(from,to)
  assert.equal(r.totals.requests,24);assert.equal(r.coverage.source_windows.snapshot,2);assert.equal(r.coverage.partial,true)
})
test('partial snapshots preserve observed counters and mark unknown minutes',async()=>{
  const f=fixture({snapshot:[snap(base,3,8)]});const r=await f.run(base,base+Q)
  assert.equal(r.totals.requests,3);assert.equal(r.coverage.missing_minutes,7);assert.equal(r.coverage.partial_snapshot_windows,1);assert.equal(r.series[0].observed_minutes,8);assert.equal(r.series[0].partial,true)
})
test('legacy snapshot retains counters but does not claim coverage',async()=>{
  const s=snap(base,4);delete s.available_minutes;const f=fixture({snapshot:[s]});const r=await f.run(base,base+Q);assert.equal(r.totals.requests,4);assert.equal(r.coverage.missing_minutes,15)
})
test('unverified rollup never masks source snapshot',async()=>{
  const bad=roll(base,'hour',99);bad.materialization.counters_reconciled=false;const f=fixture({hour:[bad],snapshot:[snap(base)]});const r=await f.run(base,base+D);assert.equal(r.totals.requests,2);assert.equal(r.coverage.source_windows.hour,0)
})
test('custom edge excludes containing snapshot, no prorating',async()=>{
  const f=fixture({snapshot:[snap(base),snap(base+Q),snap(base+2*Q)]});const r=await f.run(base+M,base+2*Q+M);assert.equal(r.totals.requests,2);assert.equal(r.coverage.missing_minutes,15)
})
test('all unknown remains null rather than zero',async()=>{const r=await fixture().run(base,base+D);assert.equal(r.totals.requests,null);assert.ok(r.series.every(x=>x.count===null));assert.equal(r.coverage.partial,true)})
test('actual recorded zero is not missing',async()=>{const r=await fixture({snapshot:[snap(base,0)]}).run(base,base+Q);assert.equal(r.totals.requests,0);assert.equal(r.coverage.partial,false)})
test('live only fills uncovered recent minutes and is bounded to 15 minutes',async()=>{
  const at=base+Q+5*M;const f=fixture({snapshot:[snap(base,7,8)],live:[{started_at:base+10*M,ended_at:base+11*M,count:90,bytes:1,errors:0},{started_at:base+Q,ended_at:base+Q+M,count:2,bytes:20,errors:0}]},at);const r=await f.run(base,at)
  assert.equal(r.totals.requests,9);assert.equal(r.coverage.source_windows.live,1);assert.equal(r.coverage.missing_minutes,11);const range=f.calls.at(-1).range;assert.ok(range.to-range.from<=Q)
})
test('duplicate eligible windows fail closed',async()=>{await assert.rejects(fixture({snapshot:[snap(base),snap(base)]}).run(base,base+Q),/Duplicate/)})
test('invalid counters fail closed',async()=>{await assert.rejects(fixture({snapshot:[snap(base,-1)]}).run(base,base+Q),/counter/)})
test('invalid, oversized and future ranges reject without database calls',async()=>{const f=fixture();for(const args of [[base,base],[base,base+32*D],[base+33*D,base+34*D]])await assert.rejects(f.run(...args));assert.equal(f.calls.length,0)})
test('query projects counters and verification only, with gap filtering',async()=>{
  const calls=[];const chain={select(c){calls.push(['select',c]);return this},gte(...a){calls.push(['gte',...a]);return this},lte(...a){calls.push(['lte',...a]);return this},eq(...a){calls.push(['eq',...a]);return this},or(a){calls.push(['or',a]);return this},order(){return this},async range(...a){calls.push(['range',...a]);return {data:[],error:null}}};const client={from(t){calls.push(['table',t]);return chain}}
  await readHistorySummaryRows({client,kind:'hour',gaps:[{start:base,end:base+H},{start:base+2*H,end:base+3*H}]});assert.equal(calls[0][1],'system_usage_rollups');assert.ok(calls[1][1].includes('materialization:payload->materialization'));assert.ok(!calls[1][1].split(',').includes('payload'));assert.ok(calls.some(c=>c[0]==='or'));assert.deepEqual(calls.at(-1),['range',0,3])
})
test('database failures reject, not zero totals',async()=>{const chain={select(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},async range(){return {error:new Error('offline')}}};await assert.rejects(readHistorySummaryRows({client:{from:()=>chain},kind:'day',gaps:[{start:base,end:base+D}]}),/database lookup failed/)})
test('long fallback scan pages compact snapshot metadata, not full payload',async()=>{
  const rows=Array.from({length:700},(_,i)=>snap(base+i*Q));const pages=[];const selects=[];
  const chain={select(c){selects.push(c);return this},gte(){return this},lte(){return this},order(){return this},async range(a,b){pages.push([a,b]);return {data:rows.slice(a,b+1),error:null}}};
  const got=await readHistorySummaryRows({client:{from:()=>chain},kind:'snapshot',gaps:[{start:base,end:base+700*Q}]});assert.equal(got.length,700);assert.deepEqual(pages,[[0,499],[500,700]]);assert.ok(selects.every(c=>!c.split(',').includes('payload')))
})
test('fragmented gaps use bounded scan rather than one query per missing interval',async()=>{
  let calls=0;const chain={select(){return this},gte(){return this},lte(){return this},eq(){return this},or(){throw Error('must not create oversized filter')},order(){return this},async range(){calls++;return {data:[],error:null}}};
  const gaps=Array.from({length:9},(_,i)=>({start:base+i*2*H,end:base+(i*2+1)*H}));await readHistorySummaryRows({client:{from:()=>chain},kind:'hour',gaps});assert.equal(calls,1)
})
test('unexpected excess rows fail closed rather than truncate silently',async()=>{
  const chain={select(){return this},gte(){return this},lte(){return this},eq(){return this},order(){return this},async range(){return {data:[roll(base,'hour'),roll(base,'hour')],error:null}}};await assert.rejects(readHistorySummaryRows({client:{from:()=>chain},kind:'hour',gaps:[{start:base,end:base+H}]}),/expected bucket count/)
})
