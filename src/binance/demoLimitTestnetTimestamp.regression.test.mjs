import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createLimitTestnetSubmit} from './demoLimitTestnetSubmit.mjs';

const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const orderId='shd_'+'d'.repeat(32);
const wire=Object.freeze({symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',
  quantity:'0.01',price:'50000',newClientOrderId:orderId});
const creds=Object.freeze({apiKey:'FAKE-KEY',secret:'FAKE-SECRET'});
const authorized=Object.freeze({status:'DURABLE_DISPATCH_AUTHORIZED',
  dispatchAuthorized:true,executionAllowed:false,accountId,orderId,
  symbol:wire.symbol,quantity:wire.quantity,price:wire.price});

// Tests run offline; no real Binance API, secret, funds or provider requests.
test('fresh time is sampled AFTER durable SQL authorization, not before',async()=>{
  let now=1800000000000,clockCalls=0,authorizationCalls=0,httpCalls=0;
  const send=createLimitTestnetSubmit({accountId,enabled:()=>true,
    clock:()=>{clockCalls++;return now;},
    authorizationFor:async()=>{authorizationCalls++;now+=7000;return authorized;},
    fetcher:async(url,opts)=>{
      httpCalls++;assert.equal(url,'https://testnet.binance.vision/api/v3/order');
      const p=new URLSearchParams(opts.body);
      assert.equal(p.get('timestamp'),'1800000007000');
      assert.equal(p.get('newClientOrderId'),orderId);
      const sig=p.get('signature');p.delete('signature');
      assert.equal(sig,createHmac('sha256',creds.secret).update(p.toString()).digest('hex'));
      return {ok:true,json:async()=>({symbol:wire.symbol,clientOrderId:orderId,orderId:5})};
    },
  });
  assert.equal((await send(wire,creds)).status,'ACKNOWLEDGED');
  assert.equal(clockCalls,2);assert.equal(authorizationCalls,1);assert.equal(httpCalls,1);
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(httpCalls,1);
});

test('invalid preflight time never claims or submits',async()=>{
  let claims=0,posts=0;
  const send=createLimitTestnetSubmit({accountId,enabled:()=>true,
    clock:()=>NaN,authorizationFor:async()=>{claims++;return authorized;},
    fetcher:async()=>{posts++;throw Error('NETWORK_MUST_NOT_RUN');}});
  await assert.rejects(send(wire,creds),/INVALID_CLOCK/);
  assert.equal(claims,0);assert.equal(posts,0);
});

test('invalid time AFTER durable claim never submits or retries',async()=>{
  let claims=0,posts=0,clockCalls=0;
  const send=createLimitTestnetSubmit({accountId,enabled:()=>true,
    clock:()=>++clockCalls===1?1800000000000:NaN,
    authorizationFor:async()=>{claims++;return authorized;},
    fetcher:async()=>{posts++;throw Error('NETWORK_MUST_NOT_RUN');}});
  await assert.rejects(send(wire,creds),/SUBMISSION_UNCERTAIN/);
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(claims,1);assert.equal(posts,0);assert.equal(clockCalls,2);
});

test('denied durable authorization never calls the signing clock twice or HTTP',async()=>{
  let clocks=0,posts=0;
  const send=createLimitTestnetSubmit({accountId,enabled:()=>true,
    clock:()=>{clocks++;return 1800000000000;},
    authorizationFor:async()=>({status:'CLAIMED_HELD',executionAllowed:false}),
    fetcher:async()=>{posts++;throw Error('NETWORK_MUST_NOT_RUN');}});
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(clocks,1);assert.equal(posts,0);
});
