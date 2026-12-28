import test from 'node:test';import assert from 'node:assert/strict';import {createDemoLimitRecoveryAssembly} from './demoLimitRecoveryAssembly.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
test('cached release never authorizes execution or repeat dispatch',async()=>{
 let calls=0;const client={schema:()=>({from:()=>({select:()=>({eq:()=>({eq:()=>({limit:async()=>({data:[{id,account_id:accountId,side:'BUY',state:'UNKNOWN'}]})})})})})})};
 const a=createDemoLimitRecoveryAssembly({client,accountId,enabled:()=>true,dispatch:{run:async()=>{calls++;return {status:'ACKNOWLEDGED',orderId:id};}},recovery:{run:async()=>({status:'RELEASED'})}});
 const r=await a.run(id);assert.equal(r.reservationState,'UNKNOWN');assert.equal(r.status,'RECOVERY_REQUIRED');assert.equal(r.executionAllowed,false);await a.run(id);assert.equal(calls,1);
});
