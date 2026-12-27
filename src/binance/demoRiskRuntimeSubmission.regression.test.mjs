import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskRuntimeChecks} from './demoRiskRuntimeChecks.mjs';
import {createDemoOrderExecution} from './demoOrderExecution.mjs';
import {createOrderSafety} from './orderSafety.mjs';
const accountId='12345678-1234-1234-1234-123456789abc';
const intent={accountId,id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'SELL',quantity:'0.001'};
const input={accountId,decisionId:'buy-1',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('submission never inherits reservation approval',async()=>{let calls=0;const checks=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>true,preSubmitGate:async()=>{calls++;return false;}});assert.equal(await checks.beforeReservation(intent),true);assert.equal(await checks.beforeSubmission(intent),false);assert.equal(calls,1);});
test('submission rejects truthy nonboolean and disabled during await',async()=>{let on=true;const checks=createDemoRiskRuntimeChecks({enabled:()=>on,preSubmitGate:async()=>{on=false;return true;}});assert.equal(await checks.beforeSubmission(intent),false);const other=createDemoRiskRuntimeChecks({enabled:()=>true,preSubmitGate:async()=>({ok:true})});assert.equal(await other.beforeSubmission(intent),false);});
test('real composed risk checks veto POST after durable reservation',async()=>{
 const calls=[];const riskChecks=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>{calls.push('final-review');return true;},preSubmitGate:async()=>{calls.push('submit-gate');return false;}});
 const safety=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>({id:accountId})},store:{reserve:async()=>{calls.push('reserve');return true;}}});
 const execution=createDemoOrderExecution({enabled:()=>true,safety,riskChecks,credentialsFor:async()=>({}),submit:async()=>{calls.push('POST');return {status:'ACKNOWLEDGED'};},markUnknown:async()=>{calls.push('unknown');return true;}});
 assert.equal((await execution.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['final-review','reserve','submit-gate','unknown']);
});
test('real composed risk checks permit one submit only after recheck',async()=>{
 const calls=[];const riskChecks=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>{calls.push('final-review');return true;},preSubmitGate:async()=>{calls.push('submit-gate');return true;}});
 const safety=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>{calls.push('active-account');return {id:accountId};}},store:{reserve:async()=>{calls.push('reserve');return true;}}});
 const execution=createDemoOrderExecution({enabled:()=>true,safety,riskChecks,credentialsFor:async()=>({}),submit:async()=>{calls.push('POST');return {status:'ACKNOWLEDGED'};},markUnknown:async()=>{calls.push('unknown');return true;}});
 assert.equal((await execution.run(input)).status,'ACKNOWLEDGED');
 assert.deepEqual(calls,['final-review','active-account','reserve','active-account','submit-gate','active-account','POST','unknown']);
 assert.equal((await execution.run(input)).status,'RECONCILIATION_REQUIRED');
});
