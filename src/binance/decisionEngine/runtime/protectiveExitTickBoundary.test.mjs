import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeProtectiveTickScope,classifyProtectiveTick} from './protectiveExitTickBoundary.mjs';
const accountId='12345678-1234-1234-1234-123456789abc';
const reservationId='shd_'+'a'.repeat(32);
const symbol='BTCUSDT';
const scope={accountId,reservationId,symbol};
const fixed={...scope,status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false,exchangeEventVerified:false};
const trailing={status:'HOLD_PREVIEW',researchOnly:true,executionAllowed:false,exchangeEventVerified:false};

test('canonical scope and bad scope fail closed',()=>{
  assert.deepEqual(normalizeProtectiveTickScope({...scope,accountId:accountId.toUpperCase()}),scope);
  assert.equal(normalizeProtectiveTickScope({...scope,accountId:'BAD'}),null);
  assert.equal(normalizeProtectiveTickScope({...scope,extra:'untrusted'}).extra,undefined);
  assert.equal(classifyProtectiveTick({scope:{...scope,symbol:'bad'},fixed}).status,'INVALID_SCOPE');
});
test('hold never authorizes trading',()=>{
  assert.deepEqual(classifyProtectiveTick({scope,fixed}),{
    status:'NO_ACTION_MONITOR_ONLY',researchOnly:true,executionAllowed:false,reservationAllowed:false,
    submitAllowed:false,releaseAllowed:false,retryAllowed:false});
});
test('fixed threshold becomes manual review and not a reserve permission',()=>{
  for(const status of ['STOP_LOSS_RECEIPT_PREVIEW','TAKE_PROFIT_RECEIPT_PREVIEW']){
    const r=classifyProtectiveTick({scope,fixed:{...fixed,status}});
    assert.equal(r.status,'FIXED_SIGNAL_MANUAL_REVIEW');assert.equal(r.reservationAllowed,false);
  }
});
test('unverified or spoofed quote is denied',()=>{
  for(const item of [{...fixed,exchangeEventVerified:true},{...fixed,executionAllowed:true},
    {...fixed,accountId:'another'},{...fixed, status:'TRIGGERED'},undefined]){
    const r=classifyProtectiveTick({scope,fixed:item});assert.equal(r.executionAllowed,false);
    assert.notEqual(r.status,'NO_ACTION_MONITOR_ONLY');
  }
});
test('trailing threshold cannot authorize fixed SQL exit',()=>{
  const r=classifyProtectiveTick({scope,fixed,trailing:{...trailing,status:'STOP_LOSS_PREVIEW'},trailingEnabled:true});
  assert.equal(r.status,'TRAILING_SIGNAL_MANUAL_REVIEW');assert.equal(r.submitAllowed,false);
});
test('trailing hold is monitor-only and missing evidence blocks',()=>{
  assert.equal(classifyProtectiveTick({scope,fixed,trailing,trailingEnabled:true}).status,'NO_ACTION_MONITOR_ONLY');
  assert.equal(classifyProtectiveTick({scope,fixed,trailingEnabled:true}).status,'TRAILING_EVIDENCE_UNAVAILABLE');
});
