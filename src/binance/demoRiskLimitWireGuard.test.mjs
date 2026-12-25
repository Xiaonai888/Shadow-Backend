import test from 'node:test';import assert from 'node:assert/strict';import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';import {reviewLimitWire} from './demoRiskLimitWireGuard.mjs';
const d={status:'DRAFT_ONLY',executionAllowed:false,type:'LIMIT',side:'BUY',timeInForce:'GTC',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',quantity:'0.01',price:'100'};const p=buildLimitWireContract(d);
test('match is not permission',()=>assert.deepEqual(reviewLimitWire(d,p),{status:'WIRE_MATCH_ONLY',executionAllowed:false}));
for(const patch of [{type:'MARKET'},{price:'101'},{quantity:'0.02'},{quoteOrderQty:'1'},{newClientOrderId:'other'}])test('reject '+JSON.stringify(patch),()=>assert.deepEqual(reviewLimitWire(d,{...p,...patch}),{status:'DENIED',executionAllowed:false}));
