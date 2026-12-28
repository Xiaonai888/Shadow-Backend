import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewRecoveryTerminalPartial as review} from './recoveryTerminalPartialReview.mjs';
const account_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'a'.repeat(32);
const reservation={id,account_id,symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN',quantity:'1'};
const order={orderId:123,clientOrderId:id,symbol:'BTCUSDT',side:'BUY',
  status:'CANCELED',origQty:'1',executedQty:'0.5',cummulativeQuoteQty:'25000'};
const trade={id:11,orderId:123,symbol:'BTCUSDT',isBuyer:true,
  qty:'0.5',quoteQty:'25000',commissionAsset:'BTC',commission:'0.001'};
const sample=(change={})=>review({reservation,order,trades:[trade],baseAsset:'BTC',...change});
test('terminal partial evidence is bounded, exact and never executable or releasable',()=>{
 const v=sample();
 assert.equal(v.status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
 assert.equal(v.filledBase,'0.5');assert.equal(v.remainingBase,'0.5');
 assert.equal(v.netBoughtBase,'0.499');assert.equal(v.quoteQuantity,'25000');
 for(const key of ['executionAllowed','safeToRelease','retryAllowed','positionWriteAllowed','submitAllowed'])
   assert.equal(v[key],false);
});
for(const status of ['EXPIRED','EXPIRED_IN_MATCH'])test(status+' partial held',()=>{
 assert.equal(sample({order:{...order,status}}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
for(const status of ['NEW','PARTIALLY_FILLED','FILLED','REJECTED','UNKNOWN'])
 test(status+' never treated as terminal partial',()=>{
  assert.equal(sample({order:{...order,status}}).status,'NOT_TERMINAL_PARTIAL');
 });
test('original order size must equal durable reservation size',()=>{
 for(const origQty of ['0.5','2','1e0',1,undefined])
   assert.notEqual(sample({order:{...order,origQty}}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
test('overfill and no fill are not terminal partial evidence',()=>{
 for(const qty of ['0','1','1.1'])
  assert.notEqual(sample({order:{...order,executedQty:qty}}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
test('trade quantity and quote must equal exchange totals',()=>{
 for(const trades of [[{...trade,qty:'0.4'}],[{...trade,quoteQty:'24999'}],[trade,trade]])
  assert.notEqual(sample({trades}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
test('account, order and symbol mismatches never pass',()=>{
 assert.notEqual(sample({reservation:{...reservation,account_id:'bad'}}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
 assert.notEqual(sample({order:{...order,clientOrderId:'wrong'}}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
 assert.notEqual(sample({baseAsset:'ETH'}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
test('base fees cannot use more than filled base',()=>{
 assert.notEqual(sample({trades:[{...trade,commission:'0.5'}]}).status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
});
test('SELL partial evidence must not infer net bought base',()=>{
 const v=sample({reservation:{...reservation,side:'SELL'},order:{...order,side:'SELL'},
  trades:[{...trade,isBuyer:false,commissionAsset:'USDT',commission:'1'}]});
 assert.equal(v.status,'TERMINAL_PARTIAL_EVIDENCE_HELD');
 assert.equal(Object.hasOwn(v,'netBoughtBase'),false);
});
