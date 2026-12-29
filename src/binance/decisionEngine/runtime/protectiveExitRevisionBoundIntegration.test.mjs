import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewPostPartialEvidence} from './protectiveExitPostPartialEvidence.mjs';
import {bindPostPartialRearmProof} from './protectiveExitRevisionBoundProof.mjs';
import {createProtectiveExitRevisionBoundRearm} from './protectiveExitRevisionBoundRearm.mjs';
const accountId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const entryReservationId='shd_'+'1'.repeat(32),exitReservationId='shd_'+'2'.repeat(32),symbol='BTCUSDT';
const scope={accountId,entryReservationId,exitReservationId,symbol};
const previous='2026-01-01T10:00:00.000Z',latest='2026-01-02T10:00:00.000Z';
function rows(){return {history:{account_id:accountId,entry_reservation_id:entryReservationId,
 exit_reservation_id:exitReservationId,remaining_quantity:'0.399',claim_snapshot:{account_id:accountId,
 entry_reservation_id:entryReservationId,exit_reservation_id:exitReservationId,symbol,
 bound_last_trade_id:11,bound_last_executed_at:previous}},
 order:{id:exitReservationId,account_id:accountId,symbol,side:'SELL',state:'RECONCILED',quantity:'1'},
 state:{reservation_id:entryReservationId,account_id:accountId,symbol,quantity:'0.399',
 last_trade_id:'22',last_executed_at:latest,armed_trade_id:'11',armed_executed_at:previous},
 position:{account_id:accountId,symbol,base_asset:'BTC',quote_asset:'USDT',
 quantity:'0.399',last_trade_id:'22',last_executed_at:latest},claims:[],pending:[],settledVerified:true};}
test('real Stage 215 evidence contract feeds the revision-bound argument contract',()=>{
 const reviewed=reviewPostPartialEvidence(scope,rows());
 assert.equal(reviewed.status,'PARTIAL_EXIT_REARM_REVIEW_READY');
 const proof=bindPostPartialRearmProof(scope,reviewed);
 assert.equal(proof.status,'REVISION_BOUND_PROOF');
 assert.equal(proof.rpcArgs.p_expected_remaining,'0.399000000000000000');
 assert.equal(proof.rpcArgs.p_expected_last_trade_id,'22');
 assert.equal(proof.rpcArgs.p_expected_armed_trade_id,'11');
});
test('no installed bound SQL means no SQL 114 fallback after valid history',async()=>{
 let writes=0;
 const reader={inspect:async()=>reviewPostPartialEvidence(scope,rows())};
 const client={schema:()=>({rpc:async()=>{writes++;throw Error('SHOULD_NOT_WRITE');}})};
 const run=createProtectiveExitRevisionBoundRearm({client,reader,
 enabled:()=>true,isolatedStaging:()=>true,approved:async()=>true});
 assert.equal((await run.run(scope)).status,'REVISION_BOUND_SQL_NOT_READY');
 assert.equal(writes,0);
});
test('partial SELL revised position makes previous approval invalid',()=>{
 const baseline=bindPostPartialRearmProof(scope,reviewPostPartialEvidence(scope,rows()));
 const changed=rows();changed.state.quantity='0.398';changed.position.quantity='0.398';
 const revised=reviewPostPartialEvidence(scope,changed);
 assert.notEqual(revised.status,'PARTIAL_EXIT_REARM_REVIEW_READY');
 assert.notEqual(bindPostPartialRearmProof(scope,revised).status,'REVISION_BOUND_PROOF');
 assert.equal(baseline.status,'REVISION_BOUND_PROOF');
});
