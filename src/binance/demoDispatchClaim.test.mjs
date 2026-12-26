import test from 'node:test';import assert from 'node:assert/strict';import {createDemoDispatchClaim as make} from './demoDispatchClaim.mjs';
const d={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+ 'a'.repeat(32)};
test('disabled',async()=>assert.equal(await make({client:{rpc:()=>assert.fail()}})(d),'DISABLED'));
test('invalid scope',async()=>assert.equal(await make({enabled:()=>true,client:{rpc:()=>assert.fail()}})({...d,id:'bad'}),'INVALID_SCOPE'));
test('exact claim',async()=>assert.equal(await make({enabled:()=>true,client:{rpc:async(n,p)=>{assert.equal(n,'binance_bot_claim_demo_dispatch');assert.equal(p.p_id,d.id);return {data:true}}}})(d),'CLAIMED_HELD'));
test('denial and ambiguity',async()=>{for(const data of [false,null,'true'])assert.equal(await make({enabled:()=>true,client:{rpc:async()=>({data})}})(d),'RECONCILIATION_REQUIRED')});
test('disable during claim',async()=>{let on=true;assert.equal(await make({enabled:()=>on,client:{rpc:async()=>{on=false;return {data:true}}}})(d),'RECONCILIATION_REQUIRED')});
