import test from 'node:test';import assert from 'node:assert/strict';import {reviewRecoveryIdentity as review} from './recoveryIdentityPreflight.mjs';
const r={id:'shd_'+'a'.repeat(32),account_id:'11111111-1111-4111-8111-111111111111',symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN',exchange_order_id:'9007199254740993'};
const o={clientOrderId:r.id,symbol:r.symbol,side:r.side,orderId:'9007199254740993'};
test('exact large string ID remains exact',()=>assert.equal(review(r,o).status,'IDENTITY_MATCH_ONLY'));
test('unsafe numeric ID denied',()=>assert.equal(review(r,{...o,orderId:9007199254740993}).status,'IDENTITY_MISMATCH'));
test('wrong identity denied',()=>{for(const p of [{symbol:'ETHUSDT'},{side:'SELL'},{clientOrderId:'wrong'},{orderId:'9007199254740994'}])assert.equal(review(r,{...o,...p}).status,'IDENTITY_MISMATCH')});
test('missing order stays held',()=>assert.equal(review(r,null).status,'ORDER_NOT_PROVEN'));
test('never grants release',()=>{assert.equal(review(r,o).safeToRelease,false);assert.equal(review(r,o).executionAllowed,false)});
test('invalid state rejected',()=>assert.equal(review({...r,state:'RECONCILED'},o).status,'INVALID_RESERVATION'));
