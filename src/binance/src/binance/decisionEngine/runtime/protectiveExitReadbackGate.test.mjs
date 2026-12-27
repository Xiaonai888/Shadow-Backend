import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitReadbackGate} from './protectiveExitReadbackGate.mjs';

const accountId='12345678-1234-1234-1234-123456789abc';
const entryReservationId='shd_'+'a'.repeat(32);
const exitReservationId='shd_'+'b'.repeat(32);
const scope={accountId,entryReservationId,exitReservationId,symbol:'BTCUSDT',quantity:'1.000'};
function setup(data=[{id:exitReservationId,account_id:accountId,symbol:'BTCUSDT',side:'SELL',quantity:'1',state:'RESERVED'}],error=null){
 const calls=[];
 const client={schema(name){assert.equal(name,'public');return {from(table){assert.equal(table,'binance_bot_order_reservations');return {
  select(fields){calls.push(['select',fields]);return this},eq(k,v){calls.push(['eq',k,v]);return this},
  async limit(n){calls.push(['limit',n]);return {data,error}}
 };}}}};
 return {gate:createProtectiveExitReadbackGate(client),calls};
}
test('verified bounded SELL readback stays non-executable',async()=>{
 const x=setup();const r=await x.gate.inspect(scope);
 assert.equal(r.status,'EXIT_RESERVATION_READBACK_VERIFIED');
 for(const k of ['executionAllowed','submitAllowed','retryAllowed','releaseAllowed'])assert.equal(r[k],false);
 assert.ok(x.calls.some(v=>v[0]==='eq'&&v[1]==='account_id'&&v[2]===accountId));
 assert.deepEqual(x.calls.at(-1),['limit',2]);
});
test('wrong account, side, state, quantity or duplicated readback fails closed',async()=>{
 const good={id:exitReservationId,account_id:accountId,symbol:'BTCUSDT',side:'SELL',quantity:'1',state:'RESERVED'};
 for(const patch of [{account_id:'other'},{symbol:'ETHUSDT'},{side:'BUY'},{state:'RECONCILED'},{quantity:'0.9'},{id:'other'}]){
  const r=await setup([{...good,...patch}]).gate.inspect(scope);
  assert.equal(r.status,'READBACK_MISMATCH',JSON.stringify(patch));
 }
 assert.equal((await setup([good,good]).gate.inspect(scope)).status,'READBACK_NOT_UNIQUE');
 assert.equal((await setup([]).gate.inspect(scope)).status,'READBACK_NOT_UNIQUE');
});
test('bad scope never reads SQL, zero quantity and same entry ID rejected',async()=>{
 const x=setup();
 for(const patch of [{quantity:'0'},{quantity:0},{quantity:'1e4'},{accountId:'bad'},
  {exitReservationId:entryReservationId},{symbol:'BTCUSD'}]){
  assert.equal((await x.gate.inspect({...scope,...patch})).status,'INVALID_SCOPE');
 }
 assert.equal(x.calls.length,0);
});
test('database errors and non-array results are held',async()=>{
 for(const [rows,error] of [[null,null],[[],{message:'PRIVATE_KEY'}]]){
  const r=await setup(rows,error).gate.inspect(scope);
  assert.equal(r.status,'READBACK_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE_KEY/);
 }
});
