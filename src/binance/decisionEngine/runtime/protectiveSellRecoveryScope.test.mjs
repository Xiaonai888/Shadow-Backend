import test from 'node:test';import assert from 'node:assert/strict';import {protectiveSellRecoveryScope as scope} from './protectiveSellRecoveryScope.mjs';
const accountId='77777777-7777-4777-8777-777777777777',plan={id:'shd_'+'8'.repeat(32),side:'SELL',symbol:'SOLUSDT'},held={status:'RECOVERY_LOOKUP_REQUIRED',executionAllowed:false,orderId:plan.id,symbol:plan.symbol};
test('exact scope',()=>assert.deepEqual(scope({accountId,plan,held}),{accountId,reservationId:plan.id}));
test('deny mismatches',()=>{for(const h of [{...held,orderId:'other'},{...held,symbol:'BTCUSDT'},{...held,executionAllowed:true},null])assert.equal(scope({accountId,plan,held:h}),null);assert.equal(scope({accountId,plan:{...plan,side:'BUY'},held}),null);});
