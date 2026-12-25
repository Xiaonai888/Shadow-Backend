import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRiskRuntimeAssembly} from './demoRiskRuntimeAssembly.mjs';
const intent={accountId:'12345678-1234-1234-1234-123456789abc',id:'shd_'+'a'.repeat(32),symbol:'BTCUSDT',side:'BUY',quantity:'0.001'};
test('default assembly never calls providers',async()=>{let calls=0;const provider=async()=>{calls++;throw Error('unexpected');};const checks=createDemoRiskRuntimeAssembly({policyFor:provider,portfolioFor:provider,marketFor:provider,stateFor:provider});assert.equal(await checks.beforeReservation(intent),false);assert.equal(await checks.beforeSubmission(intent),false);assert.equal(calls,0);});
test('assembly fails closed on provider outage',async()=>{const provider=async()=>{throw Error('offline');};const checks=createDemoRiskRuntimeAssembly({enabled:()=>true,policyFor:provider,portfolioFor:provider,marketFor:provider,stateFor:provider});assert.equal(await checks.beforeReservation(intent),false);assert.equal(await checks.beforeSubmission(intent),false);});

import {createDemoMarketData} from './demoMarketData.mjs';
import {createDemoRiskPortfolioProvider} from './demoRiskPortfolioProvider.mjs';
import {createDemoRiskEvidenceReader} from './demoRiskEvidenceReader.mjs';
import {createDemoTradingPolicy} from './demoTradingPolicy.mjs';

const NOW = 1800000000000;
const state = {accountId:intent.accountId,symbol:intent.symbol,enabled:true,
  pending:false,dailyPnl:'0',maxDailyLoss:'20',at:NOW};
const raw = {accountId:intent.accountId,mode:'SPOT_DEMO',complete:true,at:NOW,
  positions:[{symbol:'ETHUSDT',verified:true,costQuote:'100',valuationQuote:'110'}],
  pendingBuys:[{id:'other',verified:true,reservedQuote:'20'}]};
const rules = {symbols:[{symbol:'BTCUSDT',baseAsset:'BTC',quoteAsset:'USDT',
  status:'TRADING',isSpotTradingAllowed:true,orderTypes:['MARKET'],filters:[
    {filterType:'LOT_SIZE',stepSize:'0.001',minQty:'0.001',maxQty:'10'},
    {filterType:'MARKET_LOT_SIZE',stepSize:'0',minQty:'0',maxQty:'5'},
    {filterType:'MIN_NOTIONAL',minNotional:'5'}
  ]}]};
function fixture({evidence=raw, stateFor=async()=>state, portfolioLimit='200', marketPatch={}, policyOverride}={}) {
  let enabled=true, quotes=0, ruleReads=0, evidenceReads=0, reservedReads=0;
  let reserved={accountId:intent.accountId,reservationId:intent.id,symbol:intent.symbol,
    mode:'SPOT_DEMO',enabled:true,pending:true,complete:true,at:NOW,
    reservedOrderQuote:'50',portfolioIncludingReservationQuote:'180'};
  const clock=()=>NOW;
  const client={schema(name){
    assert.equal(name,'public');
    return {async rpc(name,args){
      if(name==='binance_bot_demo_portfolio_evidence'){
        evidenceReads++;assert.deepEqual(args,{p_account:intent.accountId});
        return {data:evidence};
      }
      if(name==='binance_bot_demo_reserved_risk_evidence'){
        reservedReads++;
        assert.deepEqual(args,{p_account:intent.accountId,p_reservation:intent.id,p_symbol:intent.symbol});
        return {data:reserved};
      }
      throw Error('unexpected RPC');
    }};
  }};
  const marketFor=createDemoMarketData({clock,fetcher:async url=>{
    if(url.includes('exchangeInfo')){ruleReads++;return {ok:true,json:async()=>rules};}
    quotes++;
    return {ok:true,json:async()=>({symbol:'BTCUSDT',bidPrice:'49999',askPrice:'50000',...marketPatch})};
  }});
  const portfolioFor=createDemoRiskPortfolioProvider({clock,marketFor,
    accountEvidenceFor:createDemoRiskEvidenceReader({client,clock})});
  const policyFor=policyOverride??createDemoTradingPolicy({accountId:intent.accountId,
    symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100',maxPortfolioQuote:portfolioLimit,
    enabled:()=>enabled});
  const checks=createDemoRiskRuntimeAssembly({client,enabled:()=>enabled,policyFor,portfolioFor,marketFor,stateFor,clock});
  return {checks,portfolioFor,marketFor,stop:()=>{enabled=false;},
    setReserved:v=>{reserved={...reserved,...v};},
    counts:()=>({quotes,ruleReads,evidenceReads,reservedReads})};
}

