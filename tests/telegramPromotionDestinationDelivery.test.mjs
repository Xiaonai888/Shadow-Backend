import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createDestinationDeliveryStore} from '../src/services/telegramPromotion/destinationDeliveryStore.service.js'
import {createDestinationDeliveryWorker} from '../src/services/telegramPromotion/destinationDeliveryWorker.service.js'
import {sendPromotionDestination} from '../src/services/telegramPromotion/destinationDeliveryTransport.service.js'
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const photo='https://cdn.example.org/cover.jpg',secret='123:private-token'
const payload={photo,caption:'Story',reply_markup:{inline_keyboard:[]},v2_revision:2}
const job={id:uid(1),language:'km',attempts:1,payload,kind:'update'}
const claim={id:uid(2),claimId:uid(3),chatId:'-12345',language:'km',attempt:1,job}
const sent={chatId:claim.chatId,messageId:10,messageIds:[10],mediaGroupId:null}
const settings={enabled:true,language:'km',channel_id:'-100999'}
function fixture(overrides={}){
  const calls=[],store={claim:async()=>claim,confirm:async()=>true,finish:async(...args)=>{calls.push(['finish',...args]);return true}}
  const worker=createDestinationDeliveryWorker({store,validator:{validate:async()=>({eligible:true})},token:()=>secret,send:async a=>{calls.push(['send',a.chatId]);return sent},...overrides})
  return {worker,calls,store}
}
test('stage uses parent attempt; claim and finish are fenced and retain target message and revision',async()=>{
  const calls=[],store=createDestinationDeliveryStore({rpc:async(name,args)=>{calls.push([name,args]);return {data:name.includes('stage')?{created:2}:name.includes('claim')?claim:true}}})
  assert.equal(await store.stage(job),2);assert.equal((await store.claim('km')).chatId,claim.chatId);assert.equal(await store.confirm(claim),true);await store.finish(claim,'sent',{sent});assert.deepEqual(calls[0][1],{p_queue:job.id,p_attempt:1});assert.equal(calls.at(-1)[1].p_claim,claim.claimId);assert.deepEqual(calls.at(-1)[1].p_ids,[10]);assert.equal(calls.at(-1)[1].p_revision,2)
})
test('malformed target or result rejected; failed DB error contains no raw secret',async()=>{
  const store=createDestinationDeliveryStore({rpc:async()=>({data:{...claim,chatId:'@bad'}})})
  await assert.rejects(store.claim('km'),/RESPONSE_INVALID/);await assert.rejects(store.finish(claim,'sent',{sent:{...sent,chatId:'-99'}}),/RESULT_INVALID/)
  await assert.rejects(createDestinationDeliveryStore({rpc:async()=>({error:{message:secret}})}).stage(job),e=>e.message==='TELEGRAM_DELIVERY_DATABASE_FAILED')
})
test('worker sends only to claimed target; original Channel is untouched',async()=>{
  const {worker,calls}=fixture();assert.equal((await worker.run(settings)).state,'sent');assert.deepEqual(calls[0],['send','-12345']);assert.equal(calls[1][2],'sent')
})
test('worker stops on changed context or ineligible content without sending',async()=>{
  let sends=0;const store={claim:async()=>claim,confirm:async()=>false,finish:async(c,outcome)=>assert.equal(outcome,'cancelled')}
  const a=fixture({store,send:async()=>{sends++}});assert.equal((await a.worker.run(settings)).state,'cancelled')
  const b=fixture({validator:{validate:async()=>({eligible:false})},send:async()=>{sends++}});assert.equal((await b.worker.run(settings)).state,'cancelled');assert.equal(sends,0)
})
test('unknown outcome is never retried; explicit rate limit retry is bounded',async()=>{
  const a=fixture({send:async()=>{throw Object.assign(new Error(secret),{uncertain:true})}});assert.equal((await a.worker.run(settings)).state,'uncertain');assert.ok(!JSON.stringify(a.calls).includes(secret))
  const b=fixture({send:async()=>{throw Object.assign(new Error('429'),{status:429,retryAfter:80})}});assert.equal((await b.worker.run(settings)).state,'retry');assert.equal(b.calls[0][3].retrySeconds,80)
  const c=fixture({send:async()=>{throw Object.assign(new Error('429'),{status:429,retryAfter:4000})}});assert.equal((await c.worker.run(settings)).state,'failed')
})
test('pre-send validation failure is safe retry and prevents a delivery',async()=>{let n=0;const {worker,calls}=fixture({validator:{validate:async()=>{throw Error(secret)}},send:async()=>{n++}});assert.equal((await worker.run(settings)).state,'retry');assert.equal(n,0);assert.equal(calls[0][3].retrySeconds,300)})
test('disabled and overlapping worker runs do not start duplicate sends',async()=>{
  let release;const {worker}=fixture({send:()=>new Promise(r=>release=r)});assert.equal((await worker.run({...settings,enabled:false})).state,'disabled');const first=worker.run(settings);assert.equal((await worker.run(settings)).state,'busy');while(!release)await new Promise(r=>setImmediate(r));release(sent);assert.equal((await first).state,'sent')
})
test('transport supports basic group ID and preserves caption/buttons',async()=>{
  let request;const result=await sendPromotionDestination({token:secret,chatId:claim.chatId,message:{...payload,reply_markup:{inline_keyboard:[[{text:'Read',url:'https://example.org'}]]}},fetchImpl:async(url,init)=>{request={url,init};return {ok:true,json:async()=>({ok:true,result:{message_id:10,chat:{id:-12345}}})}}});assert.deepEqual(result,sent);assert.equal(new URL(request.url).hostname,'api.telegram.org');assert.equal(request.init.redirect,'error');assert.equal(JSON.parse(request.init.body).reply_markup.inline_keyboard[0][0].text,'Read')
})
test('album IDs must be unique and belong to exact destination',async()=>{
  const message={media:[1,2,3].map((n,i)=>({type:'photo',media:`https://cdn.example.org/${n}.jpg`,...(i===0?{caption:'Story'}:{})}))}
  const fetchImpl=async()=>({ok:true,json:async()=>({ok:true,result:[1,2,3].map(n=>({message_id:n,chat:{id:-12345},media_group_id:'album'}))})})
  assert.deepEqual((await sendPromotionDestination({token:secret,chatId:claim.chatId,message,fetchImpl})).messageIds,[1,2,3]);await assert.rejects(sendPromotionDestination({token:secret,chatId:'-9876',message,fetchImpl}),e=>e.uncertain===true)
})
test('transport never follows redirects and network error is sanitized',async()=>{await assert.rejects(sendPromotionDestination({token:secret,chatId:claim.chatId,message:payload,fetchImpl:async()=>{throw Error(secret)}}),e=>e.uncertain===true&&!e.message.includes(secret))})
test('SQL snapshots only once, protects target idempotency, leases and service-only access',()=>{
  const sql=readFileSync(new URL('../sql/telegramPromotion/31_v2_destination_delivery.sql',import.meta.url),'utf8');assert.match(sql,/unique\(queue_id,chat_id\)/);assert.match(sql,/on conflict do nothing/);assert.match(sql,/for update of x skip locked/);assert.match(sql,/status='uncertain'/);assert.match(sql,/q\.payload=p_payload/);assert.match(sql,/d\.chat_id is distinct from j\.telegram_chat_id/);assert.match(sql,/enable row level security/);assert.match(sql,/from public,anon,authenticated/);assert.doesNotMatch(sql,/update public\.telegram_promotion_queue\s+set/i)
})
