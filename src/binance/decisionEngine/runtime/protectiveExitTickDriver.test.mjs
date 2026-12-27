import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitTickDriver} from './protectiveExitTickDriver.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
const evidence={...scope,status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false,exchangeEventVerified:false};
const trailing={status:'HOLD_PREVIEW',researchOnly:true,executionAllowed:false,exchangeEventVerified:false};
const make=(o={})=>createProtectiveExitTickDriver({fixed:{inspect:async()=>evidence},
  trailing:{inspect:async()=>trailing},enabled:()=>true,isolatedStaging:()=>true,
  activeAccount:()=>scope.accountId,clock:()=>10,...o});

test('default-disabled adapter never reads',async()=>{
  let reads=0;const d=make({enabled:()=>false,fixed:{inspect:async()=>{reads++;return evidence;}}});
  assert.equal((await d.inspect(scope)).status,'DISABLED');assert.equal(reads,0);
});
test('fixed and trailing read produce strictly non-executable diagnostics',async()=>{
  const d=make();
  assert.equal((await d.inspect(scope)).status,'NO_ACTION_MONITOR_ONLY');
  assert.equal((await d.inspect(scope,{trailingEnabled:true})).status,'NO_ACTION_MONITOR_ONLY');
  assert.deepEqual(d.diagnostics(),{running:false,stopped:false,started:2,completed:2,researchOnly:true,executionAllowed:false});
});
test('account switch during await fails closed',async()=>{
  let account=scope.accountId;const d=make({activeAccount:()=>account,
    fixed:{inspect:async()=>{account='other';return evidence;}}});
  assert.equal((await d.inspect(scope)).status,'ACCOUNT_CHANGED');
});
test('slow receipt fails closed',async()=>{
  let now=100;const d=make({clock:()=>now,maxDurationMs:1000,
    fixed:{inspect:async()=>{now=1200;return evidence;}}});
  assert.equal((await d.inspect(scope)).status,'EVIDENCE_EXPIRED');
});
test('single flight and drain on stop',async()=>{
  let finish;const pending=new Promise(resolve=>finish=resolve);
  const d=make({fixed:{inspect:async()=>{await pending;return evidence;}}});
  const first=d.inspect(scope);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await d.inspect(scope)).status,'BUSY');
  d.stop();finish();assert.equal((await first).status,'ACCOUNT_CHANGED');
  assert.equal((await d.inspect(scope)).status,'DISABLED');
});
test('bad scope and invalid mode do not read',async()=>{
  let reads=0;const d=make({fixed:{inspect:async()=>{reads++;return evidence;}}});
  assert.equal((await d.inspect({...scope,symbol:'INVALID'})).status,'INVALID_SCOPE');
  assert.equal((await d.inspect(scope,{trailingEnabled:'true'})).status,'INVALID_MODE');
  assert.equal(reads,0);
});
test('throw in source never leaks or rethrows',async()=>{
  const d=make({fixed:{inspect:async()=>{throw Error('secret exchange payload');}}});
  assert.equal((await d.inspect(scope)).status,'MONITOR_UNAVAILABLE');
  assert.equal(d.diagnostics().running,false);
});
