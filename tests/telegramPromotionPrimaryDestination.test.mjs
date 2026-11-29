import test from 'node:test'
import assert from 'node:assert/strict'
import {createPrimaryPromotionDestination} from '../src/services/telegramPromotion/primaryDestination.service.js'
const revision='2026-11-29T08:00:00.000Z',chatId='-1001234567890',body={chatId,revision}
const empty={language:'km',chatId:null,kind:null,title:null,enabled:false,revision}
const saved={...empty,chatId,kind:'group',title:'Group'}
function fixture({data={state:'saved',item:saved},get=empty,token='123:test',verified={chatId,kind:'group',title:'Group'},dbError=false}={}){
  const calls=[],checks=[]
  const service=createPrimaryPromotionDestination({db:{async rpc(name,args){calls.push([name,args]);return dbError?{error:{message:'private'}}:{data:name.includes('_get_')?get:data}}},token:()=>token,verify:async args=>{checks.push(args);return verified}})
  return {service,calls,checks}
}
test('read empty primary without calling Telegram',async()=>{const {service,checks}=fixture();assert.deepEqual(await service.get('km'),empty);assert.equal(checks.length,0)})
test('legacy primary remains visible without fabricated kind or title',async()=>{const row={...empty,chatId,enabled:true};assert.deepEqual(await fixture({get:row}).service.get('km'),row)})
test('verified supergroup can become primary without enabling promotion',async()=>{const {service,calls,checks}=fixture();assert.deepEqual(await service.set('km',body),{item:saved});assert.equal(checks.length,1);assert.deepEqual(calls[0],["telegram_promotion_primary_set_v1",{p_language:'km',p_chat_id:chatId,p_kind:'group',p_title:'Group',p_revision:revision}]);assert.ok(!JSON.stringify(calls).includes('123:test'))})
test('username resolves to canonical verified primary ID',async()=>{const {service,calls}=fixture();await service.set('km',{chatId:'@groupname',revision});assert.equal(calls[0][1].p_chat_id,chatId)})
test('basic group primary explicitly rejected without database write',async()=>{const {service,calls,checks}=fixture();await assert.rejects(service.set('km',{chatId:'-12345',revision}),/SUPERGROUP_REQUIRED/);assert.equal(calls.length+checks.length,0)})
test('invalid language and stale or malformed input never call providers',async()=>{const {service,calls,checks}=fixture();await assert.rejects(service.set('fr',body),/LANGUAGE_INVALID/);await assert.rejects(service.set('km',{chatId,revision:'bad'}),/INPUT_INVALID/);assert.equal(calls.length+checks.length,0)})
test('missing bot token prevents write',async()=>{const {service,calls,checks}=fixture({token:''});await assert.rejects(service.set('km',body),/BOT_NOT_CONFIGURED/);assert.equal(calls.length+checks.length,0)})
test('mismatched canonical ID rejected',async()=>{const {service,calls}=fixture({verified:{chatId:'-1001234567891',kind:'group',title:'Group'}});await assert.rejects(service.set('km',body),/RESPONSE_INVALID/);assert.equal(calls.length,0)})
test('existing primary and concurrent modification remain protected',async()=>{for(const state of ['primary_exists','conflict','destination_conflict'])await assert.rejects(fixture({data:{state}}).service.set('km',body),e=>e.status===409)})
test('unexpected automatic activation rejected',async()=>{await assert.rejects(fixture({data:{state:'saved',item:{...saved,enabled:true}}}).service.set('km',body),/RESPONSE_INVALID/)})
test('database details are not exposed',async()=>{await assert.rejects(fixture({dbError:true}).service.set('km',body),e=>e.status===503&&!e.message.includes('private'))})
