import test from 'node:test'
import assert from 'node:assert/strict'
import {createTelegramEventRuntime} from '../services/telegramEvent/runtime.service.js'
const id='11111111-1111-4111-8111-111111111111'
const now=Date.parse('2026-11-29T01:00:00Z')
const at=ms=>new Date(now+ms).toISOString()
function setup({social=true,telegram=true,factory,manualError}={}){
  const calls=[]
  const env={TELEGRAM_EVENT_ENABLED:String(telegram),TELEGRAM_EVENT_BOT_TOKEN:'123456:test_only',TELEGRAM_EVENT_SOCIAL_ENABLED:String(social)}
  const db={async rpc(name,args){
    calls.push([name,args])
    if(name.includes('_prepare_'))return {data:0}
    if(name==='telegram_event_claim_v1')return {data:null}
    if(name==='telegram_event_next_due_v1')return {data:at(45000)}
    if(name.includes('_manual_'))return manualError?{error:{message:manualError}}:{data:id}
    assert.fail(name)
  }}
  const runtime=createTelegramEventRuntime({db,env,clock:()=>now,socialFactory:factory??(async()=>({async tick(){calls.push(['social_tick']);return {state:'idle',nextDue:at(15000)}}}))})
  return {runtime,calls,env}
}
test('disabled social preserves original scheduler and avoids loading publisher',async()=>{
  const {runtime,calls}=setup({social:false,factory:()=>assert.fail('social loaded')})
  assert.equal(runtime.socialEnabled(),false)
  assert.equal(await runtime.tick(),45000)
  assert.deepEqual(calls.map(x=>x[0]),['telegram_event_prepare_v1','telegram_event_claim_v1','telegram_event_next_due_v1'])
})
test('social enabled prepares both in one RPC before workers and wakes at earliest due',async()=>{
  const {runtime,calls}=setup()
  assert.equal(runtime.socialEnabled(),true)
  assert.equal(await runtime.tick(),15000)
  assert.deepEqual(calls.map(x=>x[0]),['telegram_event_prepare_v8','telegram_event_claim_v1','social_tick','telegram_event_next_due_v1'])
  assert.deepEqual(calls[0][1],{p_social:true})
})
test('master Telegram runtime disabled prevents both workers and manual posting',async()=>{
  const {runtime,calls}=setup({telegram:false})
  assert.equal(runtime.socialEnabled(),false);assert.equal(await runtime.tick(),600000)
  await assert.rejects(runtime.postNow(id,{language:'km',request_id:id}),{code:'EVENT_BOT_DISABLED'})
  assert.deepEqual(calls,[])
})
test('multi-platform manual uses same request ID in one RPC',async()=>{
  const {runtime,calls}=setup()
  assert.deepEqual(await runtime.postNow(id,{language:'km',request_id:id}),{job_id:id,queued:true})
  assert.deepEqual(calls,[['telegram_event_manual_v8',{p_event:id,p_language:'km',p_request:id,p_social:true}]])
})
test('manual request returns structured destination errors',async()=>{
  const {runtime}=setup({manualError:'EVENT_SOCIAL_TARGET_NOT_READY'})
  await assert.rejects(runtime.postNow(id,{language:'km',request_id:id}),{code:'EVENT_SOCIAL_TARGET_NOT_READY',status:409})
})
test('invalid request does not enqueue',async()=>{
  const {runtime,calls}=setup()
  await assert.rejects(runtime.postNow(id,{language:'km',request_id:id,platform:'facebook'}))
  assert.deepEqual(calls,[])
})
test('social failure does not block Telegram and backs off loading',async()=>{
  let attempts=0
  const {runtime,calls}=setup({factory:async()=>{attempts++;throw Error('provider failure')}})
  assert.equal(await runtime.tick(),45000)
  assert.equal(await runtime.tick(),45000)
  assert.equal(attempts,1)
  assert.equal(calls.filter(x=>x[0]==='telegram_event_claim_v1').length,2)
})
test('social can be disabled again without invoking its worker',async()=>{
  const {runtime,calls,env}=setup()
  await runtime.tick();env.TELEGRAM_EVENT_SOCIAL_ENABLED='false'
  assert.equal(await runtime.tick(),45000)
  assert.equal(calls.filter(x=>x[0]==='social_tick').length,1)
})
