import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoAtomicStore} from './demoAtomicStore.mjs';
import {createDemoControlStore} from './demoControlStore.mjs';
const accountId='12345678-1234-1234-1234-123456789abc';
const input={accountId,decisionId:'d1',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
const plan={ok:true,symbol:'BTCUSDT',quantity:'0.001',entryPrice:'100',stopPrice:'95',takeProfitPrice:'115',researchOnly:true,executionAllowed:false};
const protectedInput={...input,protection:{kind:'ENTRY_DRAFT',plan}};
const mock=rpc=>({schema(s){assert.equal(s,'public');return {rpc}}});
test('protected BUY uses only protected RPC',async()=>{
 const calls=[];
 const store=createDemoAtomicStore(mock(async(n,a)=>{calls.push([n,a]);return {data:true}}));
 assert.equal(await store.reserve(protectedInput),true);
 assert.equal(calls.length,1);
 const [name,args]=calls[0];
 assert.equal(name,'binance_bot_reserve_demo_risk_protected');
 assert.match(args.p_id,/^shd_[0-9a-f]{32}$/);
 assert.deepEqual(args,{p_account:accountId,p_id:args.p_id,p_symbol:'BTCUSDT',p_quantity:'0.001',p_entry:'100',p_stop:'95',p_target:'115'});
});
test('reservation without valid protection never calls RPC',async()=>{
 let calls=0;const store=createDemoAtomicStore(mock(async()=>{calls++;return {data:true}}));
 for(const candidate of [input,{...input,side:'SELL'},{...input,protection:{kind:'ENTRY_DRAFT',plan:{...plan,quantity:'0.002'}}},{...input,protection:{kind:'ENTRY_DRAFT',plan:{...plan,executionAllowed:true}}}]) assert.equal(await store.reserve(candidate),false);
 assert.equal(calls,0);
});
test('protected reservation fails closed on false and errors without retry',async()=>{
 for(const reply of [async()=>({data:false}),async()=>({error:{message:'DB_DOWN'}}),async()=>{throw Error('DB_DOWN')}]){
  let calls=0;const store=createDemoAtomicStore(mock(async()=>{calls++;return reply()}));
  assert.equal(await store.reserve(protectedInput),false);assert.equal(calls,1);
 }
});
test('control rejects invalid input before RPC',async()=>{await assert.rejects(createDemoControlStore(mock(()=>{throw Error('unexpected')})).set({accountId,enabled:true,maxDailyLoss:'0'}),/INVALID_CONTROL/)});
test('stop uses control RPC',async()=>{assert.equal(await createDemoControlStore(mock(async(n,a)=>{assert.equal(n,'binance_bot_set_demo_control');assert.equal(a.p_enabled,false);return {data:true}})).set({accountId,enabled:false,maxDailyLoss:'10'}),true)});
