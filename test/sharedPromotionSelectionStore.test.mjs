import test from 'node:test'
import assert from 'node:assert/strict'
import {createSharedPromotionSelectionStore} from '../src/services/socialMedia/sharedPromotionSelectionStore.service.js'
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const ts='2026-11-29T04:00:00.000001Z'
const row={source_queue_id:uid(1),language:'km',post_kind:'group',topic:'night',caption_id:'night-1',items:[2,3,4].map(n=>({storyId:uid(n),episodeId:uid(n+10)})),source_due_at:ts,selected_at:ts,expires_at:'2026-11-29T04:30:00Z'}
const fake=data=>createSharedPromotionSelectionStore({rpc:async()=>({data})})
test('stage sends only source queue and attempt, no Telegram payload',async()=>{let args;const s=createSharedPromotionSelectionStore({rpc:async(n,a)=>{args=[n,a];return {data:{state:'staged'}}}});assert.deepEqual(await s.stage({id:uid(1),attempts:1,payload:{secret:'private'}}),{state:'staged'});assert.deepEqual(args,['shared_promotion_selection_stage_v9',{p_queue:uid(1),p_attempt:1}])})
test('existing is idempotent response',async()=>assert.deepEqual(await fake({state:'existing'}).stage({id:uid(1),attempts:2}),{state:'existing'}))
test('reject invalid source before RPC',async()=>{let calls=0;const s=createSharedPromotionSelectionStore({rpc:async()=>{calls++}});await assert.rejects(s.stage({id:'bad',attempts:1}),/JOB_INVALID/);await assert.rejects(s.stage({id:uid(1),attempts:6}),/JOB_INVALID/);assert.equal(calls,0)})
test('list projects bounded selection without private fields and preserves exact cursor',async()=>{let args;const s=createSharedPromotionSelectionStore({rpc:async(n,a)=>{args=a;return {data:[{...row,token_ciphertext:'private'}]}}});const x=await s.list('km',{limit:1,after:{selectedAt:ts,sourceId:uid(9)}});assert.equal(args.p_after_at,ts);assert.equal(x.items[0].items.length,3);assert.deepEqual(x.nextCursor,{selectedAt:ts,sourceId:uid(1)});assert.ok(!JSON.stringify(x).includes('private'))})
test('reject wrong language and duplicate episodes',async()=>{await assert.rejects(fake([{...row,language:'en'}]).list('km'),/RESPONSE_INVALID/);await assert.rejects(fake([{...row,items:row.items.map(x=>({...x,episodeId:uid(99)}))}]).list('km'),/RESPONSE_INVALID/)})
test('reject unbounded page or malformed cursor',async()=>{await assert.rejects(fake([]).list('km',{limit:51}),/LIST_INVALID/);await assert.rejects(fake([]).list('km',{after:{selectedAt:ts}}),/LIST_INVALID/)})
test('database errors are sanitized',async()=>{const s=createSharedPromotionSelectionStore({rpc:async()=>({error:{message:'private-token'}})});await assert.rejects(s.list('km'),e=>e.code==='SHARED_PROMOTION_DATABASE_FAILED'&&!e.message.includes('private'))})
