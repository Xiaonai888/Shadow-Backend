import test from 'node:test';import assert from 'node:assert/strict';import {createDemoWorkerClaim} from './demoWorkerClaim.mjs';
test('invalid ticks never reach RPC and ambiguous claims are denied',async()=>{
 let calls=0;const claim=createDemoWorkerClaim({schema:s=>{assert.equal(s,'public');return {rpc:async(n,a)=>{calls++;assert.equal(n,'binance_bot_claim_demo_tick');assert.equal(a.p_time,600000);return {data:'true'};}}}});
 for(const v of [-1,NaN,Infinity,1.5,'600000',Number.MAX_SAFE_INTEGER+1])assert.equal(await claim(v),false);
 assert.equal(calls,0);assert.equal(await claim(600000),false);assert.equal(calls,1);
});
