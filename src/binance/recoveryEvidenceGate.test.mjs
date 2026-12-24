import test from 'node:test';
import assert from 'node:assert/strict';
import {assessRecoveryEvidence} from './recoveryEvidenceGate.mjs';

const reservation = Object.freeze({id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN',quantity:'1.00000000'});
const order = Object.freeze({orderId:123,clientOrderId:reservation.id,symbol:'BTCUSDT',side:'BUY',status:'FILLED',executedQty:'1.00000000',cummulativeQuoteQty:'40000.00000000'});
const trade = Object.freeze({id:55,orderId:123,symbol:'BTCUSDT',isBuyer:true,qty:'1.00000000',quoteQty:'40000.00000000',commissionAsset:'BTC',commission:'0.00100000'});
const run = (override={}) => assessRecoveryEvidence({reservation,order,trades:[trade],baseAsset:'BTC',...override});

test('full fill with base fee remains evidence-only, never a release permit',()=>{
  const r=run();assert.equal(r.status,'EVIDENCE_COMPLETE_REQUIRES_LEDGER_VERIFICATION');
  assert.equal(r.baseAssetCommissionPresent,true);assert.equal(r.safeToRelease,false);
  assert.equal(r.executionAllowed,false);
});
test('unknown order never releases',()=>assert.equal(run({order:null}).status,'ORDER_NOT_PROVEN'));
test('open partial fill never releases',()=>assert.equal(run({order:{...order,status:'PARTIALLY_FILLED'}}).status,'ORDER_STILL_OPEN'));
for(const status of ['CANCELED','EXPIRED','REJECTED'])test(`terminal ${status} partial stays locked`,()=>{
 const r=run({order:{...order,status,executedQty:'0.5',cummulativeQuoteQty:'20000'},trades:[{...trade,qty:'0.5',quoteQty:'20000'}]});
 assert.equal(r.status,'TERMINAL_PARTIAL_REQUIRES_REVIEW');assert.equal(r.safeToRelease,false);
});
test('timeout or ambiguous exchange state remains locked',()=>assert.equal(run({order:{...order,status:'UNKNOWN'}}).safeToRelease,false));
test('conflicting client order id remains locked',()=>assert.equal(run({order:{...order,clientOrderId:'wrong'}}).status,'ORDER_IDENTITY_MISMATCH'));
test('duplicate trades are rejected',()=>assert.equal(run({trades:[trade,trade]}).status,'INVALID_TRADE'));
test('mismatched net execution is rejected',()=>assert.equal(run({order:{...order,executedQty:'0.5'}}).status,'FILL_TOTAL_MISMATCH'));
test('zero fill cannot be used as proof of no submitted order',()=>assert.equal(run({order:{...order,status:'REJECTED',executedQty:'0',cummulativeQuoteQty:'0'},trades:[]}).status,'ZERO_FILL_REQUIRES_ORDER_PROOF'));
test('SELL full fill is evidence-only',()=>assert.equal(run({reservation:{...reservation,side:'SELL'},order:{...order,side:'SELL'},trades:[{...trade,isBuyer:false}]}).safeToRelease,false));
