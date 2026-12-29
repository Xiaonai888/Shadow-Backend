import test from 'node:test';
import assert from 'node:assert/strict';
import {bindPostPartialRearmProof} from './protectiveExitRevisionBoundProof.mjs';
const scope={accountId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 entryReservationId:'shd_'+'1'.repeat(32),exitReservationId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT'};
const a=Date.parse('2026-01-01T10:00:00.000Z'),b=Date.parse('2026-01-02T10:00:00.000Z');
const proof=()=>({status:'PARTIAL_EXIT_REARM_REVIEW_READY',executionAllowed:false,
 rearmAllowed:false,submitAllowed:false,retryAllowed:false,
 revisionKey:[scope.accountId,scope.entryReservationId,scope.exitReservationId,scope.symbol,
 '399000000000000000','22',String(b),'11',String(a)].join(':')});
test('exact SQL-bound values are derived from real Stage 215 revision key',()=>{
 const p=bindPostPartialRearmProof(scope,proof());
 assert.equal(p.status,'REVISION_BOUND_PROOF');
 assert.equal(p.rpcArgs.p_expected_remaining,'0.399000000000000000');
 assert.equal(p.rpcArgs.p_expected_last_trade_id,'22');
 assert.equal(p.rpcArgs.p_expected_last_executed_at,'2026-01-02T10:00:00.000Z');
 assert.equal(p.rpcArgs.p_expected_armed_trade_id,'11');
 assert.equal(p.executionAllowed,false);assert.equal(p.rearmAllowed,false);
 assert.equal(Object.isFrozen(p.rpcArgs),true);
});
test('missing verification flags cannot become an RPC proof',()=>{
 for(const patch of [{executionAllowed:true},{rearmAllowed:true},{submitAllowed:true},
  {retryAllowed:true},{status:'HISTORY_MISSING'}, {revisionKey:null}])
  assert.notEqual(bindPostPartialRearmProof(scope,{...proof(),...patch}).status,'REVISION_BOUND_PROOF');
});
test('wrong account, entry, exit or symbol cannot reuse approval',()=>{
 for(const patch of [{accountId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},
  {entryReservationId:'shd_'+'3'.repeat(32)},
  {exitReservationId:'shd_'+'4'.repeat(32)}, {symbol:'ETHUSDT'}])
  assert.equal(bindPostPartialRearmProof({...scope,...patch},proof()).status,'REVISION_SCOPE_MISMATCH');
});
test('noncanonical geometry and unadvanced revisions are held',()=>{
 const parts=proof().revisionKey.split(':');
 for(const [i,v] of [[4,'-1'],[4,'0'],[4,'1e18'],[5,'not-number'],[6,'NaN'],
  [7,'-1'],[8,'bad-time'],[4,'9'.repeat(49)]]){
  const items=[...parts];items[i]=v;
  assert.notEqual(bindPostPartialRearmProof(scope,{...proof(),revisionKey:items.join(':')}).status,'REVISION_BOUND_PROOF');
 }
 const unchanged=[...parts];unchanged[5]=unchanged[7];
 assert.equal(bindPostPartialRearmProof(scope,{...proof(),revisionKey:unchanged.join(':')}).status,'REVISION_NOT_ADVANCED');
});
