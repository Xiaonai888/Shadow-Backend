import test from 'node:test';import assert from 'node:assert/strict';
import {orderIntent} from './orderIntent.mjs';
import {createOrderSafety} from './orderSafety.mjs';
import {createOrderReservationStore} from './orderReservationStore.mjs';
const accountId='12345678-1234-1234-1234-123456789abc';
const input={accountId,decisionId:'decision-1',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('stable order identity across retries',()=>{assert.equal(orderIntent(input).id,orderIntent({...input,quantity:'0.002'}).id);assert.equal(orderIntent(input).id.length,36);});
test('invalid quantity and side',()=>{for(const patch of [{quantity:'0'},{quantity:'1e2'},{side:'OTHER'}])assert.throws(()=>orderIntent({...input,...patch}));});
test('disabled by default',async()=>assert.equal((await createOrderSafety({}).reserve(input)).status,'DISABLED'));
test('wrong account never reserves',async()=>{const s=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>({id:'other'})},store:{reserve:()=>assert.fail()}});assert.equal((await s.reserve(input)).status,'ACCOUNT_CHANGED');});
test('duplicate reservation blocked, execution always disabled',async()=>{
 let used=false;const s=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>({id:accountId})},store:{reserve:async()=>{if(used)return false;used=true;return true;}}});
 assert.equal((await s.reserve(input)).status,'RESERVED');
 assert.deepEqual(await s.reserve(input),{status:'BLOCKED',orderId:orderIntent(input).id,executionAllowed:false});
});
test('store error fails closed',async()=>{const s=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>({id:accountId})},store:{reserve:async()=>{throw Error('secret');}}});assert.deepEqual(await s.reserve(input),{status:'UNAVAILABLE',executionAllowed:false});});
test('RPC adapter restricts resolution state',async()=>{const store=createOrderReservationStore({schema:()=>({rpc:async(name,args)=>({data:name==='binance_bot_reserve_order'&&args.p_account===accountId})})});assert.equal(await store.reserve(orderIntent(input)),true);await assert.rejects(store.resolve('x','OTHER'));});
test('active account changed after persisted reservation is uncertain, never RESERVED',async()=>{
 let n=0;const s=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>({id:++n<=1?accountId:'other'})},store:{reserve:async()=>true}});
 assert.deepEqual(await s.reserve(input),{status:'RESERVATION_UNCERTAIN',orderId:orderIntent(input).id,executionAllowed:false});
 assert.equal(await s.recheck(input),false);
});
test('disabled during durable store write remains held as uncertain',async()=>{
 let enabled=true;const s=createOrderSafety({enabled:()=>enabled,activeAccount:{current:async()=>({id:accountId})},store:{reserve:async()=>{enabled=false;return true;}}});
 assert.equal((await s.reserve(input)).status,'RESERVATION_UNCERTAIN');
 assert.equal(await s.recheck(input),false);
});
test('active-account reader errors and truthy nonboolean flags fail closed',async()=>{
 const x=createOrderSafety({enabled:()=>1,activeAccount:{current:async()=>({id:accountId})},store:{reserve:async()=>assert.fail()}});
 assert.equal(await x.recheck(input),false);assert.equal((await x.reserve(input)).status,'DISABLED');
 const y=createOrderSafety({enabled:()=>true,activeAccount:{current:async()=>{throw Error('offline');}},store:{reserve:async()=>assert.fail()}});
 assert.equal(await y.recheck(input),false);assert.equal((await y.reserve(input)).status,'ACCOUNT_CHANGED');
});
