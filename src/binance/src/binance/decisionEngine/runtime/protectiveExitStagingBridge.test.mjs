import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitStagingBridge} from './protectiveExitStagingBridge.mjs';
import {fixture} from './protectiveFixtures.mjs';
import {orderIntent} from '../../orderIntent.mjs';

const entryReservationId='shd_'+'a'.repeat(32);
const exitReservationId=orderIntent({accountId:'12345678-1234-1234-1234-123456789abc',
  decisionId:'exit-stage-1',symbol:'BTCUSDT',side:'SELL',quantity:'1'}).id;
const input={accountId:'12345678-1234-1234-1234-123456789abc',entryReservationId,symbol:'BTCUSDT',decisionId:'exit-stage-1'};
function setup({onLoad,onReserve,rows,enabled=()=>true,isolatedStaging=()=>true}={}) {
 let loads=0,reserves=0,reads=0;const base=fixture();base.quote.bid='94';base.quote.ask='95';
 base.controls.entriesPaused=false;
 const client={schema(name){assert.equal(name,'public');return {from(table){assert.equal(table,'binance_bot_order_reservations');return {
 select(){return this},eq(){return this},async limit(n){assert.equal(n,2);reads++;return {data:rows??[{id:exitReservationId,account_id:input.accountId,symbol:input.symbol,side:'SELL',quantity:'1',state:'RESERVED'}],error:null}}
 };}}}};
 const reservation={reserve:async args=>{reserves++;if(onReserve)return onReserve(args);return {status:'EXIT_RESERVED_NOT_SUBMITTED',executionAllowed:false,reservationId:exitReservationId}}};
 const bridge=createProtectiveExitStagingBridge({client,enabled,isolatedStaging,
 clock:()=>base.nowMs,load:async scope=>{loads++;assert.deepEqual(scope,input);return onLoad?onLoad(base):base;},reservation});
 return {bridge,get loads(){return loads},get reserves(){return reserves},get reads(){return reads}};
}
test('explicit staging STOP LOSS preview reserves once and checks SQL once',async()=>{
 const x=setup(),r=await x.bridge.run(input);
 assert.equal(r.status,'EXIT_RESERVED_VERIFIED_HELD');
 assert.equal(x.loads,1);assert.equal(x.reserves,1);assert.equal(x.reads,1);
 for(const k of ['executionAllowed','submitAllowed','retryAllowed','releaseAllowed'])assert.equal(r[k],false);
 assert.equal((await x.bridge.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(x.reserves,1);
});
test('TAKE PROFIT retains the existing preview to reservation mapping',async()=>{
 const x=setup({onLoad:base=>({...base,quote:{...base.quote,bid:'116',ask:'117'}}),
  onReserve:args=>{assert.equal(args.trigger,'TAKE_PROFIT');assert.equal(args.preview.status,'TAKE_PROFIT_PREVIEW');return {status:'EXIT_RESERVED_NOT_SUBMITTED',executionAllowed:false,reservationId:exitReservationId}}});
 assert.equal((await x.bridge.run(input)).status,'EXIT_RESERVED_VERIFIED_HELD');
});
test('disabled or non-isolated staging never touches evidence or SQL',async()=>{
 for(const flags of [{enabled:()=>false},{isolatedStaging:()=>false}]){
  const x=setup(flags);assert.equal((await x.bridge.run(input)).status,'DISABLED');
  assert.equal(x.loads,0);assert.equal(x.reserves,0);assert.equal(x.reads,0);
 }
});
test('HOLD, stale quote, mismatched account and stop refuse reservation',async()=>{
 for(const change of [base=>({...base,quote:{...base.quote,bid:'100',ask:'101'}}),
  base=>({...base,quote:{...base.quote,eventMs:base.nowMs-15000}}),
  base=>({...base,record:{...base.record,accountId:'bad'}}),
  base=>({...base,controls:{...base.controls,manualStop:true}})]){
  const x=setup({onLoad:change});assert.notEqual((await x.bridge.run(input)).status,'EXIT_RESERVED_VERIFIED_HELD');
  assert.equal(x.reserves,0);assert.equal(x.reads,0);
 }
});
test('uncertain reservation or failed readback locks further staging attempts',async()=>{
 for(const options of [{onReserve:async()=>{throw Error('private exchange key')}},
  {onReserve:async()=>({status:'EXIT_RESERVATION_UNAVAILABLE',executionAllowed:false})},
  {rows:[{id:exitReservationId,account_id:input.accountId,symbol:input.symbol,side:'SELL',quantity:'0.1',state:'RESERVED'}]}]){
  const x=setup(options),r=await x.bridge.run(input);
  assert.equal(r.status,'RECONCILIATION_REQUIRED');assert.equal(r.executionAllowed,false);
  assert.doesNotMatch(JSON.stringify(r),/private exchange key/);
  assert.equal((await x.bridge.run(input)).status,'RECONCILIATION_REQUIRED');assert.equal(x.reserves,1);
 }
});
test('concurrent staging requests never produce a second reservation',async()=>{
 let release,started;const ready=new Promise(r=>started=r);const pending=new Promise(r=>release=r);
 const x=setup({onReserve:async()=>{started();await pending;return {status:'EXIT_RESERVED_NOT_SUBMITTED',executionAllowed:false,reservationId:exitReservationId}}});
 const first=x.bridge.run(input);await ready;
 assert.equal((await x.bridge.run(input)).status,'BUSY');release();
 assert.equal((await first).status,'EXIT_RESERVED_VERIFIED_HELD');assert.equal(x.reserves,1);
});
