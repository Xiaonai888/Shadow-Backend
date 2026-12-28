import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitDispatchAuthorization} from './demoLimitDispatchAuthorization.mjs';
import {createLimitTestnetSubmit} from './demoLimitTestnetSubmit.mjs';
import {createLimitSubmissionPreview} from './demoLimitSubmissionPreview.mjs';

const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const orderId='shd_'+'b'.repeat(32);
const draft=Object.freeze({accountId,id:orderId,status:'DRAFT_ONLY',executionAllowed:false,
  symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.01',
  price:'50000',reservedQuote:'500',stopPrice:'49000',targetPrice:'51000'});
const wire=Object.freeze({symbol:draft.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',
  quantity:draft.quantity,price:draft.price,newClientOrderId:orderId});
const row=Object.freeze({id:orderId,account_id:accountId,symbol:'BTCUSDT',
  side:'BUY',state:'RESERVED',order_type:'LIMIT',quantity:'0.010',
  limit_price:'50000.00',reserved_quote:'500.000',protection_id:orderId,
  protection_account_id:accountId,protection_symbol:'BTCUSDT',entry_price:'50000',
  stop_price:'49000',target_price:'51000'});
const makeSubmit=opts=>createLimitTestnetSubmit({accountId,...opts});
const creds=Object.freeze({apiKey:'FAKE-KEY',secret:'FAKE-SECRET'});
function fixture(overrides={}){
  const calls=[];
  const config={enabled:()=>true,draftFor:async()=>draft,
    readback:async()=>row,...overrides};
  const client={schema(name){assert.equal(name,'public');return {rpc:async(name,args)=>{
    calls.push([name,args]);
    assert.equal(name,'binance_bot_authorize_demo_limit_dispatch');
    assert.deepEqual(args,{p_account:accountId,p_id:orderId,p_symbol:'BTCUSDT',
      p_quantity:'0.01',p_price:'50000',p_reserved:'500',p_stop:'49000',p_target:'51000'});
    return {data:true};
  }}}};
  return {calls,authorize:createDemoLimitDispatchAuthorization({client,accountId,...config})};
}
test('authorization off by default makes no reads or writes',async()=>{
  let calls=0;
  const f=fixture({enabled:undefined,draftFor:async()=>{calls++;return draft;}});
  assert.equal((await f.authorize(wire)).status,'DISABLED');
  assert.equal(calls,0);assert.equal(f.calls.length,0);
});
test('strict readback then exact atomic one-shot claim',async()=>{
  const f=fixture();const proof=await f.authorize(wire);
  assert.equal(proof.status,'DURABLE_DISPATCH_AUTHORIZED');
  assert.equal(proof.dispatchAuthorized,true);
  assert.equal(proof.executionAllowed,false);
  assert.equal(proof.orderId,orderId);
  assert.equal((await f.authorize(wire)).status,'RECONCILIATION_REQUIRED');
  assert.equal(f.calls.length,1);
});
test('wrong wire, account, or order never invokes claim RPC',async()=>{
  for(const patch of [
    {wire:{...wire,quantity:'0.02'}},
    {wire:{...wire,price:'50001'}},
    {wire:{...wire,newClientOrderId:'shd_'+'c'.repeat(32)}},
    {draftFor:async()=>({...draft,accountId:'cccccccc-cccc-cccc-cccc-cccccccccccc'})},
  ]){
    const f=fixture({...(patch.draftFor?{draftFor:patch.draftFor}:{})});
    const r=await f.authorize(patch.wire??wire);
    assert.notEqual(r.status,'DURABLE_DISPATCH_AUTHORIZED');
    assert.equal(f.calls.length,0);
  }
});
test('wrong protection and UNKNOWN claim are never authorized',async()=>{
  for(const changed of [{stop_price:'48000'},{state:'UNKNOWN'},{order_type:'MARKET'},
    {reserved_quote:'499'}, {account_id:'cccccccc-cccc-cccc-cccc-cccccccccccc'}]){
    const f=fixture({readback:async()=>({...row,...changed})});
    assert.equal((await f.authorize(wire)).status,'RESERVATION_MISMATCH');
    assert.equal(f.calls.length,0);
  }
});
test('SQL denial or ambiguous write never permits retry',async()=>{
  for(const output of [{data:false},{data:null},{error:{message:'timeout'}}]){
    let calls=0;
    const client={schema:()=>({rpc:async()=>{calls++;return output;}})};
    const run=createDemoLimitDispatchAuthorization({client,accountId,enabled:()=>true,
      draftFor:async()=>draft,readback:async()=>row});
    assert.equal((await run(wire)).status,'RECONCILIATION_REQUIRED');
    assert.equal((await run(wire)).status,'RECONCILIATION_REQUIRED');
    assert.equal(calls,1);
  }
});
test('concurrent attempts use only one atomic SQL claim',async()=>{
  let release,calls=0;
  const barrier=new Promise(r=>{release=r;});
  const client={schema:()=>({rpc:async()=>{calls++;await barrier;return {data:true};}})};
  const authorize=createDemoLimitDispatchAuthorization({client,accountId,enabled:()=>true,
    draftFor:async()=>draft,readback:async()=>row});
  const first=authorize(wire),second=authorize(wire);
  // A read-only preflight may overlap; only one call may enter the SQL writer.
  release();const results=await Promise.all([first,second]);
  assert.deepEqual(results.map(x=>x.status).sort(),
    ['DURABLE_DISPATCH_AUTHORIZED','RECONCILIATION_REQUIRED'].sort());
  assert.equal(calls,1);
});
test('LIMIT sender cannot perform HTTP without explicit durable authorization',async()=>{
  let http=0;
  const send=makeSubmit({enabled:()=>true,clock:()=>1800000000000,
    fetcher:async()=>{http++;throw Error('SHOULD_NOT_POST');}});
  await assert.rejects(send(wire,creds),/DISPATCH_AUTHORIZATION_REQUIRED/);
  assert.equal(http,0);
});
test('SQL 192 staging CLAIMED_HELD is never a submit permit',async()=>{
  let http=0;
  const send=makeSubmit({enabled:()=>true,clock:()=>1800000000000,
    authorizationFor:async()=>({status:'CLAIMED_HELD',executionAllowed:false}),
    fetcher:async()=>{http++;throw Error('SHOULD_NOT_POST');}});
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(http,0);
});
test('isolated fake DB authorization → exact TESTNET ACK; duplicate never resubmits',async()=>{
  const f=fixture();let http=0;
  const send=makeSubmit({enabled:()=>true,authorizationFor:f.authorize,
    clock:()=>1800000000000,fetcher:async(url,opts)=>{
      http++;
      assert.equal(url,'https://testnet.binance.vision/api/v3/order');
      assert.equal(new URLSearchParams(opts.body).get('newClientOrderId'),orderId);
      return {ok:true,json:async()=>({symbol:'BTCUSDT',clientOrderId:orderId,orderId:100})};
    }});
  assert.deepEqual(await send(wire,creds),{status:'ACKNOWLEDGED',exchangeOrderId:100});
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(http,1);assert.equal(f.calls.length,1);
});
test('disable during authorization prevents all exchange traffic',async()=>{
  let enabled=true,http=0;
  const send=makeSubmit({enabled:()=>enabled,
    clock:()=>1800000000000,
    authorizationFor:async()=>{enabled=false;return {
      status:'DURABLE_DISPATCH_AUTHORIZED',dispatchAuthorized:true,
      orderId,accountId,symbol:'BTCUSDT',quantity:'0.01',price:'50000',executionAllowed:false,
    };},fetcher:async()=>{http++;throw Error('SHOULD_NOT_POST');}});
  await assert.rejects(send(wire,creds),/DISABLED/);
  assert.equal(http,0);
});
test('cross-account authorization receipt never reaches HTTP',async()=>{
  let http=0;
  const send=makeSubmit({enabled:()=>true,clock:()=>1800000000000,
    authorizationFor:async()=>({
      status:'DURABLE_DISPATCH_AUTHORIZED',dispatchAuthorized:true,
      accountId:'cccccccc-cccc-cccc-cccc-cccccccccccc',orderId,
      symbol:'BTCUSDT',quantity:'0.01',price:'50000',executionAllowed:false,
    }),fetcher:async()=>{http++;throw Error('SHOULD_NOT_POST');}});
  await assert.rejects(send(wire,creds),/RECONCILIATION_REQUIRED/);
  assert.equal(http,0);
});
test('missing server account scope cannot be used for signing',async()=>{
  let http=0;
  const send=createLimitTestnetSubmit({enabled:()=>true,clock:()=>1800000000000,
    authorizationFor:async()=>assert.fail('AUTH_REACHED'),
    fetcher:async()=>{http++;throw Error('SHOULD_NOT_POST');}});
  await assert.rejects(send(wire,creds),/DISPATCH_ACCOUNT_REQUIRED/);
  assert.equal(http,0);
});

