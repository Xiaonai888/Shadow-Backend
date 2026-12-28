import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerminalPartialLedgerRecorder} from './recoveryTerminalPartialLedger.mjs';
const account='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'b'.repeat(32);
const reservation=Object.freeze({id,account_id:account,symbol:'BTCUSDT',side:'BUY',state:'UNKNOWN',quantity:'1'});
const review=Object.freeze({status:'TERMINAL_PARTIAL_EVIDENCE_HELD',accountId:account,
  reservationId:id,symbol:'BTCUSDT',side:'BUY',filledBase:'0.5',remainingBase:'0.5',
  quoteQuantity:'25000',netBoughtBase:'0.499',tradeCount:1,
  executionAllowed:false,safeToRelease:false,submitAllowed:false,
  retryAllowed:false,positionWriteAllowed:false});
function setup({enabled=true,accounted='ACCOUNTED',ingested='RECORDED',verified=true}={}){
 const calls=[];
 const recorder=createTerminalPartialLedgerRecorder({
   enabled:()=>enabled,
   accounting:{run:async()=>{calls.push('accounting');return {status:accounted};}},
   ingest:{run:async()=>{calls.push('ingest');return {status:ingested};}},
   client:{schema:()=>({rpc:async(name,args)=>{
     calls.push('verify');assert.equal(name,'binance_bot_verify_terminal_partial_ledger');
     assert.deepEqual(args,{p_account:account,p_reservation:id});return {data:verified};
   }})},
 });
 return {calls,recorder};
}
const run=(f,entry={})=>f.recorder.run({reservation,review,...entry});
test('off by default: absolutely no database or position writes',async()=>{
 const f=setup({enabled:false});assert.equal((await run(f)).status,'DISABLED');assert.deepEqual(f.calls,[]);
});
test('verified partial records once and always keeps release forbidden',async()=>{
 const f=setup();assert.deepEqual(await run(f),{status:'PARTIAL_LEDGER_RECORDED_HELD',
  executionAllowed:false,safeToRelease:false,submitAllowed:false,retryAllowed:false});
 assert.deepEqual(f.calls,['accounting','ingest','verify']);
 assert.equal((await run(f)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(f.calls,['accounting','ingest','verify']);
});
for(const bad of [
 {review:{...review,status:'NOT_TERMINAL_PARTIAL'}},
 {review:{...review,accountId:'cccccccc-cccc-cccc-cccc-cccccccccccc'}},
 {review:{...review,symbol:'ETHUSDT'}},
 {review:{...review,safeToRelease:true}},
 {review:{...review,positionWriteAllowed:true}},
 {review:{...review,filledBase:'0.6'}},
 {review:{...review,netBoughtBase:'0'}},
 {review:{...review,quoteQuantity:'0'}},
 {review:{...review,filledBase:0.5}},
 {review:{...review,tradeCount:21}},
 {reservation:{...reservation,state:'RECONCILED'}},
 {reservation:{...reservation,side:'SELL'}},
 ])test('invalid scope/evidence never reaches accounting '+JSON.stringify(bad).slice(0,70),async()=>{
 const f=setup();assert.notEqual((await run(f,bad)).status,'PARTIAL_LEDGER_RECORDED_HELD');
 assert.deepEqual(f.calls,[]);
});
test('valid SELL partial remains held and never issues a SELL',async()=>{
 const f=setup();const r={...review,side:'SELL'};
 delete r.netBoughtBase;
 assert.equal((await run(f,{reservation:{...reservation,side:'SELL'},review:r})).status,
  'PARTIAL_LEDGER_RECORDED_HELD');
 assert.deepEqual(f.calls,['accounting','ingest','verify']);
});
for(const options of [{accounted:'FAILED'},{ingested:'FAILED'},{verified:false}])
 test('failed accounting, ingest, or SQL verification stays unresolved '+JSON.stringify(options),async()=>{
   const f=setup(options);const x=await run(f);
   assert.equal(x.status,'RECONCILIATION_REQUIRED');assert.equal(x.safeToRelease,false);
   assert.ok(!f.calls.includes('release'));
 });
test('invalid dependencies throw rather than default to a permissive writer',()=>{
 assert.throws(()=>createTerminalPartialLedgerRecorder(),/INVALID_PARTIAL_LEDGER_DEPENDENCIES/);
});
import {createCentralRecovery} from './centralRecovery.mjs';
test('central recovery preserves partial ledger marker and never ingests/releases twice',async()=>{
 const calls=[];
 const c=createCentralRecovery({
  store:{pending:async()=>{calls.push('pending');return [reservation];}},
  accounting:{run:async()=>{calls.push('partial');return {status:'RECONCILIATION_REQUIRED',
   reviewStatus:'PARTIAL_LEDGER_RECORDED_HELD',executionAllowed:false,safeToRelease:false};}},
  ingest:{run:async()=>{calls.push('DOUBLE_INGEST');return {status:'RECORDED'};}},
  verify:async()=>{calls.push('FULL_ONLY_VERIFY');return {status:'VERIFIED'};},
  release:async()=>{calls.push('RELEASE');return {status:'RELEASED'};},clock:()=>100,
 });
 assert.deepEqual(await c.run(),{status:'RECONCILIATION_REQUIRED',executionAllowed:false,
  reviewStatus:'PARTIAL_LEDGER_RECORDED_HELD'});
 assert.deepEqual(calls,['pending','partial']);
});
test('central recovery does not trust a forged partial-released status',async()=>{
 const c=createCentralRecovery({store:{pending:async()=>[reservation]},
  accounting:{run:async()=>({status:'RECONCILIATION_REQUIRED',
   reviewStatus:'PARTIAL_LEDGER_RECORDED_HELD',executionAllowed:false,safeToRelease:true})},
  clock:()=>100});
 assert.deepEqual(await c.run(),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
});
