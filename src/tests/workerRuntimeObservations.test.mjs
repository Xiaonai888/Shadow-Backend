import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkerRuntimeObservations, getWorkerRuntimeObservationsSnapshot } from '../services/workerRuntimeObservations.service.js'
import { createSocialPromotionScheduler } from '../services/socialMedia/socialPromotionScheduler.service.js'
import { createAdminMediaJobWorker } from '../services/adminMediaJobWorker.service.js'

const now = 1_800_000_000_000

test('bounded signals, no identifiers, missing evidence is unknown', () => {
  let time = now
  const monitor = createWorkerRuntimeObservations({clock:()=>time})
  assert.equal(monitor.snapshot().status, 'unavailable')
  assert.equal(monitor.observe('secret-worker','tick'), false)
  assert.equal(monitor.observe('admin_media_jobs','secret-private-token'), false)
  assert.equal(monitor.observe('admin_media_jobs','claim_empty',0), false)
  assert.equal(monitor.observe('admin_media_jobs','claim_empty'), true)
  assert.equal(monitor.snapshot().workers[0].confirmed_empty_operations,1)
  assert.equal(monitor.snapshot().workers[0].empty_operations_are_waste,false)
  for(let i=1;i<=7;i++){time=now+i*900_000;monitor.observe('social_promotion','poll')}
  const snapshot=monitor.snapshot()
  assert.equal(snapshot.observed_windows,4)
  assert.equal(snapshot.workers[0].worker,'social_promotion')
  assert.equal(snapshot.workers[0].counts.poll,4)
  assert.equal(snapshot.workers.length,1)
  assert.equal(snapshot.new_db_requests,0)
  assert.equal(snapshot.new_timers,0)
  assert.doesNotMatch(JSON.stringify(snapshot),/secret-private-token|secret-worker/)
})

test('social idle observation never adds queries or shared jobs', async()=>{
  let queries=0,shared=0,work=0
  const scheduler=createSocialPromotionScheduler({
    db:{rpc:async()=>{queries++;return {data:{due:[],hasWork:false},error:null}}},
    integration:{plan:async()=>({state:'empty'}),runWorker:async()=>{work++},runShared:async()=>{shared++}},
    enabled:()=>true,
  })
  const output=await scheduler.tick()
  assert.equal(output.state,'ok')
  assert.equal(queries,1)
  assert.equal(shared,1)
  assert.equal(work,0)
  const row=getWorkerRuntimeObservationsSnapshot().workers.find(x=>x.worker==='social_promotion')
  assert.ok(row.counts.poll_empty>=1)
  assert.ok(row.counts.shared_run>=1)
  assert.equal(row.empty_operations_are_waste,false)
})

test('admin media empty claim reports without changing settlement',async()=>{
  let claims=0,prepares=0
  const worker=createAdminMediaJobWorker({
    claim:async()=>{claims++;return null},prepare:async()=>{prepares++},
    complete:async()=>null,finish:async()=>{},cleanup:async()=>{},
  })
  assert.equal(await worker.tick(),false)
  assert.equal(claims,1)
  assert.equal(prepares,0)
  const row=getWorkerRuntimeObservationsSnapshot().workers.find(x=>x.worker==='admin_media_jobs')
  assert.ok(row.counts.claim_empty>=1)
  assert.equal(row.empty_operations_are_waste,false)
})

test('admin media successful settlement still completes and cleans up',async()=>{
  const calls=[]
  const job={target_id:'payout-1'}
  const worker=createAdminMediaJobWorker({
    claim:async()=>{calls.push('claim');return job},
    prepare:async()=>{calls.push('prepare');return '/receipt'},
    complete:async()=>{calls.push('complete');return {ok:true,payout_id:job.target_id,paid_at:'2026-12-31'}},
    finish:async()=>{calls.push('finish')},cleanup:async()=>{calls.push('cleanup')},
  })
  assert.equal(await worker.tick(),true)
  assert.deepEqual(calls,['claim','prepare','complete','cleanup'])
})

test('social poll errors preserve reporting and do not block shared recovery',async()=>{
  let shared=0
  const errors=[]
  const scheduler=createSocialPromotionScheduler({
    db:{rpc:async()=>({data:null,error:new Error('private token')})},
    integration:{plan:async()=>({state:'empty'}),runWorker:async()=>{},runShared:async()=>{shared++}},
    enabled:()=>true,onError:item=>errors.push(item.code),
  })
  assert.equal((await scheduler.tick()).state,'failed')
  assert.equal(shared,1)
  assert.deepEqual(errors,['SOCIAL_SCHEDULER_POLL_FAILED'])
  const snapshot=getWorkerRuntimeObservationsSnapshot()
  assert.doesNotMatch(JSON.stringify(snapshot),/private token/)
})
