import test from 'node:test';import assert from 'node:assert/strict';import {createDemoAtomicStore} from './demoAtomicStore.mjs';import {createDemoControlStore} from './demoControlStore.mjs';
const accountId='12345678-1234-1234-1234-123456789abc';const input={accountId,decisionId:'d1',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
const mock=(fn)=>({schema(s){assert.equal(s,'public');return {rpc:fn}}});
test('guarded RPC only',async()=>{const store=createDemoAtomicStore(mock(async(n,a)=>{assert.equal(n,'binance_bot_reserve_demo_guarded');assert.equal(a.p_account,accountId);assert.match(a.p_id,/^shd_/);return {data:true}}));assert.equal(await store.reserve(input),true)});
test('reservation rejects false and errors',async()=>{assert.equal(await createDemoAtomicStore(mock(async()=>({data:false}))).reserve(input),false);await assert.rejects(createDemoAtomicStore(mock(async()=>({error:{}}))).reserve(input));});
test('control rejects invalid input before RPC',async()=>{await assert.rejects(createDemoControlStore(mock(()=>{throw Error('unexpected')})).set({accountId,enabled:true,maxDailyLoss:'0'}),/INVALID_CONTROL/)});
test('stop uses control RPC',async()=>{assert.equal(await createDemoControlStore(mock(async(n,a)=>{assert.equal(n,'binance_bot_set_demo_control');assert.equal(a.p_enabled,false);return {data:true}})).set({accountId,enabled:false,maxDailyLoss:'10'}),true)});
