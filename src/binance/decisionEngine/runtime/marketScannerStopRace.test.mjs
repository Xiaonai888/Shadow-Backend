import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketScanner } from './marketScanner.mjs';

const NOW=1800000000000;
const controls={mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false};
const scope={symbols:['BTCUSDT','ETHUSDT'],interval:'5m',marketConfig:{},strategyConfig:{},controls};
const packet=symbol=>({symbol,interval:'5m',candles:Array.from({length:50},()=>({})),quote:{symbol,bid:'100',ask:'101',eventMs:NOW},researchOnly:true,executionAllowed:false});

function runWithStop(stage) {
  let started=true,loads=0,feed=0,quotes=0,research=0,disconnects=0;
  const gate=()=>started;
  const scanner=createMarketScanner({enabled:gate,clock:()=>NOW,
    dataFor:{async load({symbol}){loads++;if(stage==='after-network')started=false;return packet(symbol);}},
    marketFor:()=>({connect:()=>1,candle(){feed++;if(stage==='during-feed')started=false;},quote(){quotes++;},disconnect(){disconnects++;}}),
    researchFor:({symbol,interval})=>{research++;if(stage==='during-research')started=false;return {symbol,interval,researchOnly:true,executionAllowed:false,candidate:'BUY_CANDIDATE',strategyId:'safe',candleCloseMs:NOW-1};},
  });
  return {scanner,stats:()=>({loads,feed,quotes,research,disconnects})};
}

test('stop during HTTP read never ingests a candle or emits research',async()=>{
  const x=runWithStop('after-network');const r=await x.scanner.scan(scope);
  assert.deepEqual(r.items.map(i=>i.status),['STOPPED']);
  assert.deepEqual(x.stats(),{loads:1,feed:0,quotes:0,research:0,disconnects:1});
  assert.equal(r.executionAllowed,false);
});

test('stop during synchronous candle ingestion prevents research and next pair',async()=>{
  const x=runWithStop('during-feed');const r=await x.scanner.scan(scope);
  assert.deepEqual(r.items.map(i=>i.status),['STOPPED']);
  assert.deepEqual(x.stats(),{loads:1,feed:50,quotes:1,research:0,disconnects:1});
});

test('stop during research prevents reporting candidate and scanning another pair',async()=>{
  const x=runWithStop('during-research');const r=await x.scanner.scan(scope);
  assert.deepEqual(r.items.map(i=>i.status),['STOPPED']);
  assert.deepEqual(x.stats(),{loads:1,feed:50,quotes:1,research:1,disconnects:1});
  assert.equal(r.items[0].researchOnly,true);
});
