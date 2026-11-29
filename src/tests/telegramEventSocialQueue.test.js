import test from 'node:test'
import assert from 'node:assert/strict'
import {createEventSocialQueue} from '../services/telegramEvent/socialEventQueue.service.js'
import {createEventSocialWorker} from '../services/telegramEvent/socialEventWorker.service.js'
import {EventSocialPublishError} from '../services/telegramEvent/socialEventPost.service.js'
const job={id:'11111111-1111-4111-8111-111111111111',lease_id:'22222222-2222-4222-8222-222222222222',connection_id:'33333333-3333-4333-8333-333333333333',platform:'instagram',language:'km'}
const item={job,connection:{id:job.connection_id,token_ciphertext:'SECRET'}}
function make({result={state:'published',postId:'123'},error,claim=item,finish=true,enabled=true}={}){
  const calls=[],reports=[]
  const queue={async claim(){calls.push('claim');return claim},async finish(j,state,opts){calls.push([j.id,state,opts]);return finish}}
  const publisher={async advance(input){assert.deepEqual(input,item);calls.push('advance');if(error)throw error;return result}}
  return {calls,reports,worker:createEventSocialWorker({queue,publisher,enabled:()=>enabled,onError:r=>reports.push(r)})}
}
test('disabled worker does not contact DB',async()=>{const {worker,calls}=make({enabled:false});assert.equal((await worker.run()).state,'disabled');assert.deepEqual(calls,[])})
test('idle worker does not publish',async()=>{const {worker,calls}=make({claim:null});assert.equal((await worker.run()).state,'idle');assert.deepEqual(calls,['claim'])})
test('published ID is stored once',async()=>{const {worker,calls}=make();assert.equal((await worker.run()).state,'sent');assert.deepEqual(calls,['claim','advance',[job.id,'sent',{externalPostId:'123'}]])})
for(const state of ['container_created','pending'])test(`${state} saves container ID without publishing twice`,async()=>{const {worker,calls}=make({result:{state,containerId:'123'}});assert.equal((await worker.run()).state,state);assert.deepEqual(calls.at(-1),[job.id,state,{containerId:'123'}])})
test('ambiguous send is not retried',async()=>{const {worker,calls}=make({error:new EventSocialPublishError('SOCIAL_META_RESPONSE_UNKNOWN',{uncertain:true})});assert.equal((await worker.run()).state,'uncertain');assert.equal(calls.filter(x=>x==='advance').length,1)})
test('known rejection is failed',async()=>{const {worker,calls}=make({error:new EventSocialPublishError('EVENT_SOCIAL_IG_JPEG_REQUIRED')});assert.equal((await worker.run()).state,'failed');assert.equal(calls.at(-1)[2].errorCode,'EVENT_SOCIAL_IG_JPEG_REQUIRED')})
test('unexpected error is redacted',async()=>{const {worker,reports,calls}=make({error:new Error('SECRET')});assert.equal((await worker.run()).state,'uncertain');assert.ok(!JSON.stringify([reports,calls]).includes('SECRET'))})
test('malformed result is uncertain',async()=>{const {worker}=make({result:{state:'published',postId:'bad'}});assert.equal((await worker.run()).state,'uncertain')})
test('lost lease is uncertain without republishing',async()=>{const {worker,calls,reports}=make({finish:false});assert.equal((await worker.run()).state,'uncertain');assert.equal(calls.filter(x=>x==='advance').length,1);assert.equal(reports[0].code,'EVENT_SOCIAL_LEASE_LOST')})
test('RPC queue validates lease and result',async()=>{const calls=[];const queue=createEventSocialQueue({async rpc(name,args){calls.push([name,args]);return {data:name.endsWith('claim_v6')?item:name.endsWith('finish_v6')?true:name.endsWith('cleanup_v6')?0:null}}});assert.equal(await queue.prepare(),0);assert.equal(await queue.claim(),item);assert.equal(await queue.finish(job,'container_created',{containerId:'123'}),true);assert.equal(await queue.nextDue(),null);assert.equal(calls[2][1].p_lease,job.lease_id);assert.equal(calls[2][1].p_container,'123');await assert.rejects(queue.finish(job,'sent',{externalPostId:'bad'}));assert.equal(calls.length,4)})
test('RPC failure is sanitized',async()=>{const queue=createEventSocialQueue({rpc:async()=>({error:{message:'SECRET'}})});await assert.rejects(queue.claim(),{message:'EVENT_SOCIAL_QUEUE_UNAVAILABLE'})})
