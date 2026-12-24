import test from 'node:test';import assert from 'node:assert/strict';import {revisionMatches} from './exitRevision.mjs';
const b={accountId:'a',symbol:'BTCUSDT',lastTradeId:'9007199254740993',lastExecutedAt:'2026-12-24T00:00:00Z'};
test('exact revision',()=>assert.equal(revisionMatches(b,{...b}),true));
test('changed revision or account',()=>{for(const p of [{...b,lastTradeId:'2'},{...b,accountId:'b'},{...b,lastTradeId:9007199254740993}])assert.equal(revisionMatches(b,p),false)});
