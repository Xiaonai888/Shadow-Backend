import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAuthorAutoPostQueue,normalizeAuthorAutoPostResults } from '../src/services/socialMedia/authorAutoPostQueue.service.js'

const ids=Array.from({length:10},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`)
const [authorId,storyId,episodeId,groupId,claimId]=ids
const names=['telegram','facebook','instagram','tiktok','threads']
const group={id:groupId,claim_id:claimId,author_id:authorId,story_id:storyId,episode_id:episodeId,status:'publishing',content_percent:70}
const targets=names.map((platform,i)=>({platform,connection_id:ids[i+5],external_id:String(i+1),token_ciphertext:'encrypted',connection_revision:'2026-11-28T00:00:00Z'}))
const content={story:{id:storyId},episode:{id:episodeId}}
const claim={state:'claimed',group,targets,content}
const results=names.map((platform,i)=>i===3?{platform,status:'failed',error_code:'SOCIAL_TEMPORARY_FAILURE'}:{platform,status:'published',external_post_id:`post-${i}`})
function mock(data){const calls=[];return {calls,queue:createAuthorAutoPostQueue({db:{async rpc(name,args){calls.push({name,args});return {data,error:null}}}})}}

test('enqueue uses one RPC for one grouped post',async()=>{const {queue,calls}=mock({state:'queued',group_id:groupId,platform_count:5,credit_source:'weekly'});const data=await queue.enqueue({authorId,storyId,episodeId,mode:'update',slot:'2026-11-28T07:00:00+07:00'});assert.equal(data.platform_count,5);assert.equal(calls.length,1);assert.equal(calls[0].args.p_slot,'2026-11-28T00:00:00.000Z')})
test('reject invalid enqueue before RPC',async()=>{const {queue,calls}=mock({state:'idle'});await assert.rejects(queue.enqueue({authorId:'bad',storyId,episodeId,mode:'update',slot:'2026-11-28T00:00:00Z'}));assert.equal(calls.length,0)})
test('no credits is an expected state',async()=>{const {queue}=mock({state:'no_credit'});assert.equal((await queue.enqueue({authorId,storyId,episodeId,mode:'update',slot:'2026-11-28T00:00:00Z'})).state,'no_credit')})
test('claim loads all five targets and content once',async()=>{const {queue,calls}=mock(claim);assert.equal((await queue.claim()).targets.length,5);assert.equal(calls.length,1)})
test('claim rejects duplicate platforms',async()=>{const {queue}=mock({...claim,targets:[targets[0],targets[0]]});await assert.rejects(queue.claim(),/RESPONSE_INVALID/)})
test('claim rejects mismatched episode',async()=>{const {queue}=mock({...claim,content:{...content,episode:{id:storyId}}});await assert.rejects(queue.claim(),/RESPONSE_INVALID/)})
test('finish submits all results using one RPC',async()=>{const {queue,calls}=mock({state:'ok',group_status:'partial'});assert.equal((await queue.finish(group,results)).group_status,'partial');assert.equal(calls.length,1);assert.equal(calls[0].args.p_results.length,5);assert.equal(calls[0].args.p_results[3].external_post_id,null)})
test('duplicate outcomes are rejected',()=>assert.throws(()=>normalizeAuthorAutoPostResults([results[0],results[0]])))
test('published outcome needs external ID',()=>assert.throws(()=>normalizeAuthorAutoPostResults([{platform:'facebook',status:'published'}])))
test('uncertain outcome needs review code',()=>assert.deepEqual(normalizeAuthorAutoPostResults([{platform:'facebook',status:'needs_review',error_code:'SOCIAL_OUTCOME_UNKNOWN'}]),[{platform:'facebook',status:'needs_review',external_post_id:null,error_code:'SOCIAL_OUTCOME_UNKNOWN'}]))
test('expiry does not imply automatic resend',async()=>{const {queue,calls}=mock({state:'needs_review',group_id:groupId});assert.equal((await queue.expireClaim()).state,'needs_review');assert.equal(calls[0].name,'author_auto_post_expire_claim_v1')})
test('finish can acknowledge an already settled claim',async()=>{const {queue}=mock({state:'already_finished',group_status:'partial'});assert.equal((await queue.finish(group,results)).state,'already_finished')})
