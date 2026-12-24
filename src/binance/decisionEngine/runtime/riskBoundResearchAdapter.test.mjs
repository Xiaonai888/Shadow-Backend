import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiskBoundResearchAdapter} from './riskBoundResearchAdapter.mjs';
const nowMs=1800000000000;
const scope=()=>({controls:{mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false},
  account:{mode:'SPOT_DEMO',symbol:'BTCUSDT',at:nowMs}, protective:{symbol:'BTCUSDT',interval:'5m'},riskConfig:{scope:'spot_demo'}});
const args={market:{},symbol:'BTCUSDT',interval:'5m',nowMs,marketConfig:{},strategyConfig:{}};
const analysis={symbol:'BTCUSDT',interval:'5m',nowMs,researchOnly:true,executionAllowed:false};
const decision={action:'RESEARCH_CANDIDATE',strategyId:'TREND',symbol:'BTCUSDT',interval:'5m',candleCloseMs:1799999999999,
  protectivePlan:{ok:true,researchOnly:true,executionAllowed:false},researchOnly:true,executionAllowed:false};
function setup(override={}){const calls=[];const functions={
  analyzeMarket:(v)=>{calls.push('analyze');return {...analysis};},
  evaluateResearchDecision:(v)=>{calls.push('decide');return {...decision};},
  scopeFor:()=>scope(),enabled:()=>true,...override};
  return {review:createRiskBoundResearchAdapter(functions),calls};}
test('single existing analysis and decision callbacks; candidate remains research',()=>{
  const {review,calls}=setup();const r=review(args);assert.equal(r.candidate,'BUY_CANDIDATE');
  assert.equal(r.executionAllowed,false);assert.deepEqual(calls,['analyze','decide']);
});
test('passes exact trusted scope and strategy policy to existing decision engine',()=>{
  let received;const {review}=setup({evaluateResearchDecision:v=>(received=v,decision)});
  review(args);assert.equal(received.account.symbol,'BTCUSDT');assert.equal(received.riskConfig.scope,'spot_demo');
  assert.equal(received.strategyConfig,args.strategyConfig);assert.equal(received.analysis.symbol,'BTCUSDT');
});
test('disabled and stopped avoid further analysis or decision work',()=>{
  const x=setup({enabled:()=>false});assert.equal(x.review(args).reason,'DISABLED');assert.deepEqual(x.calls,[]);
  let count=0;const y=setup({enabled:()=>++count===1});assert.equal(y.review(args).reason,'STOPPED');
  assert.deepEqual(y.calls,['analyze']);
});
test('WAIT from existing decision remains noncandidate',()=>{
  const r=setup({evaluateResearchDecision:()=>({action:'WAIT',reason:'DAILY_LOSS_LIMIT',researchOnly:true,executionAllowed:false})}).review(args);
  assert.equal(r.reason,'DAILY_LOSS_LIMIT');assert.equal(r.candidate,null);assert.equal(r.executionAllowed,false);
});
test('forged executable decision, strategy, plan or account are rejected',()=>{
  for(const bad of [{...decision,executionAllowed:true},{...decision,researchOnly:false},
    {...decision,protectivePlan:{ok:true,researchOnly:false,executionAllowed:false}},
    {...decision,symbol:'ETHUSDT'}, {...decision,candleCloseMs:'123'}]){
    const result=setup({evaluateResearchDecision:()=>bad}).review(args);
    assert.equal(result.candidate,null);assert.equal(result.executionAllowed,false);
  }
});
