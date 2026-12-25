import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskRuntimeChecks} from './demoRiskRuntimeChecks.mjs';
const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'SELL',quantity:'0.001'};
test('submission never inherits reservation approval',async()=>{let calls=0;const checks=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>true,preSubmitGate:async()=>{calls++;return false;}});assert.equal(await checks.beforeReservation(intent),true);assert.equal(await checks.beforeSubmission(intent),false);assert.equal(calls,1);});
test('submission rejects truthy nonboolean and disabled during await',async()=>{let on=true;const checks=createDemoRiskRuntimeChecks({enabled:()=>on,preSubmitGate:async()=>{on=false;return true;}});assert.equal(await checks.beforeSubmission(intent),false);const other=createDemoRiskRuntimeChecks({enabled:()=>true,preSubmitGate:async()=>({ok:true})});assert.equal(await other.beforeSubmission(intent),false);});
