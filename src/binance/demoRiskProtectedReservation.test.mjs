import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskProtectedReservation} from './demoRiskProtectedReservation.mjs';

const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
const plan={entryPrice:'50000',stopPrice:'49000',targetPrice:'51000'};
const client=fn=>({schema:()=>({rpc:fn})});

test('disabled by default never calls SQL',async()=>{
 const reserve=createDemoRiskProtectedReservation({client:client(()=>assert.fail('RPC called'))});
 assert.equal(await reserve(intent,plan),false);
});
test('atomic protected RPC uses exact account and economic terms',async()=>{
 let calls=0;
 const reserve=createDemoRiskProtectedReservation({enabled:()=>true,client:client(async(name,args)=>{
  calls++;
  assert.equal(name,'binance_bot_reserve_demo_risk_protected');
  assert.deepEqual(args,{p_account:intent.accountId,p_id:intent.id,p_symbol:intent.symbol,
   p_quantity:intent.quantity,p_entry:plan.entryPrice,p_stop:plan.stopPrice,p_target:plan.targetPrice});
  return {data:true};
 })});
 assert.equal(await reserve(intent,plan),true);
 assert.equal(await reserve(intent,plan),false);
 assert.equal(calls,1);
});
test('SQL denial never retries same reservation',async()=>{
 let count=0;
 const reserve=createDemoRiskProtectedReservation({enabled:()=>true,client:client(async()=>{count++;return {data:false};})});
 assert.equal(await reserve(intent,plan),false);
 assert.equal(await reserve(intent,plan),false);
 assert.equal(count,1);
});
test('timeout or lost reply never retries',async()=>{
 let count=0;
 const reserve=createDemoRiskProtectedReservation({enabled:()=>true,client:client(async()=>{count++;throw Error('lost');})});
 assert.equal(await reserve(intent,plan),false);
 assert.equal(await reserve(intent,plan),false);
 assert.equal(count,1);
});
test('concurrent calls never dispatch second RPC',async()=>{
 let release,calls=0;
 const barrier=new Promise(resolve=>release=resolve);
 const reserve=createDemoRiskProtectedReservation({enabled:()=>true,client:client(async()=>{calls++;await barrier;return {data:true};})});
 const first=reserve(intent,plan);
 assert.equal(await reserve(intent,plan),false);
 release();
 assert.equal(await first,true);
 assert.equal(calls,1);
});
test('disabled after RPC prevents success status',async()=>{
 let on=true;
 const reserve=createDemoRiskProtectedReservation({enabled:()=>on,client:client(async()=>{on=false;return {data:true};})});
 assert.equal(await reserve(intent,plan),false);
});
test('invalid side and protection geometry never write',async()=>{
 const reserve=createDemoRiskProtectedReservation({enabled:()=>true,client:client(()=>assert.fail('invalid RPC'))});
 assert.equal(await reserve({...intent,side:'SELL'},plan),false);
 assert.equal(await reserve(intent,{...plan,stopPrice:'50000'}),false);
 assert.equal(await reserve(intent,{...plan,targetPrice:'49999'}),false);
 assert.equal(await reserve(intent,{...plan,entryPrice:'0'}),false);
 assert.equal(await reserve({...intent,quantity:'1e-3'},plan),false);
});
