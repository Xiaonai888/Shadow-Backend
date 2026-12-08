import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminMediaJobWorker,classifyAdminMediaJobError} from '../src/services/adminMediaJobWorker.service.js'
const job={id:'job',target_id:'payout',lease_id:'lease'}
function setup(overrides={}){
  const calls=[]
  const worker=createAdminMediaJobWorker({
    claim:async()=>{calls.push('claim');return job},
    prepare:async j=>{assert.equal(j,job);calls.push('prepare');return 'receipt'},
    complete:async(j,path)=>{assert.equal(j,job);assert.equal(path,'receipt');calls.push('complete');return {ok:true,payout_id:'payout',paid_at:'now'}},
    finish:async(j,outcome,code)=>{assert.equal(j,job);calls.push([outcome,code])},
    cleanup:async()=>{calls.push('cleanup')},...overrides,
  })
  return {calls,worker}
}
test('one verification and one atomic settlement before cleanup',async()=>{const {calls,worker}=setup();assert.equal(await worker.tick(),true);assert.deepEqual(calls,['claim','prepare','complete','cleanup'])})
test('empty queue is idle',async()=>{const {calls,worker}=setup({claim:async()=>null});assert.equal(await worker.tick(),false);assert.deepEqual(calls,[])})
test('no concurrent ticks within the process',async()=>{let release;const {worker}=setup({claim:()=>new Promise(r=>{release=r})});const first=worker.tick();assert.equal(await worker.tick(),false);release(null);await first;assert.equal(worker.busy,false)})
test('invalid receipt fails without settlement or deletion',async()=>{const {calls,worker}=setup({prepare:async()=>{throw Object.assign(new Error('bad'),{statusCode:415})}});await worker.tick();assert.deepEqual(calls,['claim',['failed','RECEIPT_OR_PERMISSION_REVIEW']])})
test('lost settlement response is fenced retry without cleanup',async()=>{const {calls,worker}=setup({complete:async()=>{throw Error('timeout')}});await worker.tick();assert.deepEqual(calls,['claim','prepare',['retry','TRANSIENT_OR_UNCERTAIN']])})
test('uncertain success shape never deletes',async()=>{const {calls,worker}=setup({complete:async()=>({ok:true})});await worker.tick();assert.deepEqual(calls,['claim','prepare',['retry','TRANSIENT_OR_UNCERTAIN']])})
test('stale lease does not finish or clean another worker job',async()=>{const {calls,worker}=setup({complete:async()=>{throw Error('ADMIN_MEDIA_STALE_LEASE')}});await worker.tick();assert.deepEqual(calls,['claim','prepare'])})
test('cleanup failure cannot cause a second financial settlement',async()=>{const {calls,worker}=setup({cleanup:async()=>{throw Error('cleanup')}});await worker.tick();assert.deepEqual(calls,['claim','prepare','complete'])})
test('explicit financial conflict requires review',()=>assert.deepEqual(classifyAdminMediaJobError({message:'PAYOUT_EARNINGS_BALANCE_MISMATCH'}),{outcome:'failed',code:'PAYOUT_EARNINGS_BALANCE_MISMATCH'}))
test('claim failure releases local worker lock',async()=>{const {worker}=setup({claim:async()=>{throw Error('network')}});assert.equal(await worker.tick(),false);assert.equal(worker.busy,false)})
