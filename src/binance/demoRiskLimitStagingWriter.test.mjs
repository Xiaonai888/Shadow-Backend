import test from 'node:test';
import assert from 'node:assert/strict';
import {createLimitStagingWriter} from './demoRiskLimitStagingWriter.mjs';

const d={status:'DRAFT_ONLY',executionAllowed:false,type:'LIMIT',side:'BUY',
 timeInForce:'GTC',accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
 id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',quantity:'2',price:'10',
 reservedQuote:'21',stopPrice:'9',targetPrice:'12'};
const held={status:'RECONCILIATION_REQUIRED',executionAllowed:false};

test('disabled default does not call database',async()=>
 assert.equal((await createLimitStagingWriter({})(d)).status,'DISABLED'));

for(const [data,error,status] of [[true,null,'WRITE_REPORTED'],
 [false,null,'DENIED'],[true,{},'RECONCILIATION_REQUIRED']])test(status,async()=>{
 let writes=0;
 const f=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async(n,a)=>{
   writes++;
   assert.equal(n,'binance_bot_reserve_demo_limit_staging');
   assert.equal(a.p_reserved,'21');
   return {data,error};
  }})}});
 assert.deepEqual(await f(d),{status,executionAllowed:false});
 assert.deepEqual(await f(d),held);
 assert.equal(writes,1);
});

test('underfunded and malformed drafts cannot write',async()=>{
 let writes=0;
 const f=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async()=>{writes++;return {data:true};}})}});
 assert.equal((await f({...d,reservedQuote:'19'})).status,'INVALID_DRAFT');
 assert.equal((await f({...d,id:'bad'})).status,'RECONCILIATION_REQUIRED');
 assert.equal(writes,0);
});

test('timeout after a committed write cannot cause a second RPC',async()=>{
 let writes=0;
 const f=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async()=>{writes++;throw Error('network timeout');}})}});
 assert.deepEqual(await f(d),held);
 assert.deepEqual(await f(d),held);
 assert.equal(writes,1);
});

test('concurrent requests for one order perform one RPC',async()=>{
 let writes=0,release;
 const pause=new Promise(resolve=>{release=resolve;});
 const f=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async()=>{writes++;await pause;return {data:true};}})}});
 const first=f(d);
 assert.deepEqual(await f(d),held);
 release();
 assert.equal((await first).status,'WRITE_REPORTED');
 assert.equal(writes,1);
});

test('disabling during the RPC cannot report a successful reservation',async()=>{
 let enabled=true;
 const f=createLimitStagingWriter({isolatedStaging:()=>enabled,
  client:{schema:()=>({rpc:async()=>{enabled=false;return {data:true};}})}});
 assert.deepEqual(await f(d),held);
});
