import test from 'node:test'
import assert from 'node:assert/strict'
import {createEventMultiHistory} from '../services/telegramEvent/eventMultiHistory.service.js'
const id='11111111-1111-4111-8111-111111111111'
const row={id,event_id:id,language:'km',platform:'facebook',status:'sent',attempts:1,external_post_id:'12_34',destination_name:'Page',token_ciphertext:'secret',message:'private'}
test('history defaults to all platforms and strips non-history fields',async()=>{
  const history=createEventMultiHistory({rpc:async(name,args)=>{assert.equal(name,'telegram_event_history_v7');assert.deepEqual(args,{p_language:'km',p_platform:'all',p_status:'all',p_days:1,p_page:1,p_event:null});return {data:{items:[row],page:1,has_more:false}}}})
  const result=await history({language:'km'});assert.equal(result.items[0].destination_name,'Page');assert.ok(!JSON.stringify(result).includes('secret'));assert.ok(!Object.hasOwn(result.items[0],'message'))
})
test('platform, period, event, status and pagination are passed to RPC',async()=>{
  const history=createEventMultiHistory({rpc:async(name,args)=>{assert.deepEqual(args,{p_language:'km',p_platform:'threads',p_status:'failed',p_days:7,p_page:2,p_event:id});return {data:{items:[],page:2,has_more:false}}}})
  await history({language:'km',platform:'threads',status:'failed',days:'7',page:'2',event_id:id})
})
test('invalid filter fails before any RPC',async()=>{
  const history=createEventMultiHistory({rpc:()=>assert.fail('RPC')})
  for(const input of [{platform:'tiktok'},{page:0},{page:'1e2'},{days:2},{status:'unknown'}])await assert.rejects(history({language:'km',...input}),{code:'EVENT_HISTORY_INVALID'})
})
test('reject invalid server response and cross-platform rows',async()=>{
  const history=createEventMultiHistory({rpc:async()=>({data:{items:[row],page:1,has_more:false}})})
  await assert.rejects(history({language:'km',platform:'telegram'}),{code:'EVENT_HISTORY_UNAVAILABLE'})
})
test('RPC failure returns safe error',async()=>{
  const history=createEventMultiHistory({rpc:async()=>{throw new Error('secret')}})
  await assert.rejects(history({language:'km'}),e=>e.code==='EVENT_HISTORY_UNAVAILABLE'&&!e.message.includes('secret'))
})
