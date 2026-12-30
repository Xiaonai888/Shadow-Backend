import test from 'node:test';import assert from 'node:assert/strict';import {protectiveSellDispatchProof as proof} from './protectiveSellDispatchProof.mjs';
export const sample={accountId:'11111111-1111-4111-8111-111111111111',entryId:'shd_'+'1'.repeat(32),exitId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT',quantity:'0.1234567890123456',trigger:'STOP_LOSS',tradeId:'9007199254740993',executedAt:'2026-12-29T00:00:00.123456Z'};
test('exact proof preserved',()=>assert.deepEqual(proof(sample),sample));
for(const [k,v] of Object.entries({quantity:0.1,tradeId:1,symbol:'BTCUSD',trigger:'BUY',executedAt:'bad',exitId:sample.entryId}))test('reject '+k,()=>assert.equal(proof({...sample,[k]:v}),null));
