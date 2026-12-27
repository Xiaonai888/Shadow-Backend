import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoOrderExecution} from './demoOrderExecution.mjs';
import {orderIntent} from './orderIntent.mjs';
const input={accountId:'12345678-1234-1234-1234-123456789abc',decisionId:'test',symbol:'BTCUSDT',side:'SELL',quantity:'0.001'};
function setup(overrides={}){
 const calls=[];
 const run=createDemoOrderExecution({enabled:()=>true,credentialsFor:async()=>({}),
  safety:{reserve:async i=>{calls.push('reserve');return {status:'RESERVED',orderId:i.id};}},
  submit:async()=>{calls.push('submit');return {status:'ACKNOWLEDGED'};},
  markUnknown:async()=>{calls.push('unknown');return true;},...overrides});
 return {run,calls};
}
test('reservation precedes submission and remains unresolved',async()=>{
 const {run,calls}=setup();assert.equal((await run.run(input)).status,'ACKNOWLEDGED');
 assert.deepEqual(calls,['reserve','submit','unknown']);
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['reserve','submit','unknown']);
});
test('disabled never reads or submits',async()=>{
 const {run,calls}=setup({enabled:()=>false});
 assert.equal((await run.run(input)).status,'DISABLED');assert.deepEqual(calls,[]);
});
test('blocked reservation never submits or retries',async()=>{
 let reserves=0;const {run,calls}=setup({safety:{reserve:async()=>{reserves++;return {status:'BLOCKED'};}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(reserves,1);assert.deepEqual(calls,[]);
});
test('timeout marks unknown without retry',async()=>{
 let n=0;const {run,calls}=setup({submit:async()=>{n++;throw Error('timeout');}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(n,1);assert.deepEqual(calls,['reserve','unknown']);
});
test('wrong reservation id blocks submission',async()=>{
 const {run,calls}=setup({safety:{reserve:async()=>({status:'RESERVED',orderId:'wrong'})}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(calls,[]);
});
test('stop after reservation prevents submit and records unknown',async()=>{
 let enabled=true;const {run,calls}=setup({enabled:()=>enabled,
  safety:{reserve:async()=>{calls.push('reserve');enabled=false;return {status:'RESERVED',orderId:orderIntent(input).id};}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['reserve','unknown']);
});
test('concurrent requests never double reserve or submit',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);
 const {run,calls}=setup({safety:{reserve:async i=>{calls.push('reserve');await gate;return {status:'RESERVED',orderId:i.id};}}});
 const first=run.run(input);const second=await run.run(input);
 assert.equal(second.status,'BUSY');release();assert.equal((await first).status,'ACKNOWLEDGED');
 assert.deepEqual(calls,['reserve','submit','unknown']);
});
test('ambiguous reserve response remains held after error',async()=>{
 let attempts=0;const {run}=setup({safety:{reserve:async()=>{attempts++;throw Error('db timeout');}}});
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await run.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(attempts,1);
});
