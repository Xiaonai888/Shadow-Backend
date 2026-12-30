import test from 'node:test';import assert from 'node:assert/strict';
import {protectiveSellSubmissionPlan} from './protectiveSellSubmissionPlan.mjs';
const p={accountId:'11111111-1111-4111-8111-111111111111',entryId:'shd_'+'1'.repeat(32),exitId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT',quantity:'0.123456789',trigger:'STOP_LOSS',tradeId:'12',executedAt:'2026-12-30T00:00:00Z'};
test('exact SELL plan',()=>assert.deepEqual(protectiveSellSubmissionPlan(p),{id:p.exitId,symbol:p.symbol,side:'SELL',quantity:p.quantity}));
test('numeric quantity rejected',()=>assert.equal(protectiveSellSubmissionPlan({...p,quantity:1}),null));
test('same entry and exit rejected',()=>assert.equal(protectiveSellSubmissionPlan({...p,exitId:p.entryId}),null));
