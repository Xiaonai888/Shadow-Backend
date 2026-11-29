import test from 'node:test'
import assert from 'node:assert/strict'
import {createSharedPromotionPublisher} from '../src/services/socialMedia/sharedPromotionPublisher.service.js'
const job={id:'job',language:'km',caption_id:null}
const items=[{story_id:'s',episode_id:'e'}]
function fixture({active=true,platform='facebook'}={}){
  let links=0,claims=0,posts=0,finished=[],errors=[]
  const context={connection:{platform,external_id:'123',token_ciphertext:'cipher'},rule:{}}
  const store={linkNext:async()=>{links++;return {state:'linked'}},claim:async()=>{claims++;return {job,items}},context:async()=>context,finish:async(j,s,o)=>{finished.push([s,o])}}
  const workerOptions={loadPost:async()=>({platform,language:'km',format:'cover',storyIds:['s'],episodeIds:['e'],captionId:null}),decryptToken:()=> 'token',prepareMedia:async({post})=>post,publishFacebook:async()=>{posts++;return {postId:'123'}},prepareInstagram:async()=>({state:'container_created',containerId:'c'}),createInstagramCarousel:async()=>null,publishInstagramContainer:async()=>{posts++;return {state:'published',postId:'123'}},threadsPublisher:{prepare:async()=>({state:'container_created',containerId:'c'}),carousel:async()=>null,publish:async()=>{posts++;return {state:'published',postId:'123'}}}}
  const run=()=>createSharedPromotionPublisher({store,workerOptions,enabled:()=>active,onError:e=>errors.push(e)})
  return {store,workerOptions,run,counts:()=>({links,claims,posts,finished,errors}),disable:()=>{active=false}}
}
test('off performs no database or publisher operations',async()=>{const f=fixture({active:false});assert.equal((await f.run().run()).state,'disabled');assert.equal(f.counts().claims,0);assert.equal(f.counts().links,0)})
for(const platform of ['facebook','instagram','threads'])test(`existing ${platform} publisher is reused once per bounded tick`,async()=>{const f=fixture({platform});const r=await f.run().run();assert.equal(r.linked,5);assert.equal(r.worker.state,'published');assert.equal(f.counts().posts,1);assert.equal(f.counts().claims,1);assert.equal(f.counts().finished[0][0],'published')})
test('revoked context cancels without sending',async()=>{const f=fixture();f.store.context=async()=>null;const r=await f.run().run();assert.equal(r.worker.state,'cancelled');assert.equal(f.counts().posts,0)})
test('provider unknown outcome is needs_review, not retried',async()=>{const f=fixture();f.workerOptions.publishFacebook=async()=>{throw Error('network')};const r=await f.run().run();assert.equal(r.worker.state,'needs_review');assert.equal(f.counts().finished.length,1)})
test('failed link does not stop already queued work',async()=>{const f=fixture();f.store.linkNext=async()=>{throw Error('private')};const r=await f.run().run();assert.equal(r.worker.state,'published');assert.deepEqual(f.counts().errors,[{code:'SOCIAL_SHARED_LINK_FAILED'}])})
test('kill switch during linking prevents publishing',async()=>{const f=fixture();f.store.linkNext=async()=>{f.disable();return {state:'linked'}};assert.equal((await f.run().run()).state,'disabled');assert.equal(f.counts().claims,0)})
test('concurrent tick does not run again',async()=>{const f=fixture();let release;f.store.linkNext=()=>new Promise(r=>{release=r});const p=f.run();const first=p.run();assert.equal((await p.run()).state,'busy');release({state:'idle'});assert.equal((await first).state,'ok')})
