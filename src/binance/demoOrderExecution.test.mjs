import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoOrderExecution} from './demoOrderExecution.mjs';
import {orderIntent} from './orderIntent.mjs';
const input={accountId:'12345678-1234-1234-1234-123456789abc',decisionId:'test',symbol:'BTCUSDT',side:'SELL',quantity:'0.001'};
function setup(overrides={}) {
 const calls=[];
 const run=createDemoOrderExecution({enabled:()=>true,
  riskChecks:{beforeReservation:async()=>{calls.push('risk-before');return true;},beforeSubmission:async()=>{calls.push('risk-after');return true;}},
  credentialsFor:async()=>{calls.push('credentials');return {};},
  safety:{reserve:async i=>{calls.push('reserve');return {status:'RESERVED',orderId:i.id};},
          recheck:async()=>{calls.push('account-recheck');return true;}},
  submit:async()=>{calls.push('submit');return {status:'ACKNOWLEDGED'};},
  markUnknown:async()=>{calls.push('unknown');return true;},...overrides});
 return {run,calls};
}
const normal=['risk-before','credentials','reserve','risk-after','account-recheck','submit','unknown'];
test('risk review, reservation and pre-submit recheck occur in order',async()=>{
 const {run,calls}=setup();assert.equal((await run.run(input)).status,'ACKNOWLEDGED');
 assert.deepEqual(calls,normal);
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(calls,normal);
});
test('disabled never reads or submits',async()=>{
 const {run,calls}=setup({enabled:()=>false});
 assert.equal((await run.run(input)).status,'DISABLED');assert.deepEqual(calls,[]);
});
test('blocked reservation never submits or retries',async()=>{
 let reserves=0;const {run,calls}=setup({safety:{reserve:async()=>{reserves++;return {status:'BLOCKED'};},recheck:async()=>true}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(reserves,1);assert.deepEqual(calls,['risk-before','credentials']);
});
test('timeout marks unknown without retry',async()=>{
 let n=0;const {run,calls}=setup({submit:async()=>{n++;throw Error('timeout');}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(n,1);assert.deepEqual(calls,normal.map(x=>x==='submit'?null:x).filter(Boolean));
});
test('wrong reservation id blocks submission',async()=>{
 const {run,calls}=setup({safety:{reserve:async()=>({status:'RESERVED',orderId:'wrong'}),recheck:async()=>true}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['risk-before','credentials']);
});
test('stop after reservation prevents submit and records unknown',async()=>{
 let enabled=true;const {run,calls}=setup({enabled:()=>enabled,
  safety:{reserve:async()=>{calls.push('reserve');enabled=false;return {status:'RESERVED',orderId:orderIntent(input).id};},recheck:async()=>true}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['risk-before','credentials','reserve','risk-after','unknown']);
});
test('concurrent requests never double reserve or submit',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const {run,calls}=setup({safety:{reserve:async i=>{calls.push('reserve');await gate;return {status:'RESERVED',orderId:i.id};},recheck:async()=>{calls.push('account-recheck');return true;}}});
 const first=run.run(input);const second=await run.run(input);
 assert.equal(second.status,'BUSY');release();assert.equal((await first).status,'ACKNOWLEDGED');
 assert.deepEqual(calls,normal);
});
test('ambiguous reserve response remains held after error',async()=>{
 let attempts=0;const {run}=setup({safety:{reserve:async()=>{attempts++;throw Error('db timeout');},recheck:async()=>true}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');assert.equal(attempts,1);
});
test('missing risk or account guards fail at construction',()=>{
 assert.throws(()=>createDemoOrderExecution({}),/INVALID_EXECUTION_DEPENDENCIES/);
 const {run}=setup();assert.equal(typeof run.run,'function');
});
test('risk veto before reservation does not read credentials or write',async()=>{
 const {run,calls}=setup({riskChecks:{beforeReservation:async()=>{calls.push('risk-before');return false;},beforeSubmission:async()=>assert.fail('never')}});
 assert.equal((await run.run(input)).status,'RISK_BLOCKED');assert.deepEqual(calls,['risk-before']);
});
test('pre-submit risk veto holds claim and never submits',async()=>{
 const {run,calls}=setup({riskChecks:{beforeReservation:async()=>{calls.push('risk-before');return true;},beforeSubmission:async()=>{calls.push('risk-after');return false;}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['risk-before','credentials','reserve','risk-after','unknown']);
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
});
test('active account changed after risk vetoes submission',async()=>{
 const {run,calls}=setup({safety:{reserve:async i=>{calls.push('reserve');return {status:'RESERVED',orderId:i.id};},recheck:async()=>{calls.push('account-recheck');return false;}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['risk-before','credentials','reserve','risk-after','account-recheck','unknown']);
});
test('revoked after asynchronous risk check does not submit',async()=>{
 let enabled=true;const {run,calls}=setup({enabled:()=>enabled,riskChecks:{beforeReservation:async()=>{calls.push('risk-before');return true;},beforeSubmission:async()=>{calls.push('risk-after');enabled=false;return true;}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['risk-before','credentials','reserve','risk-after','unknown']);
});
test('markUnknown failure cannot make ACK look safe',async()=>{
 const {run,calls}=setup({markUnknown:async()=>{calls.push('unknown');throw Error('db lost');}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(calls,normal);
});
