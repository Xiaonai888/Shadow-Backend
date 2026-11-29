import test from 'node:test'
import assert from 'node:assert/strict'
import {createEventSocialSettings} from '../services/telegramEvent/socialSettings.service.js'
const id='12345678-1234-4234-8234-123456789012'
const version='2026-11-28T00:00:00Z'
const row=(language='km',platform='facebook',connection_id=null)=>({language,platform,connection_id,updated_at:version,ready:Boolean(connection_id),assigned:Boolean(connection_id),token_ciphertext:'DO_NOT_EXPOSE'})
const db=(data,calls=[])=>({rpc:async(name,args)=>{calls.push({name,args});return {data}}})
test('list returns all 15 language-platform slots and strips credentials',async()=>{
  const rows=['km','en','zh','ja','ko'].flatMap(l=>['facebook','instagram','threads'].map(p=>row(l,p)))
  const result=await createEventSocialSettings(db(rows)).list()
  assert.equal(result.items.length,15);assert.equal(result.publishing_enabled,false);assert.ok(!JSON.stringify(result).includes('DO_NOT_EXPOSE'))
})
test('list rejects missing or duplicated slots',async()=>{
  for(const rows of [[],Array.from({length:15},()=>row())])await assert.rejects(createEventSocialSettings(db(rows)).list(),{code:'EVENT_SOCIAL_UNAVAILABLE'})
})
test('save forwards only validated mapping and revision',async()=>{
  const calls=[];const service=createEventSocialSettings(db({state:'saved',item:row('km','threads',id)},calls))
  const result=await service.save('km','threads',{connection_id:id,updated_at:version})
  assert.equal(result.item.connection_id,id);assert.equal(result.publishing_enabled,false)
  assert.deepEqual(calls,[{name:'telegram_event_social_save_v4',args:{p_language:'km',p_platform:'threads',p_connection:id,p_expected_updated_at:version}}])
})
test('clear mapping without revoking shared account',async()=>{
  const calls=[];const result=await createEventSocialSettings(db({state:'saved',item:row()},calls)).save('km','facebook',{connection_id:null,updated_at:version})
  assert.equal(result.item.connection_id,null);assert.equal(calls.length,1);assert.equal(calls[0].args.p_connection,null)
})
test('reject unsupported platform, invalid language and extra fields before database access',async()=>{
  const service=createEventSocialSettings({rpc:()=>assert.fail('unexpected database call')})
  for(const [l,p,input] of [['km','tiktok',{connection_id:id,updated_at:version}],['xx','facebook',{connection_id:id,updated_at:version}],['km','facebook',{connection_id:id,updated_at:version,token:'secret'}],['km','facebook',{connection_id:'bad',updated_at:version}]])await assert.rejects(service.save(l,p,input),{status:400})
})
test('stale and unavailable account errors remain distinct',async()=>{
  for(const [state,code] of [['conflict','EVENT_SOCIAL_CONFLICT'],['account_unavailable','EVENT_SOCIAL_ACCOUNT_UNAVAILABLE']])await assert.rejects(createEventSocialSettings(db({state})).save('km','facebook',{connection_id:id,updated_at:version}),{status:409,code})
})
test('reject database errors and mismatched returned mapping without leaking provider details',async()=>{
  const broken=createEventSocialSettings({rpc:async()=>({error:{message:'secret'}})})
  await assert.rejects(broken.list(),e=>e.status===503&&!e.message.includes('secret'))
  await assert.rejects(createEventSocialSettings(db({state:'saved',item:row('en','facebook',id)})).save('km','facebook',{connection_id:id,updated_at:version}),{code:'EVENT_SOCIAL_UNAVAILABLE'})
})