// Retained intent from the existing demoLimitTestnetSubmit.test.mjs suite.
test('fixed Testnet endpoint and exact LIMIT wire price',async()=>{
  const f=fixture();
  const send=makeSubmit({enabled:()=>true,authorizationFor:f.authorize,
    clock:()=>1800000000000,fetcher:async(url,opts)=>{
      assert.equal(url,'https://testnet.binance.vision/api/v3/order');
      assert.equal(new URLSearchParams(opts.body).get('price'),'50000');
      return {ok:true,json:async()=>({symbol:wire.symbol,
        clientOrderId:wire.newClientOrderId,orderId:1})};
    }});
  assert.equal((await send(wire,creds)).status,'ACKNOWLEDGED');
});
test('MARKET request blocked before database authorization',async()=>{
  let calls=0;
  const send=makeSubmit({enabled:()=>true,
    authorizationFor:async()=>{calls++;return null;},fetcher:()=>assert.fail('HTTP reached')});
  await assert.rejects(send({...wire,type:'MARKET'},creds),/INVALID_PAYLOAD/);
  assert.equal(calls,0);
});
test('malformed Testnet ACK remains uncertain',async()=>{
  const send=makeSubmit({enabled:()=>true,authorizationFor:async p=>({
    status:'DURABLE_DISPATCH_AUTHORIZED',dispatchAuthorized:true,
    accountId,orderId:p.newClientOrderId,symbol:p.symbol,quantity:p.quantity,
    price:p.price,executionAllowed:false,
  }),fetcher:async()=>({ok:true,json:async()=>({})})});
  await assert.rejects(send(wire,creds),/SUBMISSION_UNCERTAIN/);
});
test('manual preview never authorizes',async()=>{
  const r=await createLimitSubmissionPreview({enabled:()=>true,
    read:async()=>({}),boundary:{inspect:()=>({
      status:'LIMIT_PAYLOAD_VERIFIED_HELD',executionAllowed:false,
    })}})({});
  assert.equal(r.status,'READY_FOR_MANUAL_REVIEW');
  assert.equal(r.executionAllowed,false);
});
