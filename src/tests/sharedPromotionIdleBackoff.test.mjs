import test from 'node:test'
import assert from 'node:assert/strict'
import { createSocialPromotionScheduler } from '../services/socialMedia/socialPromotionScheduler.service.js'
import {
  observeSharedPromotionOutcome,
} from '../services/sharedPromotionRuntimeEvidence.service.js'
import { createWorkerRuntimeObservations } from '../services/workerRuntimeObservations.service.js'

const EMPTY = () => ({dispatch:{state:'ok',batches:0,added:0,more:false},publish:{state:'ok',linked:0,skipped:0,worker:{state:'idle'}}})
const ACTIVE = () => ({dispatch:{state:'ok',batches:1,added:1,more:false},publish:{state:'ok',linked:1,skipped:0,worker:{state:'published'}}})
function fixture({backoff=true,outcomes=[EMPTY()], polls=null}={}) {
  let now=1_800_000_000_000, requests=0, shared=0, social=0, enabled=true, hasWork=false
  const errors=[]
  const next=()=>outcomes[Math.min(shared,outcomes.length-1)]
  const scheduler=createSocialPromotionScheduler({
    db:{rpc:async(name)=>{requests++;assert.equal(name,'social_promotion_poll_v5');const value=polls?.shift();return value??{data:{due:[],hasWork},error:null}}},
    integration:{plan:async()=>({state:'empty'}),runWorker:async()=>{social++;return {state:'idle'}},runShared:async()=>{const result=next();shared++;return result}},
    enabled:()=>enabled, clock:()=>now,sharedIdleBackoff:()=>backoff,
    onError:row=>errors.push(row.code),setTimer:()=>({unref(){}}),clearTimer:()=>{},
  })
  return {scheduler,advance:ms=>{now+=ms},setWork:v=>{hasWork=v},disable:()=>{enabled=false},count:()=>({requests,shared,social,errors})}
}

test('default/disabled gate retains every shared recovery cycle',async()=>{
  const f=fixture({backoff:false})
  await f.scheduler.tick();f.advance(120000);await f.scheduler.tick();f.advance(120000);await f.scheduler.tick()
  assert.deepEqual(f.count().shared,3)
  assert.deepEqual(f.count().requests,3)
})
test('opt-in skips only one empty shared cycle while retaining every social poll',async()=>{
  const f=fixture()
  await f.scheduler.tick();f.advance(120000);await f.scheduler.tick()
  assert.equal(f.count().shared,1)
  f.advance(120000);await f.scheduler.tick()
  assert.equal(f.count().shared,2)
  assert.equal(f.count().requests,3)
})
test('social due work overrides shared idle backoff immediately',async()=>{
  const f=fixture()
  await f.scheduler.tick();f.setWork(true);f.advance(60000);await f.scheduler.tick()
  assert.equal(f.count().shared,2)
  assert.equal(f.count().social,1)
})
test('a failed poll always runs shared recovery, never skips it',async()=>{
  const f=fixture({polls:[null,{data:null,error:new Error('database')}]})
  await f.scheduler.tick();f.advance(120000);await f.scheduler.tick()
  assert.equal(f.count().shared,2)
  assert.deepEqual(f.count().errors,['SOCIAL_SCHEDULER_POLL_FAILED'])
})
test('hidden link errors are never an eligible empty-cycle result',async()=>{
  const f=fixture({outcomes:[{...EMPTY(),publish:{...EMPTY().publish,link_error:true}}]})
  await f.scheduler.tick();f.advance(120000);await f.scheduler.tick()
  assert.equal(f.count().shared,2)
})
test('publisher/dispatcher failures are never eligible for skipping',async()=>{
  const f=fixture({outcomes:[{dispatch:{state:'failed'},publish:{state:'ok',linked:0,skipped:0,worker:{state:'idle'}}}]})
  await f.scheduler.tick();f.advance(120000);await f.scheduler.tick()
  assert.equal(f.count().shared,2)
})
test('a productive cycle resets previous shared idle interval',async()=>{
  const f=fixture({outcomes:[EMPTY(),ACTIVE(),ACTIVE()]})
  await f.scheduler.tick();f.advance(240000);await f.scheduler.tick();f.advance(60000);await f.scheduler.tick()
  assert.equal(f.count().shared,3)
})
test('wake invalidates idle gate and preserves 1-second wake schedule',async()=>{
  let scheduled=[];let now=1_800_000_000_000,shared=0
  const scheduler=createSocialPromotionScheduler({
    db:{rpc:async()=>({data:{due:[],hasWork:false}})},
    integration:{plan:async()=>({state:'empty'}),runWorker:async()=>{},runShared:async()=>{shared++;return EMPTY()}},
    enabled:()=>true,clock:()=>now,sharedIdleBackoff:()=>true,
    setTimer:(fn,delay)=>{scheduled.push({fn,delay});return scheduled.length},clearTimer:()=>{},
  })
  scheduler.start()
  await scheduler.tick();now+=120000
  scheduler.wake()
  assert.equal(scheduled.at(-1).delay,1000)
  await scheduler.tick()
  assert.equal(shared,2)
  scheduler.stop()
})
test('a fresh scheduler rechecks shared recovery even after old instance idled',async()=>{
  const a=fixture();await a.scheduler.tick()
  const b=fixture();await b.scheduler.tick()
  assert.equal(a.count().shared,1)
  assert.equal(b.count().shared,1)
})
test('observations refuse to classify link error as no-work candidate',()=>{
  const monitor=createWorkerRuntimeObservations({clock:()=>1_800_000_000_000})
  observeSharedPromotionOutcome({...EMPTY(),publish:{...EMPTY().publish,link_error:true}},monitor.observe)
  const row=monitor.snapshot().workers[0]
  assert.equal(row.counts.shared_failure,1)
  assert.equal(row.counts.shared_no_work_candidate,undefined)
})
test('invalid injected gate rejects early',()=>{
  assert.throws(()=>createSocialPromotionScheduler({db:{rpc(){}},integration:{plan(){},runWorker(){}},enabled:()=>true,sharedIdleBackoff:'true'}),/SOCIAL_SCHEDULER_DEPENDENCIES/)
})
