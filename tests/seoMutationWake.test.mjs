import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { isSeoMutationWakeRequest, seoMutationWakeEnabled } from '../src/services/seo/seoMutationWakePolicy.service.js'
import { createSeoMutationWake } from '../src/middleware/seoMutationWake.middleware.js'
const id = '00000000-0000-0000-0000-000000000001'
const ep = '00000000-0000-0000-0000-000000000002'
const base = `/api/stories/${id}`
const epath = `${base}/episodes/${ep}`
const env = () => ({SHADOW_SEO_MUTATION_WAKE_ENABLED:'true',SHADOW_SEO_SCHEDULER_ENABLED:'true'})
function fixture({settings=env(),wake,log=()=>{}}={}) {
  let wakes=0, nexts=0
  const handler=createSeoMutationWake({env:settings,wake:wake??(()=>{wakes++}),log})
  const res=new EventEmitter();res.statusCode=200
  return {res,settings,handle(req){handler(req,res,()=>{nexts++})},get wakes(){return wakes},get nexts(){return nexts}}
}
test('exact delete story and episode route matches',()=>{
  for(const path of [base,epath,`${base}/`]) assert.equal(isSeoMutationWakeRequest({method:'DELETE',path}),true)
  for(const path of [`${base}/cover`,`${base}/episodes/create`,'/api/stories/my','/api/author-stories/'+id])assert.equal(isSeoMutationWakeRequest({method:'DELETE',path}),false)
})
test('admin visibility and author status routes match',()=>{
  for(const path of [`/api/admin/stories/${id}/visibility`,`/api/admin/stories/authors/${id}/status`])assert.equal(isSeoMutationWakeRequest({method:'PATCH',path}),true)
})
test('story metadata edit can change eligibility',()=>assert.equal(isSeoMutationWakeRequest({method:'PUT',path:base,body:{description:'x'}}),true))
test('episode unpublish wakes, ordinary edits and normal publication do not',()=>{
  for(const path of [`${epath}/status`,`${base}/chat/episodes/${ep}/status`]){
    assert.equal(isSeoMutationWakeRequest({method:'PATCH',path,body:{status:'draft'}}),true)
    assert.equal(isSeoMutationWakeRequest({method:'PATCH',path,body:{status:'published'}}),false)
  }
  assert.equal(isSeoMutationWakeRequest({method:'PUT',path:epath,body:{status:'draft'}}),true)
  assert.equal(isSeoMutationWakeRequest({method:'PUT',path:epath,body:{content:'text'}}),false)
  assert.equal(isSeoMutationWakeRequest({method:'PUT',path:epath,body:{status:'published'}}),false)
})
test('read requests, views, likes, episode creates and chat saves do not wake',()=>{
  for(const [method,path] of [['GET',base],['HEAD',base],['OPTIONS',base],['POST',`/api/public/stories/${id}/episodes/${ep}/view`],['POST',`${base}/episodes/create`],['POST',`${base}/chat/episodes/save`],['POST',`${base}/like`]])assert.equal(isSeoMutationWakeRequest({method,path}),false)
})
test('reject malformed paths or missing method',()=>{
  for(const req of [null,{}, {method:'DELETE',path:base+'?x=1'},{method:'DELETE',path:base+'/../x'},{method:'DELETE',path:'/api/stories/bad'},{method:'DELETE',path:base+'x'},{method:'DELETE',path:['x']}])assert.equal(isSeoMutationWakeRequest(req),false)
})
test('disabled by default, neither flag alone enables',()=>{
  assert.equal(seoMutationWakeEnabled({}),false)
  for(const key of Object.keys(env()))assert.equal(seoMutationWakeEnabled({[key]:'true'}),false)
  const f=fixture({settings:{}});f.handle({method:'DELETE',path:base});assert.equal(f.res.listenerCount('finish'),0);assert.equal(f.nexts,1)
})
test('successful mutation wakes once, never before finish',()=>{
  const f=fixture();f.handle({method:'DELETE',path:base});assert.equal(f.nexts,1);assert.equal(f.wakes,0);f.res.emit('finish');f.res.emit('finish');assert.equal(f.wakes,1)
})
test('non-success responses and aborted connections never wake',()=>{
  for(const code of [301,400,401,403,404,429,500]){const f=fixture();f.res.statusCode=code;f.handle({method:'DELETE',path:base});f.res.emit('finish');assert.equal(f.wakes,0)}
  const f=fixture();f.handle({method:'DELETE',path:base});f.res.emit('close');assert.equal(f.wakes,0)
})
test('turning flag off while response pending suppresses wake',()=>{
  const f=fixture();f.handle({method:'DELETE',path:base});f.settings.SHADOW_SEO_MUTATION_WAKE_ENABLED='false';f.res.emit('finish');assert.equal(f.wakes,0)
})
test('wake failure cannot break completed response or leak raw errors',()=>{
  const logs=[];const f=fixture({wake:()=>{throw Error('secret')},log:(...args)=>logs.push(args)});f.handle({method:'DELETE',path:base});assert.doesNotThrow(()=>f.res.emit('finish'));assert.deepEqual(logs,[['[story-seo-wake]','failed']]);assert.equal(f.nexts,1)
})
