import test from 'node:test'
import assert from 'node:assert/strict'
import {
  countAdminMediaRequest, observedAdminMediaCall,
  trackAdminMediaWorkerStage, trackAdminMediaCleanupCode,
} from '../src/services/adminMediaRequestDiagnostics.service.js'
import { getPromotionSchedulerDiagnosticWindow } from '../src/services/telegramPromotion/schedulerDiagnostics.service.js'

function capture(){const start=Math.floor(Date.now()/900000)*900000;return getPromotionSchedulerDiagnosticWindow(start,start+900000)?.counts||{}}
function value(name){return capture()[`all.admin_media.${name}`]||0}

test('empty claim and claimed job are counted without changing the result',async()=>{
  const empty=value('job.claim.empty'),claimed=value('job.claim.claimed')
  assert.equal(await observedAdminMediaCall('job.claim',async()=>null),null)
  const row={id:'opaque'}
  assert.equal(await observedAdminMediaCall('job.claim',async()=>row),row)
  assert.equal(value('job.claim.empty'),empty+1)
  assert.equal(value('job.claim.claimed'),claimed+1)
})
test('RPC errors propagate and are counted',async()=>{
  const before=value('cleanup.claim.error')
  await assert.rejects(observedAdminMediaCall('cleanup.claim',async()=>{throw Error('network')}),/network/)
  assert.equal(value('cleanup.claim.error'),before+1)
})
test('settlement uncertain does not pretend to be a successful payout',async()=>{
  const before=value('job.settle.uncertain')
  await observedAdminMediaCall('job.settle',async()=>({ok:true,payout_id:null}),result=>result?.ok===true&&result.payout_id==='expected')
  assert.equal(value('job.settle.uncertain'),before+1)
})
test('sensitive data is not retained and only fixed metric names pass',()=>{
  const before=value('job.claim.call')
  countAdminMediaRequest('job.claim.call')
  countAdminMediaRequest('job.claim.call/secret')
  trackAdminMediaWorkerStage({stage:'settle_atomic',job_id:'SECRET',path:'private'})
  trackAdminMediaCleanupCode('ADMIN_MEDIA_CLEANUP_RETRY')
  assert.equal(value('job.claim.call'),before+1)
  assert.equal(value('job.worker.settle_atomic')>0,true)
  assert.equal(value('cleanup.worker.retry')>0,true)
  assert.equal(JSON.stringify(capture()).includes('SECRET'),false)
})
test('invalid diagnostic kind fails without calling the action',async()=>{
  let called=false
  await assert.rejects(observedAdminMediaCall('unexpected',async()=>{called=true}),/Invalid/)
  assert.equal(called,false)
})
