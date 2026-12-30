import test from 'node:test';import assert from 'node:assert/strict';
import {createContentRuntime} from './runtime.js';import {checkContentReadiness} from './readiness.js';
const db={from(){throw Error('unexpected read')},rpc(){throw Error('unexpected rpc')}};
test('disabled runtime never accesses database or provider',async()=>{const r=createContentRuntime({db,env:{},fetchImpl:()=>{throw Error('unexpected provider')}});for(const fn of Object.values(r.service))await assert.rejects(fn(),{code:'AIC_DISABLED'});assert.deepEqual(await r.tick(),{skipped:true,archived:0})});
test('missing media adapter fails closed',async()=>{const r=createContentRuntime({db,env:{ADMIN_AI_CONTENT_ENABLED:'true'}});await assert.rejects(r.service.replaceMedia(),{code:'AIC_MEDIA_UNAVAILABLE'})});
test('generation separately disabled',async()=>{const r=createContentRuntime({db,env:{ADMIN_AI_CONTENT_ENABLED:'true'}});await assert.rejects(r.service.generate('00000000-0000-0000-0000-000000000001',{requestId:'00000000-0000-0000-0000-000000000002'}),{code:'AIC_GENERATION_DISABLED'})});
test('readiness requires explicit true',async()=>{for(const data of [false,null,{},true]){const r=await checkContentReadiness({db:{rpc:async()=>({data})},env:{ADMIN_AI_CONTENT_ENABLED:'true'}});assert.equal(r.ready,data===true)}});
