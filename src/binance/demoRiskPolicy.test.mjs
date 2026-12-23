import test from 'node:test';import assert from 'node:assert/strict';import {checkDemoRisk} from './demoRiskPolicy.mjs';
const i={accountId:'a',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
const s={accountId:'a',symbol:'BTCUSDT',mode:'SPOT_DEMO',trading:true,at:1000,step:'0.001',price:'50000',minQty:'0.001',maxQty:'1',minNotional:'5',freeQuote:'100',freeBase:'1',ownedBase:'0.001',exposureQuote:'0'};
const p={enabled:true,symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100'};
const check=(a=i,b=s,c=p,t=1000)=>checkDemoRisk(a,b,c,t);
test('valid buy and sell',()=>{assert.equal(check(),true);assert.equal(check({...i,side:'SELL'}),true)});
test('reject stale, mismatched and live data',()=>{assert.equal(check(i,s,p,17000),false);assert.equal(check(i,{...s,accountId:'b'}),false);assert.equal(check(i,{...s,mode:'LIVE'}),false)});
test('reject invalid lot, insufficient balance and exposure',()=>{assert.equal(check({...i,quantity:'0.0011'}),false);assert.equal(check(i,{...s,freeQuote:'50'}),false);assert.equal(check(i,{...s,exposureQuote:'51'}),false)});
test('reject oversell and missing policy',()=>{assert.equal(check({...i,side:'SELL'},{...s,ownedBase:'0'}),false);assert.equal(check(i,s,{}),false)});
