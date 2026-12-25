import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskRuntimeChecks} from './demoRiskRuntimeChecks.mjs';
const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('disabled by default',async()=>{const c=createDemoRiskRuntimeChecks({finalReview:async()=>true,preSubmitGate:async()=>true});assert.equal(await c.beforeReservation(intent),false);});
test('independent gates',async()=>{const c=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>true,preSubmitGate:async()=>false});assert.equal(await c.beforeReservation(intent),true);assert.equal(await c.beforeSubmission(intent),false);});
test('invalid scope rejected',async()=>{const c=createDemoRiskRuntimeChecks({enabled:()=>true,finalReview:async()=>true});assert.equal(await c.beforeReservation({...intent,quantity:'0'}),false);});
test('switch off during review',async()=>{let on=true;const c=createDemoRiskRuntimeChecks({enabled:()=>on,finalReview:async()=>{on=false;return true;}});assert.equal(await c.beforeReservation(intent),false);});
test('provider failure rejected',async()=>{const c=createDemoRiskRuntimeChecks({enabled:()=>true,preSubmitGate:async()=>{throw Error('offline');}});assert.equal(await c.beforeSubmission(intent),false);});
