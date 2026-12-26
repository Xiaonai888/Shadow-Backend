import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoDispatchClaim as make} from './demoDispatchClaim.mjs';
import {createLimitSubmissionPreview as preview} from './demoLimitSubmissionPreview.mjs';
import {createLimitTestnetSubmit as submit} from './demoLimitTestnetSubmit.mjs';

const draft = {accountId:'12345678-1234-1234-1234-123456789ABC',id:'shd_'+'a'.repeat(32)};
const wire = {symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.01',price:'100',newClientOrderId:draft.id};
const credentials = {apiKey:'fake-key',secret:'fake-secret'};

// Dispatch RPC: deny by default, scope strictly, and do not retry ambiguity.
test('claim disabled by default and never calls database',async()=>{
  assert.equal(await make({client:{rpc:()=>assert.fail('RPC reached')}})(draft),'DISABLED');
});
test('claim rejects invalid account and order id',async()=>{
  const claim=make({enabled:()=>true,client:{rpc:()=>assert.fail('RPC reached')}});
  assert.equal(await claim({...draft,accountId:'not-uuid'}),'INVALID_SCOPE');
  assert.equal(await claim({...draft,id:'bad'}),'INVALID_SCOPE');
});
test('claim makes precisely scoped atomic RPC and remains held',async()=>{
  let count=0;
  const claim=make({enabled:()=>true,client:{rpc:async(name,args)=>{
    count++;
    assert.equal(name,'binance_bot_claim_demo_dispatch');
    assert.deepEqual(args,{p_account:draft.accountId.toLowerCase(),p_id:draft.id});
    return {data:true,error:null};
  }}});
  assert.equal(await claim(draft),'CLAIMED_HELD');
  assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
  assert.equal(count,1);
});
test('claim treats failed response and exceptions as uncertain, never retries',async()=>{
  for(const answer of [{data:false},{data:null},{data:'true'},{data:true,error:{message:'failed'}}]){
    let called=0;
    const claim=make({enabled:()=>true,client:{rpc:async()=>{called++;return answer;}}});
    assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
    assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
    assert.equal(called,1);
  }
  let called=0;
  const claim=make({enabled:()=>true,client:{rpc:async()=>{called++;throw Error('network');}}});
  assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
  assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
  assert.equal(called,1);
});
test('claim checks feature switch after RPC before holding',async()=>{
  let on=true;
  const claim=make({enabled:()=>on,client:{rpc:async()=>{on=false;return {data:true};}}});
  assert.equal(await claim(draft),'RECONCILIATION_REQUIRED');
});
test('simultaneous claim calls invoke RPC only once',async()=>{
  let calls=0, done;
  const barrier=new Promise(resolve=>{done=resolve;});
  const claim=make({enabled:()=>true,client:{rpc:async()=>{calls++;await barrier;return {data:true};}}});
  const first=claim(draft);
  const second=claim(draft);
  done();
  assert.deepEqual(await Promise.all([first,second]),['CLAIMED_HELD','RECONCILIATION_REQUIRED']);
  assert.equal(calls,1);
});

// The preview is observational. A positive review must not become a submit permit.
test('preview is disabled and never reads by default',async()=>{
  const r=await preview({boundary:{inspect:()=>assert.fail()},read:()=>assert.fail()})({});
  assert.equal(r.status,'DISABLED');
  assert.equal(r.executionAllowed,false);
});
test('preview verifies read-only boundary, remains held',async()=>{
  const r=await preview({enabled:()=>true,read:async()=>({}),boundary:{inspect:()=>({status:'LIMIT_PAYLOAD_VERIFIED_HELD',executionAllowed:false})}})({});
  assert.equal(r.status,'READY_FOR_MANUAL_REVIEW');
  for(const k of ['executionAllowed','retryAllowed','releaseAllowed'])assert.equal(r[k],false);
});
test('preview rejects unauthorized or async boundary response',async()=>{
  for(const inspect of [()=>({status:'LIMIT_PAYLOAD_VERIFIED_HELD',executionAllowed:true}),
    async()=>({status:'LIMIT_PAYLOAD_VERIFIED_HELD',executionAllowed:false})]){
    const r=await preview({enabled:()=>true,read:async()=>({}),boundary:{inspect}})({});
    assert.equal(r.status,'RECONCILIATION_REQUIRED');
  }
});
test('preview disables after database read',async()=>{
  let on=true;
  const r=await preview({enabled:()=>on,read:async()=>{on=false;return {};},boundary:{inspect:()=>assert.fail()}})({});
  assert.equal(r.status,'DISABLED');
});

// Testnet submit primitive: not mounted, no auto execution or retries.
test('submit disabled by default and performs no HTTP',async()=>{
  await assert.rejects(submit({fetcher:()=>assert.fail('HTTP reached')})(wire,credentials),/DISABLED/);
});
test('submit accepts one exact testnet ACK',async()=>{
  let calls=0;
  const run=submit({enabled:()=>true,clock:()=>1700000000000,fetcher:async(url,opts)=>{
    calls++;
    assert.equal(url,'https://testnet.binance.vision/api/v3/order');
    assert.equal(opts.method,'POST');
    assert.equal(new URLSearchParams(opts.body).get('newClientOrderId'),wire.newClientOrderId);
    assert.ok(new URLSearchParams(opts.body).get('signature'));
    return {ok:true,json:async()=>({symbol:wire.symbol,clientOrderId:wire.newClientOrderId,orderId:123})};
  }});
  assert.deepEqual(await run(wire,credentials),{status:'ACKNOWLEDGED',exchangeOrderId:123});
  await assert.rejects(run(wire,credentials),/RECONCILIATION_REQUIRED/);
  assert.equal(calls,1);
});
test('submit blocks market, non-GTC, invalid decimal and mismatched ids',async()=>{
  for(const change of [{type:'MARKET'},{timeInForce:'IOC'},{quantity:'0'},{price:'1e3'},{newClientOrderId:'wrong'}]){
    await assert.rejects(submit({enabled:()=>true,fetcher:()=>assert.fail()})({...wire,...change},credentials),/INVALID_PAYLOAD|INVALID_DECIMAL/);
  }
});
test('submit timeout or bad ACK is uncertain with no retry',async()=>{
  for(const fetcher of [async()=>{throw Error('timeout');},async()=>({ok:true,json:async()=>({orderId:10})})]){
    let calls=0;
    const run=submit({enabled:()=>true,fetcher:async(...args)=>{calls++;return fetcher(...args);}});
    await assert.rejects(run(wire,credentials),/SUBMISSION_UNCERTAIN/);
    await assert.rejects(run(wire,credentials),/RECONCILIATION_REQUIRED/);
    assert.equal(calls,1);
  }
});
test('submit stops if switch drops before HTTP',async()=>{
  let n=0;
  const run=submit({enabled:()=>++n===1,fetcher:()=>assert.fail('HTTP reached')});
  await assert.rejects(run(wire,credentials),/DISABLED/);
});
