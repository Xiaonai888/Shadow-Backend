import test from 'node:test'
import assert from 'node:assert/strict'
import {buildApprovedTikTokJob,validateClaimedTikTokJob} from './tiktokPostingQueueModel.service.js'
import {buildTikTokDraftMedia,tikTokDraftDigest} from './tiktokPostingMedia.service.js'
import {createTikTokPostingQueueStore} from './tiktokPostingQueueStore.service.js'
import {createTikTokPostingQueueWorker} from './tiktokPostingQueueWorker.service.js'
import {createTikTokPostingHistory} from './tiktokPostingHistory.service.js'
const accountId='12345678-1234-1234-1234-123456789abc',requestId='12345678-1234-1234-1234-123456789abd',sourceId='12345678-1234-1234-1234-123456789abe',leaseId='12345678-1234-1234-1234-123456789abf'
const publicUrl='https://media.example.com',now=Date.parse('2026-11-29T12:00:00Z'),clock=()=>now,sourceRevision=new Date(now-60000).toISOString()
const content={source:'event',language:'km',mediaType:'photo',title:'Event',description:'Preview',photos:[publicUrl+'/event.jpg']}
const approvedDigest=tikTokDraftDigest(accountId,buildTikTokDraftMedia(content,{publicUrl}))
const input={accountId,requestId,sourceId,sourceRevision,actorId:'owner',content,approvedDigest}
const job={...buildApprovedTikTokJob(input,{publicUrl,clock}),id:requestId,lease_id:leaseId,lease_until:new Date(now+90000).toISOString(),expires_at:new Date(now+86400000).toISOString(),status:'uploading',phase:'upload',publish_id:null,poll_attempts:0}
const polling={...job,phase:'status',status:'processing',publish_id:'p.123'}
function fixture({row=job,upload=async()=>({state:'processing',publishId:'p.123'}),status=async()=>({state:'awaiting_user',publishId:'p.123',providerStatus:'SEND_TO_USER_INBOX'}),fresh=async()=>({sourceRevision,content}),enabled=()=>true,finishError=false,credentials=async()=>({accessToken:'hidden'})}={}){
  const calls=[],outcomes=[]
  const worker=createTikTokPostingQueueWorker({store:{claim:async()=>{calls.push('claim');return row},finish:async(j,o)=>{outcomes.push(o);if(finishError)throw Error('database unavailable')}},publisher:{upload:async v=>{calls.push('upload');return upload(v)},status:async v=>{calls.push('status');return status(v)}},loadCredentials:credentials,loadFreshContent:fresh,publicUrl,clock,enabled})
  return {worker,calls,outcomes}
}
test('approval binds destination and content',()=>{assert.equal(buildApprovedTikTokJob(input,{publicUrl,clock}).approved_digest,approvedDigest);assert.throws(()=>buildApprovedTikTokJob({...input,accountId:sourceId},{publicUrl,clock}),{code:'SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED'})})
test('modified content rejected at enqueue',()=>assert.throws(()=>buildApprovedTikTokJob({...input,content:{...content,title:'Changed'}},{publicUrl,clock}),{code:'SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED'}))
test('claim with known publish id cannot upload again',()=>assert.throws(()=>validateClaimedTikTokJob({...job,publish_id:'p.123'},{publicUrl}),{code:'SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID'}))
test('status lease requires publish id',()=>assert.throws(()=>validateClaimedTikTokJob({...polling,publish_id:null},{publicUrl}),{code:'SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID'}))
test('enqueue RPC returns only id and created',async()=>{let args;const store=createTikTokPostingQueueStore({db:{rpc:async(n,a)=>{assert.equal(n,'social_tiktok_post_enqueue_v14');args=a;return {data:{id:requestId,created:false,token:'hidden'}}}},clientKey:()=> 'client',publicUrl,clock});assert.deepEqual(await store.enqueue(input),{id:requestId,created:false});assert.equal(args.p_job.approved_digest,approvedDigest)})
test('disabled worker never claims',async()=>{const f=fixture({enabled:()=>false});assert.equal((await f.worker.run()).state,'disabled');assert.deepEqual(f.calls,[])})
test('approved upload persists publish id before next poll',async()=>{const f=fixture();assert.equal((await f.worker.run()).state,'processing');assert.equal(f.outcomes[0].publishId,'p.123');assert.deepEqual(f.calls,['claim','upload'])})
test('changed source revision cancels before upload',async()=>{const f=fixture({fresh:async()=>({sourceRevision:new Date(now).toISOString(),content})});assert.equal((await f.worker.run()).state,'cancelled');assert.deepEqual(f.calls,['claim'])})
test('expired approval cancels',async()=>{const f=fixture({row:{...job,approved_at:new Date(now-16*60000).toISOString()}});assert.equal((await f.worker.run()).state,'cancelled');assert.deepEqual(f.calls,['claim'])})
test('network uncertainty never retries upload',async()=>{const f=fixture({upload:async()=>{throw Object.assign(Error('private'),{code:'SOCIAL_TIKTOK_POST_RESPONSE_UNKNOWN',uncertain:true})}});assert.equal((await f.worker.run()).state,'needs_review');assert.equal(f.outcomes[0].retrySeconds,undefined);assert.deepEqual(f.calls,['claim','upload'])})
test('definite rejection is failed',async()=>{const f=fixture({upload:async()=>{throw Object.assign(Error('private'),{code:'SOCIAL_TIKTOK_POST_REJECTED',providerCode:'scope_not_authorized',uncertain:false})}});assert.equal((await f.worker.run()).state,'failed');assert.equal(f.outcomes[0].providerCode,'scope_not_authorized')})
test('inbox is not published',async()=>{const f=fixture({row:polling});assert.equal((await f.worker.run()).state,'awaiting_user');assert.equal(f.outcomes[0].retrySeconds,900);assert.deepEqual(f.calls,['claim','status'])})
test('provider confirmation marks published',async()=>{const f=fixture({row:polling,status:async()=>({state:'published',publishId:'p.123',providerStatus:'PUBLISH_COMPLETE'})});assert.equal((await f.worker.run()).state,'published');assert.equal(f.outcomes[0].retrySeconds,null)})
test('poll error retries status not upload',async()=>{const f=fixture({row:polling,status:async()=>{throw Error('temporary')}});assert.equal((await f.worker.run()).state,'processing');assert.equal(f.outcomes[0].retrySeconds,30);assert.deepEqual(f.calls,['claim','status'])})
test('expired polling moves to review',async()=>{const f=fixture({row:{...polling,expires_at:new Date(now-1).toISOString()}});assert.equal((await f.worker.run()).state,'needs_review');assert.deepEqual(f.calls,['claim'])})
test('persistence failure does not issue another upload',async()=>{const f=fixture({finishError:true});await assert.rejects(f.worker.run(),/database unavailable/);assert.deepEqual(f.calls,['claim','upload']);assert.equal(f.outcomes.length,1)})
test('finish rejects changing known publish id',async()=>{const store=createTikTokPostingQueueStore({db:{rpc:async()=>assert.fail('rpc')},clientKey:()=> 'client',publicUrl,clock});await assert.rejects(store.finish(polling,{state:'published',publishId:'other'}),{code:'SOCIAL_TIKTOK_QUEUE_FINISH_INVALID'})})
test('history removes secret fields',async()=>{const r={id:requestId,source_id:sourceId,source:'event',language:'km',status:'awaiting_user',publish_id:'p.123',created_at:sourceRevision,updated_at:sourceRevision,token_ciphertext:'secret',error_code:'bad bearer secret'};const history=createTikTokPostingHistory({db:{rpc:async()=>({data:[r]})},clientKey:()=> 'client'});const result=await history.list();assert.equal(result.items[0].status,'awaiting_user');assert.equal(result.items[0].error_code,null);assert.ok(!JSON.stringify(result).includes('secret'))})
test('history rejects unsupported filters',async()=>{const history=createTikTokPostingHistory({db:{rpc:async()=>assert.fail('rpc')},clientKey:()=> 'client'});await assert.rejects(history.list({source:'author'}),{code:'SOCIAL_TIKTOK_HISTORY_FILTER_INVALID'})})
test('poll limit stops even when provider still processing',async()=>{const f=fixture({row:{...polling,poll_attempts:240}});assert.equal((await f.worker.run()).state,'needs_review');assert.equal(f.outcomes[0].publishId,'p.123');assert.deepEqual(f.calls,['claim','status'])})
