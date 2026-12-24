import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketScanner } from './marketScanner.mjs';

const NOW = 1800000000000;
const INTERVAL = 300000;
const CLOSE = Math.floor(NOW/INTERVAL)*INTERVAL-1;
const controls = {mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false};
const packet = (symbol='BTCUSDT') => ({symbol,interval:'5m',candles:Array.from({length:50},(_,i)=>({symbol,interval:'5m',closed:true,openMs:CLOSE-49*INTERVAL+i*INTERVAL,closeMs:CLOSE-49*INTERVAL+i*INTERVAL+INTERVAL-1})),quote:{symbol,bid:'100',ask:'101',eventMs:NOW},researchOnly:true,executionAllowed:false});
function fixtures({enabled=()=>true,clock=()=>NOW,load=async({symbol})=>packet(symbol),research}={}) {
  let loads=0, markets=0, disconnected=0, analyzed=0;
  const dataFor={load:async args=>{loads++;return load(args);}};
  const marketFor=()=>{markets++;return {connect:()=>5,candle(){},quote(){},disconnect(){disconnected++;}};};
  const researchFor=research??(({symbol,interval})=>{analyzed++;return {symbol,interval,executionAllowed:false,researchOnly:true,candidate:'BUY_CANDIDATE',strategyId:'test',candleCloseMs:CLOSE};});
  const scanner=createMarketScanner({dataFor,marketFor,researchFor,enabled,clock});
  return {scanner,counters:()=>({loads,markets,disconnected,analyzed})};
}
const args={symbols:['BTCUSDT','ETHUSDT'],interval:'5m',marketConfig:{maxAgeMs:15000},strategyConfig:{version:'test'},controls};

test('two researched symbols, no execution authority, correct bounded feed and cleanup', async()=>{
  const a=fixtures();const r=await a.scanner.scan(args);
  assert.equal(r.status,'SCAN_COMPLETE');assert.equal(r.scanned,2);
  assert.equal(r.items.length,2);
  for(const item of r.items){assert.equal(item.status,'RESEARCH_CANDIDATE');assert.equal(item.executionAllowed,false);assert.equal(item.researchOnly,true);}
  assert.deepEqual(a.counters(),{loads:2,markets:2,disconnected:2,analyzed:2});
});

test('disabled, stopped and invalid requests perform no I/O',async()=>{
  const disabled=fixtures({enabled:()=>false});
  assert.equal((await disabled.scanner.scan(args)).status,'DISABLED');
  assert.equal(disabled.counters().loads,0);
  const other=fixtures();
  assert.equal((await other.scanner.scan({...args,controls:{...controls,manualStop:true}})).status,'CONTROL_BLOCKED');
  assert.equal((await other.scanner.scan({...args,symbols:Array(21).fill('BTCUSDT')})).status,'INVALID_SCAN_REQUEST');
  assert.equal((await other.scanner.scan({...args,symbols:['BTCUSDT','BTCUSDT']})).status,'INVALID_SCAN_REQUEST');
  assert.equal((await other.scanner.scan({...args,interval:'1m'})).status,'INVALID_SCAN_REQUEST');
  assert.equal(other.counters().loads,0);
});

test('cooldown includes a failed scan; there is no automatic retry',async()=>{
  let now=NOW;const a=fixtures({clock:()=>now,load:async()=>{throw Error('NETWORK');}});
  const first=await a.scanner.scan(args);
  assert.equal(first.items[0].status,'MARKET_UNAVAILABLE');
  assert.equal(a.counters().loads,2);
  assert.equal((await a.scanner.scan(args)).status,'THROTTLED');
  assert.equal(a.counters().loads,2);
  now+=300000;
  assert.equal((await a.scanner.scan(args)).status,'SCAN_COMPLETE');
  assert.equal(a.counters().loads,4);
});

test('no candidate if research engine violates output contract or candle revision',async()=>{
  const a=fixtures({research:({symbol,interval})=>({symbol,interval,executionAllowed:true,researchOnly:true,candidate:'BUY_CANDIDATE',strategyId:'x',candleCloseMs:CLOSE})});
  const out=await a.scanner.scan(args);
  assert.equal(out.items[0].status,'MARKET_UNAVAILABLE');
  assert.equal(out.items[0].executionAllowed,false);
  const b=fixtures({research:({symbol,interval})=>({symbol,interval,executionAllowed:false,researchOnly:true,candidate:'BUY_CANDIDATE',strategyId:'x',candleCloseMs:CLOSE-300000})});
  assert.equal((await b.scanner.scan(args)).items[0].status,'WAIT');
});

test('concurrent scan is rejected and does not start duplicate HTTP requests',async()=>{
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const a=fixtures({load:async({symbol})=>{await pending;return packet(symbol);}});
  const first=a.scanner.scan(args);
  assert.equal((await a.scanner.scan(args)).status,'BUSY');
  release();
  assert.equal((await first).status,'SCAN_COMPLETE');
  assert.equal(a.counters().loads,2);
});

test('stop after awaiting first HTTP reply prevents ingest and research and skips remaining pairs',async()=>{
  let stop=false,release;
  const pending=new Promise(resolve=>{release=resolve;});
  const a=fixtures({enabled:()=>!stop,load:async({symbol})=>{await pending;return packet(symbol);}});
  const scan=a.scanner.scan(args);
  stop=true;release();
  const response=await scan;
  assert.equal(response.status,'SCAN_COMPLETE');
  assert.deepEqual(response.items.map(x=>x.status),['STOPPED']);
  assert.equal(response.items[0].executionAllowed,false);
  assert.deepEqual(a.counters(),{loads:1,markets:1,disconnected:1,analyzed:0});
  assert.equal((await a.scanner.scan(args)).status,'DISABLED');
});
