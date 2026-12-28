import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitDispatchRuntime} from './demoLimitDispatchRuntime.mjs';

const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
const draft=Object.freeze({accountId,id,status:'DRAFT_ONLY',executionAllowed:false,
  symbol:'BTCUSDT',side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'0.01',
  price:'50000',reservedQuote:'500',stopPrice:'49000',targetPrice:'51000'});
const row=Object.freeze({id,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',
  order_type:'LIMIT',quantity:'0.010',limit_price:'50000.0',reserved_quote:'500',
  protection_id:id,protection_account_id:accountId,protection_symbol:'BTCUSDT',
  entry_price:'50000',stop_price:'49000',target_price:'51000'});
const pending=Object.freeze({id,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',quantity:'0.010'});
function fixture(changes={}) {
 const calls=[];
 const flags={enabled:true,risk:true,account:accountId,grant:true,mark:true,pending:[pending],
   readback:row,draft,credential:true, ...changes};
 const client={schema(name){assert.equal(name,'public');return {rpc:async(name,args)=>{
   calls.push('authorize');assert.equal(name,'binance_bot_authorize_demo_limit_dispatch');
   assert.equal(args.p_id,id);assert.equal(args.p_account,accountId);
   return {data:flags.grant};
 }}}};
 const runtime=createDemoLimitDispatchRuntime({client,accountId,
  enabled:()=>flags.enabled,clock:()=>1800000000000,
  draftFor:async()=>{calls.push('draft');return flags.draft;},
  readback:async()=>{calls.push('readback');return flags.readback;},
  activeAccount:{current:async()=>{calls.push('active');return {id:flags.account};}},
  riskChecks:{beforeSubmission:async()=>{calls.push('risk');return flags.risk;}},
  credentialsFor:async()=>{calls.push('credentials');return flags.credential?{apiKey:'test',secret:'test'}:null;},
  recoveryStore:{pending:async()=>{calls.push('pending');return flags.pending;},
    markUnknown:async()=>{calls.push('unknown');return flags.mark;}},
  fetcher:async(url,opts)=>{calls.push('post');assert.equal(url,'https://testnet.binance.vision/api/v3/order');
   assert.equal(new URLSearchParams(opts.body).get('newClientOrderId'),id);
   return {ok:true,json:async()=>({symbol:'BTCUSDT',clientOrderId:id,orderId:123})};}
 });
 return {runtime,calls,flags};
}
test('default disabled has no database, account, risk or exchange I/O',async()=>{
 const f=fixture({enabled:false});assert.equal((await f.runtime.run(id)).status,'DISABLED');assert.deepEqual(f.calls,[]);
});
test('exact reserved claim and protection -> one durable authorization -> POST -> UNKNOWN',async()=>{
 const f=fixture();const result=await f.runtime.run(id);
 assert.deepEqual(result,{status:'ACKNOWLEDGED',executionAllowed:false,orderId:id});
 assert.equal(f.calls.filter(x=>x==='pending').length,2);
 assert.equal(f.calls.filter(x=>x==='draft').length,1);
 assert.equal(f.calls.filter(x=>x==='authorize').length,1);
 assert.equal(f.calls.filter(x=>x==='post').length,1);
 assert.equal(f.calls.filter(x=>x==='unknown').length,1);
 assert.ok(f.calls.indexOf('pending')<f.calls.indexOf('credentials'));
 assert.ok(f.calls.indexOf('authorize')<f.calls.indexOf('post'));
 assert.ok(f.calls.indexOf('post')<f.calls.indexOf('unknown'));
 assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(x=>x==='post').length,1);
});
test('global pending mismatch, UNKNOWN and empty queue prevent credential or submit',async()=>{
 for(const rows of [[],[{...pending,state:'UNKNOWN'}],
  [{...pending,account_id:'cccccccc-cccc-cccc-cccc-cccccccccccc'}],[pending,pending]]){
  const f=fixture({pending:rows});assert.equal((await f.runtime.run(id)).status,'RECOVERY_REQUIRED');
  assert.equal(f.calls.includes('credentials'),false);assert.equal(f.calls.includes('authorize'),false);
  assert.equal(f.calls.includes('post'),false);assert.equal(f.calls.includes('unknown'),false);
 }
});
test('risk veto before credentials does not write, submit, or mark UNKNOWN',async()=>{
 const f=fixture({risk:false});assert.equal((await f.runtime.run(id)).status,'RISK_BLOCKED');
 assert.equal(f.calls.includes('credentials'),false);assert.equal(f.calls.includes('authorize'),false);
 assert.equal(f.calls.includes('unknown'),false);
});
test('revoking risk during readback stops one-shot claim and HTTP, holds UNKNOWN',async()=>{
 const f=fixture();const base=f.flags;
 // Using an actual server-side readback boundary as the revocation hinge.
 const wrapped=createDemoLimitDispatchRuntime({
  client:{schema:()=>({rpc:async()=>{f.calls.push('authorize');return {data:true};}})},
  accountId,enabled:()=>base.enabled,clock:()=>1800000000000,
  draftFor:async()=>draft,
  readback:async()=>{base.risk=false;return row;},
  activeAccount:{current:async()=>({id:accountId})},
  riskChecks:{beforeSubmission:async()=>base.risk},
  credentialsFor:async()=>({apiKey:'test',secret:'test'}),
  recoveryStore:{pending:async()=>[pending],markUnknown:async()=>{f.calls.push('unknown');return true;}},
  fetcher:async()=>{f.calls.push('post');throw Error('MUST_NOT_POST');},
 });
 assert.equal((await wrapped.run(id)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.includes('authorize'),false);assert.equal(f.calls.includes('post'),false);
 assert.equal(f.calls.filter(x=>x==='unknown').length,1);
});
test('authorization denial is still held for recovery; never POST or retry',async()=>{
 const f=fixture({grant:false});assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(x=>x==='authorize').length,1);
 assert.equal(f.calls.includes('post'),false);assert.equal(f.calls.filter(x=>x==='unknown').length,1);
 assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
});
test('markUnknown failure cannot return an ACK, and cannot POST again',async()=>{
 const f=fixture({mark:false});assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(x=>x==='post').length,1);
 assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
});
test('account switch before credential use prevents submission',async()=>{
 const f=fixture({account:'cccccccc-cccc-cccc-cccc-cccccccccccc'});
 assert.equal((await f.runtime.run(id)).status,'RISK_BLOCKED');
 assert.equal(f.calls.includes('authorize'),false);assert.equal(f.calls.includes('post'),false);
});
test('bad protection readback prohibits SQL authorization and HTTP',async()=>{
 const f=fixture({readback:{...row,stop_price:'48000'}});
 assert.equal((await f.runtime.run(id)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.includes('authorize'),false);assert.equal(f.calls.includes('post'),false);
 assert.equal(f.calls.filter(x=>x==='unknown').length,1);
});
test('concurrent runs never attempt two dispatches',async()=>{
 let release;const barrier=new Promise(r=>{release=r;});
 const f=fixture();const orig=f.flags;
 const runtime=createDemoLimitDispatchRuntime({
  client:{schema:()=>({rpc:async()=>({data:true})})},accountId,
  draftFor:async()=>{await barrier;return draft;},readback:async()=>row,
  activeAccount:{current:async()=>({id:accountId})},
  riskChecks:{beforeSubmission:async()=>true},credentialsFor:async()=>({apiKey:'test',secret:'test'}),
  enabled:()=>true,clock:()=>1800000000000,
  recoveryStore:{pending:async()=>[pending],markUnknown:async()=>true},
  fetcher:async()=>({ok:true,json:async()=>({symbol:'BTCUSDT',clientOrderId:id,orderId:1})})
 });
 const first=runtime.run(id);assert.equal((await runtime.run(id)).status,'BUSY');
 release();assert.equal((await first).status,'ACKNOWLEDGED');
});
test('invalid dependency or order ID fails closed',async()=>{
 assert.throws(()=>createDemoLimitDispatchRuntime(),/INVALID_RUNTIME/);
 const f=fixture();assert.equal((await f.runtime.run('bad')).status,'INVALID_SCOPE');
 assert.deepEqual(f.calls,[]);
});

// Stage 202: no second trusted draft fetch after initial scope binding.
test('one trusted draft snapshot is used across authorization and HTTP',async()=>{
 const f=fixture();
 let changed=false;
 const original=f.flags.draft;
 const actual=createDemoLimitDispatchRuntime({
  client:{schema:()=>({rpc:async(name,args)=>{
   assert.equal(name,'binance_bot_authorize_demo_limit_dispatch');
   assert.equal(args.p_price,original.price);
   return {data:true};
  }})}, accountId,enabled:()=>true,clock:()=>1800000000000,
  draftFor:async()=>{f.calls.push('draft');if(changed)throw Error('SECOND_DRAFT_FETCH');changed=true;return original;},
  readback:async()=>row,
  activeAccount:{current:async()=>({id:accountId})},
  riskChecks:{beforeSubmission:async()=>true},
  credentialsFor:async()=>({apiKey:'test',secret:'test'}),
  recoveryStore:{pending:async()=>[pending],markUnknown:async()=>true},
  fetcher:async(_url,opts)=>{
   assert.equal(new URLSearchParams(opts.body).get('price'),original.price);
   return {ok:true,json:async()=>({symbol:'BTCUSDT',clientOrderId:id,orderId:1})};
  }
 });
 assert.equal((await actual.run(id)).status,'ACKNOWLEDGED');
 assert.equal(f.calls.filter(x=>x==='draft').length,1);
});
test('pending state changing during readback blocks SQL authorization and POST',async()=>{
 let changed=false,claims=0,posts=0,reads=0,unknowns=0;
 const actual=createDemoLimitDispatchRuntime({
  client:{schema:()=>({rpc:async()=>{claims++;return {data:true};}})},
  accountId,enabled:()=>true,clock:()=>1800000000000,
  draftFor:async()=>draft,
  readback:async()=>{changed=true;return row;},
  activeAccount:{current:async()=>({id:accountId})},
  riskChecks:{beforeSubmission:async()=>true},
  credentialsFor:async()=>({apiKey:'test',secret:'test'}),
  recoveryStore:{pending:async()=>{reads++;return [{...pending,state:changed?'UNKNOWN':'RESERVED'}];},
   markUnknown:async()=>{unknowns++;return true;}},
  fetcher:async()=>{posts++;throw Error('SHOULD_NOT_POST');}
 });
 const outcome=await actual.run(id);
 assert.equal(outcome.status,'RECONCILIATION_REQUIRED');
 assert.equal(reads,2);assert.equal(claims,0);assert.equal(posts,0);
 assert.equal(unknowns,1);
 assert.equal((await actual.run(id)).status,'RECONCILIATION_REQUIRED');
});
