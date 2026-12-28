import test from 'node:test';
import assert from 'node:assert/strict';
import {createPromotionDiagnosticsAssembly} from './promotionDiagnosticsAssembly.service.js';
import {observeSelectionStore} from './promotionDiagnosticsSelectionStoreAdapter.service.js';
import {recordPromotionGuard} from './promotionDiagnosticsGuard.service.js';
test('assembly is inert until explicitly started; disabled wrappers preserve result',async()=>{
 let calls=0;const a=createPromotionDiagnosticsAssembly({db:{async rpc(){calls++;return {data:{enabled:false}}}}});
 const result={state:'staged',added:1};assert.equal(await a.dispatchStore({stage:async()=>result}).stage(),result);assert.equal(calls,0);
});
test('selection adapter preserves error and records actual outcome',async()=>{
 const events=[],runtime={active:()=>true,record:e=>events.push(e)};const job={kind:'update',id:'job-1'};const error=new Error('failure');
 const store=observeSelectionStore({stage:async()=>{throw error}},runtime);await assert.rejects(store.stage(job),e=>e===error);assert.equal(events.at(-1).status,'failed');
});
test('guard records explicit disabled branch only for update',()=>{
 const events=[],runtime={active:()=>true,record:e=>events.push(e)};const opts={stage:'bridge',enabled:false,reason:'FLAG_FALSE'};
 recordPromotionGuard(runtime,{kind:'update',id:'a'},opts);recordPromotionGuard(runtime,{kind:'solo',id:'b'},opts);assert.equal(events.length,1);assert.equal(events[0].status,'disabled');
});

import {createSharedPromotionSelectionBridge} from './sharedPromotionSelectionBridge.service.js';
test('bridge records actual disabled guard without calling store',async()=>{const events=[];const bridge=createSharedPromotionSelectionBridge({store:{stage(){throw Error('unexpected')}},diagnostics:{active:()=>true,record:e=>events.push(e)}});assert.deepEqual(await bridge.stageValidated({job:{kind:'update',id:'a'}}),{state:'disabled'});assert.equal(events.at(-1).reason,'FLAG_FALSE')});
test('diagnostics failure does not prevent selection',async()=>{const bridge=createSharedPromotionSelectionBridge({store:{stage:async()=>({state:'staged'})},enabled:()=>true,diagnostics:{active(){throw Error('offline')}}});assert.deepEqual(await bridge.stageValidated({job:{kind:'update',id:'a',language:'km',payload:{v2_revision:1}},settings:{enabled:true,language:'km'},decision:{eligible:true}}),{state:'staged'})});
