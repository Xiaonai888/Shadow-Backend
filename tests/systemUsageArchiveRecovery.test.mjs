import test from 'node:test'
import assert from 'node:assert/strict'
import { createSystemUsageArchiveRecoveryGate, scanRecentSystemUsageArchives } from '../src/services/systemUsageArchiveRecovery.service.js'
const T = 900000, now = Date.parse('2026-12-16T08:00:00Z'), iso = n => new Date(n).toISOString()
const snapshot = (n=0) => ({window_start:iso(now-(n+1)*T),window_end:iso(now-n*T),request_count:12,bytes:100,errors:1})
const key = row => `${row.window_start}:${row.window_end}`
const indexed = row => ({source_kind:'observed_aggregates',window_from:row.window_start,window_to:row.window_end})
function fixture({rows=[snapshot()], entries=[], fail=false, noVerify=false, count=entries.length, next=null, readError=null}={}) {
  const calls=[], preserved=new Map(), retryAfter=new Map(), failures=[]
  const client={from(table){calls.push(table);return {select(){return this},gte(){return this},lte(){return this},order(){return this},async limit(n){assert.equal(n,8);return {data:rows,error:readError}}}}}
  const run=(at=now)=>scanRecentSystemUsageArchives({now:at,client,preserved,retryAfter,
    listArchives:async()=>{calls.push('index');return {rows:entries,total_archives:count,next_offset:next}},
    persistArchive:async s=>{calls.push('repair');if(fail)throw Error('offline');if(!noVerify)preserved.set(`${iso(s.windowStart)}:${iso(s.windowEnd)}`,true)},
    onFailure:(s,e)=>failures.push(e.message)})
  return {run,calls,preserved,retryAfter,failures}
}
test('healthy scan runs at startup and every thirty minutes, not each tick',async()=>{
 let calls=0;const g=createSystemUsageArchiveRecoveryGate({scan:async()=>{calls++;return {pending:false}}});assert.equal((await g.run(now)).status,'healthy');assert.equal((await g.run(now+T)).status,'idle');assert.equal((await g.run(now+2*T)).status,'healthy');assert.equal(calls,2)
})
test('new archive failure forces next tick, but not duplicate same tick',async()=>{
 let calls=0;const g=createSystemUsageArchiveRecoveryGate({scan:async()=>{calls++;return {pending:false}}});await g.run(now);g.markPending();assert.equal((await g.run(now+1)).status,'idle');await g.run(now+T);assert.equal(calls,2)
})
test('pending repair retries next tick and then slows down after healthy result',async()=>{
 let calls=0;const g=createSystemUsageArchiveRecoveryGate({scan:async()=>({pending:++calls===1})});assert.equal((await g.run(now)).status,'pending');assert.equal((await g.run(now+T)).status,'healthy');assert.equal((await g.run(now+2*T)).status,'idle')
})
test('scan error retries next tick',async()=>{
 let calls=0,errors=0;const g=createSystemUsageArchiveRecoveryGate({scan:async()=>{if(++calls===1)throw Error('offline');return {pending:false}},onError:()=>errors++});assert.equal((await g.run(now)).status,'error');assert.equal((await g.run(now+T)).status,'healthy');assert.equal(errors,1)
})
test('concurrent ticks do not overlap and new pending signal is retained',async()=>{
 let finish;const g=createSystemUsageArchiveRecoveryGate({scan:()=>new Promise(r=>{finish=r})});const a=g.run(now);g.markPending();assert.equal((await g.run(now+T)).status,'idle');finish({pending:false});assert.equal((await a).status,'pending')
})
test('existing index prevents repair and clears retry marker',async()=>{
 const r=snapshot(), f=fixture({entries:[indexed(r)]});f.retryAfter.set(key(r),now+T);assert.deepEqual(await f.run(),{pending:false,attempted:0,repaired:0,inspected:1});assert.equal(f.preserved.has(key(r)),true);assert.equal(f.retryAfter.size,0)
})
test('missing index is repaired despite stale RAM marker',async()=>{
 const f=fixture();f.preserved.set(key(snapshot()),true);assert.deepEqual(await f.run(),{pending:false,attempted:1,repaired:1,inspected:1});assert.equal(f.calls.filter(x=>x==='repair').length,1)
})
test('repair budget is two and remaining windows stay pending',async()=>{
 const f=fixture({rows:[snapshot(0),snapshot(1),snapshot(2)]});assert.deepEqual(await f.run(),{pending:true,attempted:2,repaired:2,inspected:3})
})
test('failure is pending with retry backoff',async()=>{
 const f=fixture({fail:true});assert.equal((await f.run()).pending,true);assert.equal(f.retryAfter.get(key(snapshot())),now+300000);assert.equal((await f.run(now+1000)).attempted,0);assert.deepEqual(f.failures,['offline'])
})
test('unverified persistence cannot count as repaired',async()=>{
 const f=fixture({noVerify:true});const r=await f.run();assert.equal(r.repaired,0);assert.equal(r.pending,true)
})
test('incomplete index, duplicate index, duplicate snapshots and invalid counters fail before repair',async()=>{
 for(const options of [{count:1},{next:1},{entries:[indexed(snapshot()),indexed(snapshot())]},{rows:[snapshot(),snapshot()]},{rows:[snapshot(),{...snapshot(1),request_count:null}]},{rows:Array.from({length:8},(_,i)=>snapshot(i))}]){const f=fixture(options);await assert.rejects(f.run());assert.ok(!f.calls.includes('repair'))}
})
test('database failures do not perform repair',async()=>{const f=fixture({readError:Error('offline')});await assert.rejects(f.run(),/snapshot read failed/);assert.ok(!f.calls.includes('repair'))})
