import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePostPartialScope,reviewPostPartialEvidence} from './protectiveExitPostPartialEvidence.mjs';

const accountId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const entryReservationId='shd_'+'1'.repeat(32);
const exitReservationId='shd_'+'2'.repeat(32);
const symbol='BTCUSDT';
const scope={accountId,entryReservationId,exitReservationId,symbol};
const before='2026-01-01T10:00:00.000Z',after='2026-01-02T10:00:00.000Z';
function fixture(){return {
 history:{account_id:accountId,entry_reservation_id:entryReservationId,
  exit_reservation_id:exitReservationId,remaining_quantity:'0.399',
  claim_snapshot:{account_id:accountId,entry_reservation_id:entryReservationId,
   exit_reservation_id:exitReservationId,symbol,bound_last_trade_id:11,bound_last_executed_at:before}},
 order:{id:exitReservationId,account_id:accountId,symbol,side:'SELL',state:'RECONCILED',quantity:'1'},
 state:{reservation_id:entryReservationId,account_id:accountId,symbol,quantity:'0.399',
  last_trade_id:'22',last_executed_at:after,armed_trade_id:'11',armed_executed_at:before},
 position:{account_id:accountId,symbol,base_asset:'BTC',quote_asset:'USDT',quantity:'0.399',
  last_trade_id:'22',last_executed_at:after},
 claims:[],pending:[],settledVerified:true,
};}
const status=(patch)=>reviewPostPartialEvidence(scope,{...fixture(),...patch}).status;

test('verified terminal partial SELL returns read-only manual review with stable revision key',()=>{
 const a=reviewPostPartialEvidence(scope,fixture());
 assert.equal(a.status,'PARTIAL_EXIT_REARM_REVIEW_READY');
 assert.equal(a.executionAllowed,false);assert.equal(a.rearmAllowed,false);
 assert.equal(a.submitAllowed,false);assert.equal(a.retryAllowed,false);
 assert.equal(a.revisionKey,reviewPostPartialEvidence(scope,fixture()).revisionKey);
 assert.equal(Object.isFrozen(a),true);
});
test('scope normalizes UUID case and rejects invalid identities',()=>{
 assert.deepEqual(normalizePostPartialScope({...scope,accountId:accountId.toUpperCase()}),scope);
 for(const bad of [{...scope,exitReservationId:entryReservationId},{...scope,symbol:'BTCUSD'},
  {...scope,accountId:'bad'},null])assert.equal(normalizePostPartialScope(bad),null);
});
test('no verifier or a single pending order keeps old revision held',()=>{
 assert.equal(status({settledVerified:false}),'UNRESOLVED_OR_UNVERIFIED');
 assert.equal(status({pending:[{id:exitReservationId}]}),'UNRESOLVED_OR_UNVERIFIED');
 assert.equal(status({claims:[{exit_reservation_id:exitReservationId}]}),'UNRESOLVED_OR_UNVERIFIED');
});
test('wrong history, account, order or side are rejected',()=>{
 let r=fixture();r.history.claim_snapshot.account_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 assert.equal(status({history:r.history}),'SCOPE_MISMATCH');
 assert.equal(status({order:{...fixture().order,state:'UNKNOWN'}}),'SCOPE_MISMATCH');
 assert.equal(status({order:{...fixture().order,side:'BUY'}}),'SCOPE_MISMATCH');
});
test('partial remaining quantity must exactly equal state and position',()=>{
 assert.equal(status({position:{...fixture().position,quantity:'0.4'}}),'QUANTITY_MISMATCH');
 assert.equal(status({state:{...fixture().state,quantity:'0.398'}}),'QUANTITY_MISMATCH');
 assert.equal(status({history:{...fixture().history,remaining_quantity:'0'}}),'QUANTITY_MISMATCH');
 assert.equal(status({history:{...fixture().history,remaining_quantity:'1'}}),'QUANTITY_MISMATCH');
});
test('stale or mismatched revision never reports review readiness',()=>{
 assert.equal(status({state:{...fixture().state,last_trade_id:'23'}}),'REVISION_NOT_READY');
 assert.equal(status({state:{...fixture().state,armed_trade_id:'22',armed_executed_at:after}}),'REVISION_NOT_READY');
 assert.equal(status({state:{...fixture().state,armed_trade_id:'10'}}),'HISTORY_REVISION_MISMATCH');
});
test('invalid timestamp and noncanonical decimals fail closed',()=>{
 assert.equal(status({state:{...fixture().state,last_executed_at:'yesterday'}}),'INVALID_EVIDENCE');
 assert.equal(status({position:{...fixture().position,quantity:'0.0000000000000000001'}}),'INVALID_EVIDENCE');
});
test('full closed SELL cannot re-arm; no new second exit authorization',()=>{
 const f=fixture();f.history.remaining_quantity='0';f.position.quantity='0';f.state.quantity='0';
 const a=reviewPostPartialEvidence(scope,f);
 assert.equal(a.status,'QUANTITY_MISMATCH');assert.equal(a.rearmAllowed,false);
});
