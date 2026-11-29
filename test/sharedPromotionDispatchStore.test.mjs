import test from 'node:test'
import assert from 'node:assert/strict'
import {createSharedPromotionDispatchStore} from '../src/services/socialMedia/sharedPromotionDispatchStore.service.js'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const row={source_queue_id:id(1),connection_id:id(2),language:'km',platform:'facebook',created_at:'2026-11-29T10:00:00Z',expires_at:'2026-11-29T10:30:00Z'}
const fake=(data,error=null)=>{const calls=[];return {calls,store:createSharedPromotionDispatchStore({async rpc(name,args){calls.push({name,args});return {data,error}}})}}
test('stages a bounded batch with exact RPC contract',async()=>{const f=fake({state:'staged',sourceId:id(1),added:50,more:true,token:'secret'});assert.deepEqual(await f.store.stage(),{state:'staged',sourceId:id(1),added:50,more:true});assert.deepEqual(f.calls,[{name:'shared_promotion_dispatch_stage_v10',args:{}}])})
test('idle is accepted',async()=>{assert.deepEqual(await fake({state:'idle'}).store.stage(),{state:'idle'})})
test('rejects malformed stage responses',async()=>{for(const r of [null,{state:'staged',sourceId:id(1),added:51,more:false},{state:'staged',sourceId:'bad',added:1,more:false},{state:'staged',sourceId:id(1),added:1,more:'false'}])await assert.rejects(fake(r).store.stage(),/RESPONSE_INVALID/)})
test('ready returns only safe references',async()=>{const f=fake([{...row,token_ciphertext:'private'}]);assert.deepEqual(await f.store.ready(10),[{sourceId:id(1),connectionId:id(2),language:'km',platform:'facebook',createdAt:row.created_at,expiresAt:row.expires_at}]);assert.deepEqual(f.calls,[{name:'shared_promotion_dispatch_ready_v10',args:{p_limit:10}}])})
test('invalid limits do not query database',async()=>{const f=fake([]);for(const n of [0,51,1.5,'5'])await assert.rejects(f.store.ready(n),/LIMIT_INVALID/);assert.equal(f.calls.length,0)})
test('rejects duplicate, expired-at-creation and invalid platform rows',async()=>{for(const rows of [[row,row],[{...row,expires_at:row.created_at}],[{...row,platform:'tiktok'}],[{...row,language:'unknown'}]])await assert.rejects(fake(rows).store.ready(),/RESPONSE_INVALID/)})
test('database errors do not leak provider or database secrets',async()=>{await assert.rejects(fake(null,{message:'private token'}).store.stage(),e=>e.message==='SHARED_DISPATCH_DATABASE_FAILED');const s=createSharedPromotionDispatchStore({rpc:async()=>{throw Error('private')}});await assert.rejects(s.ready(),e=>e.message==='SHARED_DISPATCH_DATABASE_FAILED')})
