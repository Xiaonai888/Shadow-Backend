import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectionDurableReader} from './demoProtectionDurableReader.mjs';
import {createDemoProtectionMonitor} from './demoProtectionMonitor.mjs';

const now = 1760000000000;
const scope = {accountId:'11111111-1111-4111-8111-111111111111',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
const snapshot = patch => ({...scope,mode:'SPOT_DEMO',researchOnly:true,executionAllowed:false,
  status:'ARMED_SNAPSHOT',at:now,entryPrice:'100.000000000000000000',
  stopPrice:'98.000000000000000000',takeProfitPrice:'104.000000000000000000',
  quantity:'0.123456789012345678',lastTradeId:'12345678901234567890',
  lastExecutedAt:new Date(now-1000).toISOString(),...patch});
const makeReader = (patch={}, failure=false) => {
  const calls=[];
  const client={schema:s=>{assert.equal(s,'public');return {rpc:async(name,args)=>{
    calls.push([name,args]);return {data:snapshot(patch),error:failure?{}:null};
  }};}};
  return {reader:createDemoProtectionDurableReader(client,{clock:()=>now}),calls};
};
const quote = (bid='98',patch={}) => ({symbol:scope.symbol,bid,ask:'110',at:now,
  quoteRequestedAt:now,quoteReceivedAt:now,quoteSource:'TESTNET_BOOK_TICKER',
  quoteTimestampBasis:'SERVER_RECEIVE',...patch});
function monitor(reader, quoteFor, enabled=()=>true) {
  return createDemoProtectionMonitor({reader,quoteFor,enabled,clock:()=>now});
}
test('one scoped RPC, preserves exact strings and never grants execution',async()=>{
  const {reader,calls}=makeReader();
  const data=await reader.read(scope);
  assert.deepEqual(calls,[['binance_bot_demo_protection_snapshot',{p_account:scope.accountId,p_entry:scope.reservationId,p_symbol:scope.symbol}]]);
  assert.equal(data.quantity,'0.123456789012345678');assert.equal(data.lastTradeId,'12345678901234567890');assert.equal(data.executionAllowed,false);
});
test('invalid input does not touch database',async()=>{
  const {reader,calls}=makeReader();
  assert.equal((await reader.read({...scope,reservationId:'fake'})).status,'INVALID_SCOPE');assert.equal(calls.length,0);
});
test('foreign scope, malformed decimals, IDs and execution permits rejected',async()=>{
  for(const patch of [{accountId:'another'},{symbol:'ETHUSDT'},{quantity:0.1},{stopPrice:'101'},
    {lastTradeId:123},{lastExecutedAt:'invalid'},{executionAllowed:true},{researchOnly:false},{status:'NEW_UNKNOWN'}]){
    const {reader}=makeReader(patch);assert.equal((await reader.read(scope)).status,'SNAPSHOT_UNAVAILABLE');
  }
});
test('stale/future snapshots and RPC errors fail closed',async()=>{
  for(const at of [now-5001,now+1,NaN])assert.equal((await makeReader({at}).reader.read(scope)).status,'SNAPSHOT_STALE');
  assert.equal((await makeReader({},true).reader.read(scope)).status,'SNAPSHOT_UNAVAILABLE');
});
test('durable lifecycle blocks quote lookup on missing, pending, finalized, or rearm states',async()=>{
  for(const status of ['NOT_FOUND','ENTRY_PENDING','NOT_BOUND','BINDING_MISMATCH','REARM_REQUIRED','CONTROL_BLOCKED','EXIT_PENDING','EXIT_FINALIZED','EXIT_RECONCILIATION_REQUIRED']){
    const {reader}=makeReader({status});let calls=0;
    const res=await monitor(reader,async()=>{calls++;return quote();}).inspect(scope);
    assert.equal(res.status,status);assert.equal(res.executionAllowed,false);assert.equal(calls,0);
  }
});
test('price thresholds use bid exactly; results remain server receipt previews',async()=>{
  const {reader}=makeReader();
  for(const [bid,want] of [['97','STOP_LOSS_RECEIPT_PREVIEW'],['98','STOP_LOSS_RECEIPT_PREVIEW'],
    ['98.0000000000000001','HOLD_RECEIPT_PREVIEW'],['104','TAKE_PROFIT_RECEIPT_PREVIEW']]){
    const result=await monitor(reader,async()=>quote(bid)).inspect({...scope,quote:quote('1')});
    assert.equal(result.status,want);assert.equal(result.exchangeEventVerified,false);assert.equal(result.executionAllowed,false);
  }
});
test('rejects stale/future/crossed/mislabeled quotes without retry',async()=>{
  const {reader}=makeReader();
  for(const patch of [{quoteSource:'LIVE'},{quoteTimestampBasis:'EXCHANGE_EVENT'},{symbol:'ETHUSDT'},
    {quoteRequestedAt:now-2001},{quoteReceivedAt:now+1,at:now+1},{ask:'90'},{bid:'0'},{bid:98}]){
    let reads=0;const r=await monitor(reader,async()=>{reads++;return quote('98',patch);}).inspect(scope);
    assert.equal(r.status,'QUOTE_UNAVAILABLE');assert.equal(reads,1);
  }
});
test('default disabled; disabling during read or quote blocks result',async()=>{
  const {reader}=makeReader();let calls=0;
  const c=createDemoProtectionMonitor({reader,quoteFor:async()=>{calls++;return quote();},clock:()=>now});
  assert.equal((await c.inspect(scope)).status,'DISABLED');assert.equal(calls,0);
  let enabled=true;
  const wrapped={read:async input=>{const result=await reader.read(input);enabled=false;return result;}};
  assert.equal((await monitor(wrapped,async()=>{calls++;return quote();},()=>enabled).inspect(scope)).status,'DISABLED');
  assert.equal(calls,0);
  enabled=true;
  const d=monitor(reader,async()=>{enabled=false;return quote();},()=>enabled);
  assert.equal((await d.inspect(scope)).status,'DISABLED');
});
test('single-flight prevents concurrent quote calls; failure releases local guard',async()=>{
  const {reader}=makeReader();let unblock,entered;
  const enteredPromise=new Promise(r=>{entered=r;});const gate=new Promise(r=>{unblock=r;});
  let calls=0;
  const c=monitor(reader,async()=>{calls++;entered();await gate;throw Error('offline');});
  const pending=c.inspect(scope);await enteredPromise;
  assert.equal((await c.inspect(scope)).status,'BUSY');unblock();
  assert.equal((await pending).status,'MONITOR_UNAVAILABLE');
  assert.equal((await c.inspect(scope)).status,'MONITOR_UNAVAILABLE');assert.equal(calls,2);
});
