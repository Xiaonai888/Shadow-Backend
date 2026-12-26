import test from 'node:test';
import assert from 'node:assert/strict';
import { createStagingTimeoutRecovery } from './demoStagingTimeoutRecovery.mjs';
import { STAGING_TIMEOUT_QUERY } from './demoStagingTimeoutQuery.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
const draft={accountId,id,status:'DRAFT_ONLY',executionAllowed:false,symbol:'BTCUSDT',
 side:'BUY',type:'LIMIT',timeInForce:'GTC',quantity:'1',price:'10',reservedQuote:'11',stopPrice:'9',targetPrice:'12'};
const row={account_id:accountId,id,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',order_type:'LIMIT',
 quantity:'1',limit_price:'10',reserved_quote:'11',protection_id:id,protection_account_id:accountId,
 protection_symbol:'BTCUSDT',entry_price:'10',stop_price:'9',target_price:'12'};
const create=(query,enabled=()=>true)=>createStagingTimeoutRecovery({accountId,query,enabled});
test('default disabled; wrong scope does not reach database',async()=>{
 const off=createStagingTimeoutRecovery({accountId,query:()=>assert.fail()});
 assert.equal((await off.inspect(draft)).status,'DISABLED');
 assert.equal((await create(()=>assert.fail()).inspect({...draft,accountId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'})).status,'INVALID_DRAFT');
});
test('actual query uses parameters, one join and exact numeric text, no mutation',async()=>{
 let calls=0;
 const r=create(async(sql,params)=>{
   calls++;assert.equal(sql,STAGING_TIMEOUT_QUERY);assert.deepEqual(params,[accountId,id]);
   assert.match(sql,/LEFT JOIN public\.binance_bot_protective_drafts/);
   assert.match(sql,/r\.account_id = \$1::uuid AND r\.id = \$2::text/);
   assert.match(sql,/d\.stop_price::text/);assert.match(sql,/LIMIT 2/);
   assert.doesNotMatch(sql,/\b(INSERT|UPDATE|DELETE|CALL|TRUNCATE)\b/i);
   return {rows:[row]};
 });
 assert.equal((await r.inspect(draft)).status,'RESERVATION_AND_PROTECTION_MATCHED');assert.equal(calls,1);
});
test('restart uses durable row and original ID, never generates a new attempt',async()=>{
 const seen=[];const query=async(s,p)=>{seen.push(p);return {rows:[{...row,state:'UNKNOWN'}]};};
 for(let i=0;i<2;i++){
  const r=await create(query).inspect(structuredClone(draft));
  assert.equal(r.status,'UNKNOWN_RECORD_HELD');assert.equal(r.retryAllowed,false);
 }
 assert.deepEqual(seen,[[accountId,id],[accountId,id]]);
});
test('timeout, malformed database response and duplicate rows fail closed',async()=>{
 for(const query of [async()=>{throw Error('private failure');},async()=>({}),async()=>({rows:[row,row]}),async()=>({rows:[null]})]){
  const r=await create(query).inspect(draft);assert.equal(r.status,'READBACK_UNAVAILABLE');
  assert.equal(r.retryAllowed,false);assert.equal(r.executionAllowed,false);
 }
});
test('missing row never claims no exchange order or permits retry',async()=>{
 const r=await create(async()=>({rows:[]})).inspect(draft);
 assert.equal(r.status,'ABSENT_NOT_PROVEN');assert.equal(r.retryAllowed,false);assert.equal(r.exchangeExecutionVerified,false);
});
test('busy and stop during database read return no matched result',async()=>{
 let enabled=true,resolve,calls=0;
 const r=create(()=>{calls++;return new Promise(r=>{resolve=r;});},()=>enabled);
 const first=r.inspect(draft);assert.equal((await r.inspect(draft)).status,'BUSY');
 enabled=false;resolve({rows:[row]});assert.equal((await first).status,'DISABLED');assert.equal(calls,1);
});
