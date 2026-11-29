import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostTikTokConsent} from '../src/services/socialMedia/authorAutoPostTikTokConsent.service.js'
import {createAuthorAutoPostTikTokConsentAdapter} from '../src/services/socialMedia/authorAutoPostTikTokConsentAdapter.service.js'
import {createAuthorAutoPostTikTokConsentStore} from '../src/services/socialMedia/authorAutoPostTikTokConsentStore.service.js'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const group={id:id(1),author_id:id(2),claim_id:id(3)},target={connection_id:id(4),connection_revision:'2026-11-30T00:00:00Z'},post={title:'Story',caption:'Episode https://www.shadowerabook.site/story/1',photos:['https://cdn.shadow.site/books/a.webp']},user=id(5),draftId=id(6),expiresAt='2026-12-01T00:00:00Z'
function setup(options={}){
 let row,results=[],requests=[],begins=0
 const store={async stage({group,target,post,payloadHash}){row={id:draftId,author_id:group.author_id,group_id:group.id,connection_id:target.connection_id,payload:JSON.parse(JSON.stringify(post)),payload_hash:payloadHash,status:'awaiting_consent',expires_at:expiresAt,display_name:'Author',external_id:'author1',token_ciphertext:'secret'};return {state:'ok',draft_id:draftId}},async read(){return row},async begin(u,i,h){begins++;if(row.status!=='awaiting_consent'||h!==row.payload_hash)throw Error('conflict');row.status='submitting';return row},async poll(){return row},async result(u,i,outcome){results.push(outcome);row.status=outcome.status;row.publish_id=outcome.publishId??row.publish_id;return {state:'ok',status:outcome.status}}}
 const request=async input=>{requests.push(input);if(options.request) return options.request(input);return input.operation==='upload'?{publish_id:'p_pub~1'}:{status:'PUBLISH_COMPLETE',publicaly_available_post_id:['123']}}
 const service=createAuthorAutoPostTikTokConsent({store,vault:{decrypt:()=> 'token'},request,verifiedMediaBase:'https://cdn.shadow.site/books',clock:()=>Date.parse('2026-11-30T00:00:00Z')})
 return {service,requests,results,get row(){return row},get begins(){return begins}}
}
async function staged(options){const x=setup(options);await x.service.stage({group,target,post});return x}
const submit=x=>x.service.submit(user,{id:draftId,payloadHash:x.row.payload_hash,confirmed:true})
test('stage has no external request and read excludes token',async()=>{const x=await staged();const r=await x.service.read(user,group.id);assert.equal(r.status,'awaiting_consent');assert.equal(r.post.caption,post.caption);assert.equal(r.token_ciphertext,undefined);assert.equal(x.requests.length,0)})
test('explicit confirmation required before begin',async()=>{const x=await staged();await assert.rejects(x.service.submit(user,{id:draftId,payloadHash:x.row.payload_hash,confirmed:false}),/CONSENT_REQUIRED/);assert.equal(x.begins,0)})
test('submit sends exactly once and does not mark published',async()=>{const x=await staged();await submit(x);assert.equal(x.results[0].status,'submitted');assert.equal(x.requests[0].body.post_mode,'MEDIA_UPLOAD');await assert.rejects(submit(x));assert.equal(x.requests.length,1)})
test('confirmed published status uses public id',async()=>{const x=await staged();await submit(x);await x.service.poll(user,draftId);assert.equal(x.results[1].status,'published');assert.equal(x.results[1].postId,'123')})
test('inbox status is awaiting author',async()=>{const x=await staged({request:async q=>q.operation==='upload'?{publish_id:'p1'}:{status:'SEND_TO_USER_INBOX'}});await submit(x);await x.service.poll(user,draftId);assert.equal(x.results[1].status,'awaiting_author');assert.equal(x.results[1].postId,null)})
test('published without public id stores labeled provider reference',async()=>{const x=await staged({request:async q=>q.operation==='upload'?{publish_id:'p1'}:{status:'PUBLISH_COMPLETE'}});await submit(x);await x.service.poll(user,draftId);assert.equal(x.results[1].postId,'tiktok-publish:p1')})
test('uncertain upload held for review',async()=>{const x=await staged({request:async()=>{throw Error('network')}});await submit(x);assert.equal(x.results[0].status,'needs_review')})
test('definite rejection failed',async()=>{const x=await staged({request:async()=>{throw Object.assign(Error('bad'),{definite:true,code:'AUTHOR_AUTO_POST_TIKTOK_REJECTED'})}});await submit(x);assert.equal(x.results[0].status,'failed')})
test('tampered preview blocks submit',async()=>{const x=await staged();x.row.payload.caption='changed';await submit(x);assert.equal(x.requests.length,0);assert.equal(x.results[0].status,'failed')})
test('adapter holds delivery pending explicit consent',async()=>{const x=setup();const adapter=createAuthorAutoPostTikTokConsentAdapter(x.service);await assert.rejects(adapter({group,target,post}),e=>e.code==='AUTHOR_AUTO_POST_TIKTOK_AWAITING_CONSENT'&&e.definite===false);assert.equal(x.requests.length,0)})
test('store sends authenticated user and group to RPC',async()=>{const calls=[];const store=createAuthorAutoPostTikTokConsentStore({async rpc(name,args){calls.push({name,args});return {data:{state:'ok'}}}});await store.read(user,group.id);assert.deepEqual(calls[0].args,{p_user:user,p_group:group.id});await assert.rejects(async()=>store.begin(user,draftId,'wrong'),/HASH_INVALID/);assert.equal(calls.length,1)})
