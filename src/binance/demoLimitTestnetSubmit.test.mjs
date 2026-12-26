import test from 'node:test';import assert from 'node:assert/strict';import {createLimitTestnetSubmit as make} from './demoLimitTestnetSubmit.mjs';import {createLimitSubmissionPreview as preview} from './demoLimitSubmissionPreview.mjs';
const p={symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.01',price:'100',newClientOrderId:'shd_'+'a'.repeat(32)},c={apiKey:'fake',secret:'fake'};
test('disabled',async()=>assert.rejects(make({fetcher:()=>assert.fail()})(p,c),/DISABLED/));
test('fixed testnet and exact limit',async()=>{const r=await make({enabled:()=>true,fetcher:async(u,o)=>{assert.equal(u,'https://testnet.binance.vision/api/v3/order');assert.equal(new URLSearchParams(o.body).get('price'),'100');return {ok:true,json:async()=>({symbol:p.symbol,clientOrderId:p.newClientOrderId,orderId:1})}}})(p,c);assert.equal(r.status,'ACKNOWLEDGED')});
test('market blocked',async()=>assert.rejects(make({enabled:()=>true,fetcher:()=>assert.fail()})({...p,type:'MARKET'},c)));
test('timeout no retry',async()=>{let n=0;await assert.rejects(make({enabled:()=>true,fetcher:async()=>{n++;throw Error('timeout')}})(p,c));assert.equal(n,1)});
test('wrong ack blocked',async()=>assert.rejects(make({enabled:()=>true,fetcher:async()=>({ok:true,json:async()=>({})})})(p,c)));
test('preview never authorizes',async()=>{const r=await preview({enabled:()=>true,read:async()=>({}),boundary:{inspect:()=>({status:'LIMIT_PAYLOAD_VERIFIED_HELD',executionAllowed:false})}})({});assert.equal(r.status,'READY_FOR_MANUAL_REVIEW');assert.equal(r.executionAllowed,false)});
