import test from 'node:test';import assert from 'node:assert/strict';import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
const d={status:'DRAFT_ONLY',executionAllowed:false,type:'LIMIT',side:'BUY',timeInForce:'GTC',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',quantity:'0.01',price:'100'};
test('exact limit contract',()=>{assert.deepEqual(buildLimitWireContract(d),{symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.01',price:'100',newClientOrderId:d.id});});
for(const patch of [{type:'MARKET'},{price:'0'},{quantity:1},{executionAllowed:true},{timeInForce:'IOC'},{id:'bad'}])test('reject '+JSON.stringify(patch),()=>assert.throws(()=>buildLimitWireContract({...d,...patch})));