test('real market provider and portfolio review share one quote and one bounded account read',async()=>{
 const f=fixture({policyOverride:async()=>({enabled:true,symbols:['BTCUSDT'],maxOrderQuote:'60',
   maxExposureQuote:'100',maxPortfolioQuote:'200'})});
 assert.equal(await f.checks.beforeReservation(intent),true);
 assert.deepEqual(f.counts(),{quotes:1,ruleReads:1,evidenceReads:1,reservedReads:0});
});

test('configured portfolio policy integrates with final review; excess portfolio is blocked',async()=>{
 const f=fixture();assert.equal(await f.checks.beforeReservation(intent),true);
 const over=fixture({portfolioLimit:'179.9999999999999999'});
 assert.equal(await over.checks.beforeReservation(intent),false);
 const legacy=fixture({policyOverride:async()=>({enabled:true,symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100'})});
 assert.equal(await legacy.checks.beforeReservation(intent),false);
});

test('standalone portfolio read remains compatible; supplied quotes do not cause a second market request',async()=>{
 const f=fixture();
 const standalone=await f.portfolioFor(intent);
 assert.equal(standalone.ask,'50000');assert.equal(standalone.exposureQuote,'110.0000000000000000');
 const quote=await f.marketFor(intent.symbol);
 assert.deepEqual(await f.portfolioFor(intent,quote),standalone);
 assert.deepEqual(f.counts(),{quotes:2,ruleReads:1,evidenceReads:2,reservedReads:0});
 for(const invalid of [{...quote,symbol:'ETHUSDT'},{...quote,at:NOW-15001},
   {...quote,at:NOW+1},{...quote,ask:'0'},null]){
   await assert.rejects(f.portfolioFor(intent,invalid),/QUOTE_INVALID/);
 }
 assert.equal(f.counts().quotes,2);
});

test('incomplete durable evidence, pending state, stale state and daily loss still fail closed',async()=>{
 for(const f of [
  fixture({evidence:{...raw,complete:false}}),
  fixture({stateFor:async()=>({...state,pending:true})}),
  fixture({stateFor:async()=>({...state,at:NOW-15001})}),
  fixture({stateFor:async()=>({...state,dailyPnl:'-20'})}),
  fixture({marketPatch:{symbol:'ETHUSDT'}})
 ])assert.equal(await f.checks.beforeReservation(intent),false);
});

test('post-reservation gate reads independent evidence, checks policy and rejects revoked control',async()=>{
 let pending=false;
 const f=fixture({stateFor:async()=>({...state,pending})});
 assert.equal(await f.checks.beforeReservation(intent),true);
 assert.equal(await f.checks.beforeSubmission(intent),false);
 pending=true;
 assert.equal(await f.checks.beforeSubmission(intent),true);
 f.setReserved({portfolioIncludingReservationQuote:'200.0000000000000001'});
 assert.equal(await f.checks.beforeSubmission(intent),false);
 f.setReserved({portfolioIncludingReservationQuote:'180',complete:false});
 assert.equal(await f.checks.beforeSubmission(intent),false);
 f.setReserved({complete:true});f.stop();
 const counts=f.counts();
 assert.equal(await f.checks.beforeSubmission(intent),false);
 assert.deepEqual(f.counts(),counts);
});
