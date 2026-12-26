import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createDailySnapshotService, createGrowthTask } from './dailySnapshot.service.js'
import { createReaderRetentionService, normalizeRetention } from './readerRetention.service.js'
import { createSnapshotCleanupService } from './snapshotCleanup.service.js'
import { GROWTH_POLICY, shiftDay } from './growthConfig.js'

const now=Date.parse('2026-12-26T08:00:00Z'), clock=()=>now, day='2026-12-25'
const metrics=(date=day)=>({date,source:'reader_daily_activity',coverage:'observed_history',history_method:'indexed_predecessor',
  partial_reason:null,lookback_days:180,active_readers:10,registrations:3,new_readers:2,returning_readers:6,
  recovered_readers:3,unclassified_readers:2,recovered_7_29:1,recovered_30_89:1,recovered_90_plus:1})
const stored=(date=day)=>{const {date:_,...rest}=metrics(date);return {snapshot_date:date,captured_at:'2026-12-26T01:00:00Z',...rest}}
function fakeDb({initial=[],failRead=false,failWrite=false,noPersist=false,conflict=false,rpcResult}={}) {
  const rows=new Map(initial.map(row=>[row.snapshot_date,row]))
  const calls=[]
  const db={
    from(table) {
      assert.equal(table,'shadow_growth_daily_snapshots')
      let where=null,start=null,end=null,limit=null,write=null,single=false
      const q={
        select(fields){assert.ok(!fields.includes('*'));calls.push(['select',fields]);return q},
        eq(key,value){assert.equal(key,'snapshot_date');where=value;return q},
        gte(key,value){assert.equal(key,'snapshot_date');start=value;return q},
        lte(key,value){assert.equal(key,'snapshot_date');end=value;return q},
        order(key,opts){assert.equal(key,'snapshot_date');assert.equal(opts.ascending,true);return q},
        limit(n){limit=n;calls.push(['limit',n]);return q},
        maybeSingle(){single=true;return q},
        upsert(row,opts){assert.deepEqual(opts,{onConflict:'snapshot_date',ignoreDuplicates:true});write=row;calls.push(['upsert',row]);return q},
        abortSignal(signal){assert.ok(signal instanceof AbortSignal);return q},
        then(resolve,reject){
          return Promise.resolve().then(()=>{
            if(write) {
              if(failWrite)return {data:null,error:{code:'42501'}}
              if(!noPersist&&!rows.has(write.snapshot_date))rows.set(write.snapshot_date,conflict?stored(write.snapshot_date):{...write,captured_at:'2026-12-26T01:00:00Z'})
              return {data:null,error:null}
            }
            if(failRead)return {data:null,error:{code:'PGRST205'}}
            if(single){assert.equal(limit,1);return {data:rows.get(where)??null,error:null}}
            assert.ok(start&&end&&limit<=90)
            return {data:[...rows.values()].filter(r=>r.snapshot_date>=start&&r.snapshot_date<=end).sort((a,b)=>a.snapshot_date.localeCompare(b.snapshot_date)).slice(0,limit),error:null}
          }).then(resolve,reject)
        },
      }
      return q
    },
    rpc(name,args){calls.push(['rpc',name,args]);return Promise.resolve(typeof rpcResult==='function'?rpcResult(name,args):rpcResult)},
  }
  return {db,calls,rows}
}
function source(overrides={}) {
  let count=0
  return {get count(){return count},async aggregate(d){count++;return {reader_metrics:{...metrics(d),...overrides}}}}
}
const retentionRows=(target=day)=>[1,7,30].map(horizon=>({horizon,cohort_date:shiftDay(target,-horizon),target_date:target,status:'observed',reason:null,cohort_count:10,returned_count:3}))
const cleanupRow={status:'completed',cutoff:shiftDay('2026-12-26',-90),snapshots_deleted:100,retention_deleted:90,more_pending:true}

