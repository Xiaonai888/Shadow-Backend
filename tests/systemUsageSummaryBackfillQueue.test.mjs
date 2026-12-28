import test from 'node:test'
import assert from 'node:assert/strict'
import { createSystemUsageSummaryBackfillQueue } from '../src/services/systemUsageSummaryBackfillQueue.service.js'
import { buildSystemUsageDailySummary } from '../src/services/systemUsageDailySummaryBuilder.service.js'
process.env.SUPABASE_URL ||= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-only-key'
const { refreshSystemUsageDailySummary } = await import('../src/services/systemUsageDailySummaryRefresh.service.js')

const day = '2026-12-12', sourceKind = 'observed_aggregates'
const start = Date.parse('2026-12-11T17:00:00Z'), tickMs = 900000
const iso = ms => new Date(ms).toISOString()
const hash = n => n.toString(16).padStart(64, '0')
function fixture(n = 96) {
  const archives = Array.from({length:n}, (_,i) => {
    const totals = {count:i+1,bytes:100+i,errors:i%2}
    const entry = { archive_key:hash(i+1),source_kind:sourceKind,window_from:iso(start+i*tickMs),window_to:iso(start+(i+1)*tickMs),object_path:`a${i}`,manifest:{sha256:hash(i+1000)},source_rows:1,group_count:1,totals,source_complete:false,coverage:{event_level_complete:false} }
    const recovered = {from:entry.window_from,to:entry.window_to,manifest_sha256:entry.manifest.sha256,summary:{complete_group_list:true,source_rows:1,group_count:1,totals,groups:[{dimensions:{provider:'supabase',feature:'test'},counters:totals}]}}
    return {entry,recovered}
  })
  let saved = null, reads = [], writes = 0
  const deps = {
    listArchives:async({offset,limit})=>({rows:archives.slice(offset,offset+limit).map(a=>a.entry),total_archives:archives.length,next_offset:offset+limit<archives.length?offset+limit:null}),
    readSummaryIdentity:async()=>saved,
    readSummary:async()=>saved,
    readArchive:async({path})=>{reads.push(path);return {recovered:archives.find(a=>a.entry.object_path===path).recovered}},
    saveSummary:async summary=>{writes++;saved=summary;return summary},
  }
  return {archives,deps,reads,get saved(){return saved},get writes(){return writes},run:(maxArchiveReads)=>refreshSystemUsageDailySummary({day,sourceKind,maxArchiveReads},deps)}
}

