import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskRuntimeAssembly} from './demoRiskRuntimeAssembly.mjs';
const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('default assembly never calls providers',async()=>{let calls=0;const provider=async()=>{calls++;throw Error('unexpected');};const checks=createDemoRiskRuntimeAssembly({policyFor:provider,portfolioFor:provider,marketFor:provider,stateFor:provider});assert.equal(await checks.beforeReservation(intent),false);assert.equal(await checks.beforeSubmission(intent),false);assert.equal(calls,0);});
test('assembly fails closed on provider outage',async()=>{const provider=async()=>{throw Error('offline');};const checks=createDemoRiskRuntimeAssembly({enabled:()=>true,policyFor:provider,portfolioFor:provider,marketFor:provider,stateFor:provider});assert.equal(await checks.beforeReservation(intent),false);assert.equal(await checks.beforeSubmission(intent),false);});
