import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectiveExitReservation } from './protectiveExitReservation.mjs';
import { orderIntent } from '../../orderIntent.mjs';

const accountId = '12345678-1234-1234-1234-123456789abc';
const entryReservationId = 'shd_' + 'a'.repeat(32);
const now = 1798153201000;
const controls = {mode:'SPOT_DEMO',manualStop:false,pendingOrder:false,
  accountSwitchPending:false,entriesPaused:false};
const input = {accountId,entryReservationId,decisionId:'exit-2026-12-24',symbol:'BTCUSDT',
  quantity:'0.25000000',trigger:'STOP_LOSS',preview:{status:'STOP_LOSS_PREVIEW',
    researchOnly:true,executionAllowed:false},controls};
const validQuote = Object.freeze({symbol:'BTCUSDT',bid:'61000.00',ask:'61001',
  at:now-200,quoteRequestedAt:now-350,quoteReceivedAt:now-200,
  quoteSource:'TESTNET_BOOK_TICKER',quoteTimestampBasis:'SERVER_RECEIVE'});
function setup({quoteFor=async()=>validQuote,reply={data:true,error:null}}={}){
  const calls=[];let reads=0;
  const client={schema:name=>{assert.equal(name,'public');return {rpc:async (fn,args)=>{
    calls.push({fn,args});return reply;}}}};
  const reserve=createProtectiveExitReservation(client, {quoteFor:quoteFor===null?undefined:async symbol=>{
    reads++;assert.equal(symbol,'BTCUSDT');return quoteFor(symbol);},clock:()=>now}).reserve;
  return {reserve,calls,get reads(){return reads;}};
}
test('trusted testnet quote is used instead of caller fields, with no order submission',async()=>{
  const x=setup();const result=await x.reserve({...input,observedBid:'1',quoteEventMs:1});
  assert.equal(result.status,'EXIT_RESERVED_NOT_SUBMITTED');assert.equal(result.executionAllowed,false);
  assert.equal(x.reads,1);assert.equal(x.calls.length,1);
  assert.equal(x.calls[0].fn,'binance_bot_reserve_protective_exit');
  assert.equal(x.calls[0].args.p_observed_bid,'61000.00');
  assert.equal(x.calls[0].args.p_quote_at,new Date(validQuote.at).toISOString());
  assert.equal(x.calls[0].args.p_exit_id,orderIntent({...input,side:'SELL'}).id);
});
test('missing trusted quote provider blocks without SQL calls',async()=>{
  const x=setup({quoteFor:null});
  assert.equal((await x.reserve(input)).status,'QUOTE_EVIDENCE_UNAVAILABLE');
  assert.equal(x.calls.length,0);
});
test('server quote evidence rejects stale, future, oversized-window, wrong source and crossed market',async()=>{
  const bad=[
    {quoteReceivedAt:now-2001,at:now-2001},
    {quoteReceivedAt:now+1,at:now+1},
    {quoteRequestedAt:now-2300},
    {quoteSource:'USER_SUPPLIED'},
    {symbol:'ETHUSDT'},
    {quoteTimestampBasis:'EXCHANGE_EVENT'},
    {bid:'62000',ask:'61000'},
    {bid:'0'},
    {bid:'NaN'},
    {quoteReceivedAt:now-300,at:now-100},
  ];
  for(const change of bad){const x=setup({quoteFor:async()=>({...validQuote,...change})});
    assert.equal((await x.reserve(input)).status,'QUOTE_EVIDENCE_UNAVAILABLE',JSON.stringify(change));
    assert.equal(x.calls.length,0);}
});
test('stops, mismatch and invalid input block before network I/O',async()=>{
  for(const change of [
    {controls:{...controls,manualStop:true}}, {controls:{...controls,pendingOrder:true}},
    {controls:{...controls,accountSwitchPending:true}}, {controls:{...controls,entriesPaused:true}},
    {trigger:'TAKE_PROFIT'},{entryReservationId:'wrong'},{quantity:'-1'},{symbol:'ETHUSD'},
    {preview:{...input.preview,researchOnly:false}},
  ]){const x=setup();const out=await x.reserve({...input,...change});
    assert.notEqual(out.status,'EXIT_RESERVED_NOT_SUBMITTED');assert.equal(x.reads,0);assert.equal(x.calls.length,0);}
});
test('SQL rejection and failures never retry and never enable execution',async()=>{
  for(const reply of [{data:false,error:null},{data:null,error:Error('db')}]){
    const x=setup({reply});const out=await x.reserve(input);
    assert.equal(out.executionAllowed,false);assert.equal(x.calls.length,1);}
});
test('concurrent quote reads are rejected by single-flight guard',async()=>{
  let release;const wait=new Promise(resolve=>release=resolve);
  const x=setup({quoteFor:async()=>{await wait;return validQuote;}});
  const first=x.reserve(input);
  assert.equal((await x.reserve(input)).status,'EXIT_RESERVATION_BUSY');
  release();assert.equal((await first).status,'EXIT_RESERVED_NOT_SUBMITTED');
  assert.equal(x.calls.length,1);
});
test('unavailable quote backend performs no RPC and never retries',async()=>{
  const x=setup({quoteFor:async()=>{throw Error('testnet unavailable');}});
  assert.equal((await x.reserve(input)).status,'EXIT_RESERVATION_UNAVAILABLE');
  assert.equal(x.reads,1);assert.equal(x.calls.length,0);
});
