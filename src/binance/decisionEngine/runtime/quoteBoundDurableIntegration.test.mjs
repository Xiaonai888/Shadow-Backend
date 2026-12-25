import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteBoundBatchRuntime } from './quoteBoundBatchRuntime.mjs';
import { createDurableResearchPreviewTick } from './durableResearchPreviewTick.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from '../verification/decisionFixtures.mjs';

const symbol='BTCUSDT', interval='5m', step=300000;
const accountId='11111111-1111-4111-8111-111111111111';
const marketConfig={maxAgeMs:15000,maxSpreadBps:10,trendGapPercent:0.1,highAtrPercent:10};
const response=value=>({ok:true,json:async()=>value});
function rows() {
  return Array.from({length:60},(_,i)=>{
    const close=100-(59-i)*0.15+(i%2?0:-0.45);
    const end=NOW-1-(59-i)*step;
    return [end-step+1,(close-0.02).toFixed(4),(close+0.1).toFixed(4),
      (close-0.1).toFixed(4),close.toFixed(4),i===59?'200':'100',end];
  });
}
function setup({claimAllowed=true, initialEnabled=true, fetchOverride}={}) {
  let enabled=initialEnabled, claims=0, requests=0, scopes=0;
  const active=()=>enabled;
  const runtime=createQuoteBoundBatchRuntime({
    clock:()=>NOW,enabled:active,
    scopeFor:()=>({symbols:[symbol],interval,controls:{...controls},marketConfig,strategyConfig}),
    decisionScopeFor:()=>{scopes++;return {accountId,account:{...account,accountId},
      controls:{...controls},protective:{...protective},riskConfig:{...riskConfig}};},
    fetcher:async(url,options)=>{
      requests++;
      assert.equal(new URL(url).origin,'https://testnet.binance.vision');
      assert.equal(options.method,'GET');
      if(fetchOverride)return fetchOverride(url,()=>{enabled=false;});
      return response(url.includes('/klines')?rows():{symbol,bidPrice:'99.99',askPrice:'100.00'});
    },
  });
  const worker=createDurableResearchPreviewTick({runtime,clock:()=>NOW,enabled:active,
    claim:async time=>{assert.equal(time,NOW);claims++;return claimAllowed&&claims===1;}});
  return {worker,counts:()=>({claims,requests,scopes})};
}
test('real quote-bound status-only report crosses existing durable preview claim boundary',async()=>{
  const f=setup();
  const result=await f.worker.tick(NOW);
  assert.equal(result.status,'RESEARCH_REPORT_READY');
  assert.deepEqual(result.items,[{symbol,status:'RESEARCH_CANDIDATE',reason:'RESEARCH_ONLY',
    researchOnly:true,executionAllowed:false}]);
  assert.equal(result.executionAllowed,false);
  assert.equal(typeof f.worker.run,'undefined');
  assert.deepEqual(f.counts(),{claims:1,requests:2,scopes:1});
  assert.equal((await f.worker.tick(NOW)).status,'THROTTLED');
  assert.deepEqual(f.counts(),{claims:2,requests:2,scopes:1});
});
test('disabled and failed durable claims never make a market request',async()=>{
  for(const options of [{initialEnabled:false},{claimAllowed:false}]){
    const f=setup(options);
    const result=await f.worker.tick(NOW);
    assert.equal(result.status,options.initialEnabled===false?'DISABLED':'THROTTLED');
    assert.deepEqual(f.counts(),{claims:options.initialEnabled===false?0:1,requests:0,scopes:0});
  }
});
test('stop during first read blocks quote, research and durable report',async()=>{
  const f=setup({fetchOverride:async(_url,stop)=>{stop();return response(rows());}});
  const result=await f.worker.tick(NOW);
  assert.notEqual(result.status,'RESEARCH_REPORT_READY');
  assert.equal(result.executionAllowed,false);
  assert.deepEqual(f.counts(),{claims:1,requests:1,scopes:0});
});
test('present malformed reason is still rejected; absent reason uses neutral fallback',async()=>{
  for(const reason of [null,42,'x'.repeat(81),undefined]){
    const runtime={preview:async()=>({status:'RESEARCH_REPORT_READY',researchOnly:true,executionAllowed:false,
      scanned:1,returned:1,omitted:0,items:[{symbol,status:'WAIT',reason,researchOnly:true,executionAllowed:false}]})};
    const worker=createDurableResearchPreviewTick({runtime,clock:()=>NOW,enabled:()=>true,claim:async()=>true});
    assert.equal((await worker.tick(NOW)).status,'PREVIEW_FAILED');
  }
});

test('manual public probe checks real MarketState readiness with just two mocked GETs',async()=>{
  const {verifySpotTestnetMarket}=await import('../../../../scripts/binance-testnet-market-check.mjs');
  const calls=[];
  const result=await verifySpotTestnetMarket({clock:()=>NOW,fetcher:async(url,opts)=>{
    const u=new URL(url);calls.push(u);
    assert.equal(opts.method,'GET');
    if(u.pathname.endsWith('/klines')){
      assert.equal(u.searchParams.get('interval'),'1h');
      assert.equal(u.searchParams.get('limit'),'50');
      const step=3600000,end=Math.floor(NOW/step)*step-1;
      return response(Array.from({length:50},(_,i)=>{
        const close=end-(49-i)*step;
        return [close-step+1,'100','101','99','100','10',close];
      }));
    }
    return response({symbol,bidPrice:'99.99',askPrice:'100.00'});
  }});
  assert.deepEqual(result,{status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol,interval:'1h',
    candles:50,requests:2,researchOnly:true,executionAllowed:false,exchangeEventVerified:false});
  assert.equal(calls.length,2);
  let failedReads=0;
  await assert.rejects(verifySpotTestnetMarket({clock:()=>NOW,
    fetcher:async()=>{failedReads++;return {ok:false};}}));
  assert.equal(failedReads,1);
});