test('96 archives finish in 24 batches, each at most four reads, exact same canonical summary',async()=>{
  const f=fixture()
  for(let i=1;i<=24;i++){
    const r=await f.run(4)
    assert.equal(f.reads.length,i*4)
    assert.equal(r.archived_windows,i*4)
    assert.equal(r.remaining_archives,96-i*4)
    assert.equal(r.status,i===24?'saved':'deferred')
  }
  assert.equal(new Set(f.reads).size,96)
  assert.deepEqual(f.saved,buildSystemUsageDailySummary({day,sourceKind,archives:f.archives}))
  assert.equal((await f.run(4)).status,'unchanged')
  assert.equal(f.reads.length,96)
})
test('partial saved prefix survives restart and picks only remaining archives',async()=>{
  const f=fixture(7);await f.run(4)
  const r=await refreshSystemUsageDailySummary({day,sourceKind,maxArchiveReads:4},{...f.deps})
  assert.equal(r.status,'saved');assert.equal(f.reads.length,7);assert.equal(f.writes,2)
})
test('failed archive read cannot save a partially verified batch',async()=>{
  const f=fixture(8);await f.run(4);const before=f.saved
  const read=f.deps.readArchive;f.deps.readArchive=async options=>{if(options.path==='a6')throw Error('offline');return read(options)}
  await assert.rejects(f.run(4),/offline/);assert.equal(f.writes,1);assert.equal(f.saved,before)
  f.deps.readArchive=read;assert.equal((await f.run(4)).status,'saved');assert.equal(f.writes,2)
})
test('manual refresh retains the original default full-build behavior',async()=>{
  const f=fixture(9);assert.equal((await f.run()).status,'saved');assert.equal(f.reads.length,9);assert.equal(f.writes,1)
})
test('invalid budgets fail before archive reads or writes',async()=>{
  const f=fixture(1);for(const n of [0,-1,513,1.5])await assert.rejects(f.run(n),/budget/);assert.equal(f.reads.length,0);assert.equal(f.writes,0)
})
test('one bounded batch per existing tick, fair requeue and duplicate suppression',async()=>{
  const calls=[];const q=createSystemUsageSummaryBackfillQueue({refresh:async options=>{calls.push(options);return {status:calls.length===1?'deferred':'saved'}}})
  assert.equal(q.enqueue(day),true);assert.equal(q.enqueue(day),false);q.enqueue('2026-12-11')
  await q.tick(start);assert.equal((await q.tick(start+1)).status,'idle');await q.tick(start+tickMs);await q.tick(start+2*tickMs)
  assert.deepEqual(calls.map(x=>x.day),[day,'2026-12-11',day]);assert.ok(calls.every(x=>x.maxArchiveReads===4));assert.equal((await q.tick(start+3*tickMs)).status,'idle')
})
test('slow refresh cannot overlap next tick',async()=>{
  let resolve;const pending=new Promise(r=>resolve=r);let calls=0
  const q=createSystemUsageSummaryBackfillQueue({refresh:async()=>{calls++;return pending}});q.enqueue(day);q.enqueue('2026-12-11')
  const first=q.tick(start);assert.equal(q.enqueue(day),false);assert.equal((await q.tick(start+tickMs)).status,'idle');assert.equal(calls,1);resolve({status:'saved'});await first;await q.tick(start+2*tickMs);assert.equal(calls,2)
})
test('failures do not tight-loop or block other days; rediscovery can retry',async()=>{
  let calls=0;const errors=[];const q=createSystemUsageSummaryBackfillQueue({refresh:async()=>{if(++calls===1)throw Error('offline');return {status:'saved'}},onError:(d,e)=>errors.push([d,e.message])})
  q.enqueue(day);q.enqueue('2026-12-11');assert.equal((await q.tick(start)).status,'error');assert.equal((await q.tick(start+1)).status,'idle');await q.tick(start+tickMs);assert.deepEqual(errors,[[day,'offline']]);assert.equal(q.enqueue(day),true);await q.tick(start+2*tickMs);assert.equal(calls,3)
})
test('queue memory cap and invalid date validation',async()=>{
  const q=createSystemUsageSummaryBackfillQueue({refresh:async()=>({status:'saved'})});for(let i=1;i<=14;i++)assert.equal(q.enqueue(`2026-12-${String(i).padStart(2,'0')}`),true);assert.equal(q.enqueue('2026-12-15'),false);assert.throws(()=>q.enqueue('2026-02-30'),/date/);await q.tick(start);assert.equal(q.enqueue('2026-12-15'),true)
})

test('busy daily refresh is retried once on a later slot, after other queued days',async()=>{
  const calls=[]
  const q=createSystemUsageSummaryBackfillQueue({refresh:async options=>{
    calls.push(options)
    return {status:calls.length===1?'busy':'saved'}
  }})
  q.enqueue(day);q.enqueue('2026-12-11')
  assert.equal((await q.tick(start)).status,'busy')
  assert.equal((await q.tick(start+1)).status,'idle')
  await q.tick(start+tickMs)
  await q.tick(start+2*tickMs)
  assert.deepEqual(calls.map(x=>x.day),[day,'2026-12-11',day])
  assert.ok(calls.every(x=>x.maxArchiveReads===4))
})

test('logging failure cannot break queue or increase request attempts',async()=>{
  let attempts=0
  const q=createSystemUsageSummaryBackfillQueue({refresh:async()=>{attempts++;throw Error('offline')},onError:()=>{throw Error('logger failed')}})
  q.enqueue(day)
  assert.deepEqual(await q.tick(start),{status:'error',day})
  assert.equal((await q.tick(start+100)).status,'idle')
  assert.equal(attempts,1)
  assert.equal(q.enqueue(day),true)
})