test('snapshot inserts only whitelisted counts, reads back, and skips aggregation on subsequent capture',async()=>{
  const {db,calls}=fakeDb(),aggregator=source({user_ids:['private']})
  const service=createDailySnapshotService({db,clock,aggregator})
  const first=await service.capture()
  assert.equal(first.status,'persisted')
  assert.equal(first.snapshot.reader_metrics.active_readers,10)
  assert.equal((await service.capture()).status,'existing')
  assert.equal(aggregator.count,1)
  const inserts=calls.filter(c=>c[0]==='upsert')
  assert.equal(inserts.length,1)
  assert.equal(Object.hasOwn(inserts[0][1],'user_ids'),false)
})
test('concurrent capture shares one job and preserves a racing writer',async()=>{
  const {db,calls}=fakeDb({conflict:true}),aggregator=source({registrations:4})
  const s=createDailySnapshotService({db,clock,aggregator})
  const [a,b]=await Promise.all([s.capture(),s.capture()])
  assert.deepEqual(a,b);assert.equal(a.snapshot.reader_metrics.registrations,3)
  assert.equal(calls.filter(c=>c[0]==='upsert').length,1)
})
test('partial recovery remains null, not zero',async()=>{
  const {db}=fakeDb()
  const aggregator=source({coverage:'partial',history_method:'none',partial_reason:'ACTIVE_COHORT_LIMIT',active_readers:10001,
    new_readers:null,returning_readers:null,recovered_readers:null,unclassified_readers:null,recovered_7_29:null,recovered_30_89:null,recovered_90_plus:null})
  const result=await createDailySnapshotService({db,clock,aggregator}).capture()
  assert.equal(result.snapshot.coverage,'partial')
  assert.equal(result.snapshot.reader_metrics.recovered_readers,null)
})
test('read failures preserve stage and SQL code, do not aggregate',async()=>{
  const {db}=fakeDb({failRead:true}),aggregator=source()
  await assert.rejects(createDailySnapshotService({db,clock,aggregator}).capture(),{code:'GROWTH_DB_FAILED',stage:'snapshot_read',dbCode:'PGRST205'})
  assert.equal(aggregator.count,0)
})
test('write errors and absent readback are not success',async()=>{
  for(const opts of [{failWrite:true},{noPersist:true}]){
    const {db}=fakeDb(opts)
    await assert.rejects(createDailySnapshotService({db,clock,aggregator:source()}).capture(),
      {code:opts.failWrite?'GROWTH_DB_FAILED':'GROWTH_SNAPSHOT_NOT_PERSISTED'})
  }
})
test('bounded read-only list keeps missing days and rejects invalid range',async()=>{
  const {db,calls}=fakeDb({initial:[stored()]})
  const s=createDailySnapshotService({db,clock,aggregator:source()})
  const result=await s.list({days:7})
  assert.equal(result.snapshots.length,1);assert.equal(result.missing_days.length,6)
  assert.equal(result.missing_days[0],'2026-12-19')
  assert.ok(calls.some(c=>c[0]==='limit'&&c[1]===7))
  assert.ok(calls.every(c=>c[0]!=='upsert'))
  assert.throws(()=>s.list({days:91}),/GROWTH_INVALID_PERIOD/)
  assert.throws(()=>s.list({days:90,end:'2026-12-24'}),/GROWTH_DATE_OUT_OF_RANGE/)
  assert.throws(()=>s.capture('2026-12-26'),/GROWTH_DATE_OUT_OF_RANGE/)
})
test('snapshot list empty is missing, not fabricated zero',async()=>{
  const {db}=fakeDb()
  const result=await createDailySnapshotService({db,clock,aggregator:source()}).list({days:90})
  assert.equal(result.snapshots.length,0);assert.equal(result.missing_days.length,90)
})
test('retention D1/D7/D30 uses exact target day and correct rates',async()=>{
  const {db,calls}=fakeDb({rpcResult:{data:retentionRows(),error:null}})
  const result=await createReaderRetentionService({db,clock}).measure()
  assert.deepEqual(result.results.map(r=>[r.horizon,r.cohort_date,r.rate_percent]),[[1,'2026-12-24',30],[7,'2026-12-18',30],[30,'2026-11-25',30]])
  assert.deepEqual(calls,[['rpc','get_shadow_growth_retention_v1',{p_target:day}]])
})
test('retention distinguishes genuine zero, zero cohort, and unavailable',()=>{
  const rows=retentionRows()
  rows[0].returned_count=0;rows[1].cohort_count=0;rows[1].returned_count=0
  Object.assign(rows[2],{status:'unavailable',reason:'COHORT_SNAPSHOT_MISSING',cohort_count:null,returned_count:null})
  assert.deepEqual(normalizeRetention(rows,day).map(r=>r.rate_percent),[0,null,null])
})
test('retention rejects malformed horizons, dates and counts; strips extra IDs',()=>{
  for(const mutation of [r=>r[1].horizon=1,r=>r[1].returned_count=11,r=>r[1].cohort_date=day,r=>r[1].cohort_count=10001]){
    const rows=retentionRows();mutation(rows)
    assert.throws(()=>normalizeRetention(rows,day),/GROWTH_INVALID_RETENTION/)
  }
  const rows=retentionRows();rows[0].user_ids=['private']
  assert.equal(Object.hasOwn(normalizeRetention(rows,day)[0],'user_ids'),false)
})
test('retention does not request immature dates and propagates RPC errors',async()=>{
  const {db,calls}=fakeDb({rpcResult:{data:null,error:{code:'42883'}}})
  const s=createReaderRetentionService({db,clock})
  assert.throws(()=>s.measure('2026-12-26'),/GROWTH_DATE_OUT_OF_RANGE/)
  assert.equal(calls.length,0)
  await assert.rejects(s.measure(),{code:'GROWTH_DB_FAILED',dbCode:'42883'})
})
test('cleanup is opt-in daily and bounded; backlog reported, not looped',async()=>{
  let time=now
  const {db,calls}=fakeDb({rpcResult:()=>({data:{...cleanupRow,cutoff:shiftDay(time===now?'2026-12-26':'2026-12-27',-90)},error:null})})
  const s=createSnapshotCleanupService({db,clock:()=>time})
  assert.equal(calls.length,0)
  const [a,b]=await Promise.all([s.runDaily(),s.runDaily()])
  assert.deepEqual(a,b);assert.equal(a.more_pending,true)
  assert.equal((await s.runDaily()).status,'already_completed')
  time+=86400000
  await s.runDaily()
  assert.equal(calls.length,2)
})
test('busy cleanup is explicit and not marked completed',async()=>{
  let n=0
  const {db}=fakeDb({rpcResult:()=>({error:null,data:++n===1?{...cleanupRow,status:'busy',snapshots_deleted:0,retention_deleted:0,more_pending:null}:cleanupRow})})
  const s=createSnapshotCleanupService({db,clock})
  assert.equal((await s.runDaily()).status,'busy')
  assert.equal((await s.runDaily()).status,'completed')
})
test('cleanup errors and invalid deletion count are surfaced',async()=>{
  for(const rpcResult of [{error:{code:'42501'},data:null},{error:null,data:{...cleanupRow,snapshots_deleted:101}}]){
    const {db}=fakeDb({rpcResult})
    await assert.rejects(createSnapshotCleanupService({db,clock}).runDaily(),{code:rpcResult.error?'GROWTH_DB_FAILED':'GROWTH_INVALID_CLEANUP'})
  }
})
test('task serializes different keys and coalesces matching keys',async()=>{
  let release
  const task=createGrowthTask('test',clock)
  const a=task('a',()=>new Promise(resolve=>{release=resolve}))
  const b=task('a',()=>assert.fail('duplicate operation'))
  await assert.rejects(task('b',()=>assert.fail('overlap')),{code:'GROWTH_BUSY'})
  release(42);assert.equal(await a,42);assert.equal(await b,42)
})
test('failed task has explicit cooldown',async()=>{
  let time=now
  const task=createGrowthTask('test',()=>time)
  await assert.rejects(task('a',async()=>{throw Error('failure')}),/failure/)
  await assert.rejects(task('a',async()=>0),{code:'GROWTH_COOLDOWN'})
  time+=GROWTH_POLICY.failureCooldownMs
  assert.equal(await task('a',async()=>1),1)
})
test('SQL static gate: only new aggregate tables deleted; roles, bounded matching and cleanup',async()=>{
  const sql=await readFile(new URL('../../sql/growth_analysis_daily_snapshots_v1.sql',import.meta.url),'utf8')
  assert.equal((sql.match(/CREATE TABLE public\.shadow_growth_/g)||[]).length,2)
  assert.equal((sql.match(/LIMIT 10001/g)||[]).length,2)
  assert.equal((sql.match(/LIMIT 100 FOR UPDATE SKIP LOCKED/g)||[]).length,2)
  assert.equal((sql.match(/ENABLE ROW LEVEL SECURITY/g)||[]).length,2)
  assert.match(sql,/i\.indisunique/);assert.match(sql,/ON CONFLICT \(cohort_date,horizon\) DO NOTHING/)
  assert.match(sql,/pg_try_advisory_xact_lock/);assert.match(sql,/FROM PUBLIC, anon, authenticated/)
  assert.deepEqual([...sql.matchAll(/DELETE FROM public\.(\w+)/g)].map(m=>m[1]),['shadow_growth_reader_retention','shadow_growth_daily_snapshots'])
  assert.doesNotMatch(sql,/UPDATE public\.reader_daily_activity|DELETE FROM public\.reader_daily_activity|CREATE (?:INDEX|TRIGGER)/i)
})
