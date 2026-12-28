import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewExecutionClaimEvidence} from './demoExecutionClaimEvidence.mjs';
import {createExecutionRestartReview} from './demoExecutionRestartReview.mjs';
import {createExecutionOfflineBoundary} from './demoExecutionOfflineBoundary.mjs';

const draft=Object.freeze({
  accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  id:'shd_'+'a'.repeat(32),
  symbol:'BTCUSDT',
  side:'BUY',
  quantity:'0.001'
});

const row=Object.freeze({
  account_id:draft.accountId,
  id:draft.id,
  symbol:draft.symbol,
  side:draft.side,
  quantity:draft.quantity,
  state:'UNKNOWN',
  executionAllowed:false,
  retryAllowed:false,
  releaseAllowed:false
});

test('exact unresolved claim is held, never executable',()=>{
  const r=reviewExecutionClaimEvidence({draft,claim:row});
  assert.equal(r.accepted,true);assert.equal(r.executionAllowed,false);assert.equal(r.retryAllowed,false);
});
test('missing and mismatched claim both fail closed',()=>{
  for(const claim of [undefined,{...row,id:'shd_'+'b'.repeat(32)},{...row,state:'RECONCILED'},
    {...row,executionAllowed:true},{...row,retryAllowed:true},{...row,releaseAllowed:true}]){
    assert.equal(reviewExecutionClaimEvidence({draft,claim}).accepted,false);
  }
});
test('restart inspector performs exactly one read, no writes',async()=>{
  let reads=0;const inspect=createExecutionRestartReview({enabled:()=>true,readClaim:async d=>{reads++;assert.equal(d.id,draft.id);return row;}});
  assert.equal((await inspect.inspect(draft)).status,'UNRESOLVED_RECORD_HELD');assert.equal(reads,1);
  assert.deepEqual(Object.keys(inspect),['inspect']);
});
test('missing claim never establishes absence',async()=>{
  const r=createExecutionRestartReview({enabled:()=>true,readClaim:async()=>null});
  assert.equal((await r.inspect(draft)).status,'ABSENCE_NOT_PROVEN');
});
test('disabled boundary cannot read provider, and exposes no submit',async()=>{
  const b=createExecutionOfflineBoundary({readClaim:()=>assert.fail('no reads')});
  assert.equal((await b.inspect(draft)).status,'DISABLED');
  assert.equal(b.submit,undefined);assert.equal(b.capabilities.submit,false);
});
test('stale enable toggle fails closed',async()=>{
  let calls=0;const r=createExecutionRestartReview({enabled:()=>++calls===1,readClaim:async()=>row});
  assert.equal((await r.inspect(draft)).status,'DISABLED');
});
test('reader failures never authorize retry',async()=>{
  const r=createExecutionRestartReview({enabled:()=>true,readClaim:async()=>{throw Error('transient');}});
  assert.deepEqual(await r.inspect(draft),{status:'RECONCILIATION_REQUIRED',executionAllowed:false,retryAllowed:false,releaseAllowed:false});
});
