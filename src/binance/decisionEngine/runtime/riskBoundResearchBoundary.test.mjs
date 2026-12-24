import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiskBoundResearchAdapter} from './riskBoundResearchAdapter.mjs';
const nowMs=1800000000000;
const controls={mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false};
const scope=()=>({controls,account:{mode:'SPOT_DEMO',symbol:'BTCUSDT',at:nowMs},
  protective:{symbol:'BTCUSDT',interval:'5m'},riskConfig:{scope:'spot_demo'}});
const args={symbol:'BTCUSDT',interval:'5m',nowMs,market:{},marketConfig:{},strategyConfig:{}};
const analyzed={symbol:'BTCUSDT',interval:'5m',nowMs,researchOnly:true,executionAllowed:false};
const wait={action:'WAIT',reason:'NO_CANDIDATE',researchOnly:true,executionAllowed:false};
const build=overrides=>createRiskBoundResearchAdapter({analyzeMarket:()=>analyzed,
  evaluateResearchDecision:()=>wait,scopeFor:scope,enabled:()=>true,...overrides});
test('never exposes run, submit, reserve or authorize methods',()=>{
  const adapter=build();assert.equal(typeof adapter,'function');
  for(const key of ['run','submit','reserve','authorize'])assert.equal(adapter[key],undefined);
});
test('async input boundaries reject rather than doing IO later',()=>{
  assert.equal(build({scopeFor:async()=>scope()})(args).reason,'ASYNC_SCOPE_FORBIDDEN');
  assert.equal(build({analyzeMarket:async()=>analyzed})(args).reason,'ASYNC_ANALYSIS_FORBIDDEN');
  assert.equal(build({evaluateResearchDecision:async()=>wait})(args).reason,'ASYNC_DECISION_FORBIDDEN');
});
test('unsafe analysis scope and provenance cannot pass',()=>{
  for(const result of [{...analyzed,symbol:'ETHUSDT'}, {...analyzed,nowMs:nowMs-16000},
    {...analyzed,nowMs:nowMs+1}, {...analyzed,researchOnly:false},{...analyzed,executionAllowed:true}]){
    assert.equal(build({analyzeMarket:()=>result})(args).reason,'ANALYSIS_UNVERIFIED');
  }
});
test('does not accept caller-provided quote event as order authorization',()=>{
  const r=build()( {...args, market:{quote:{eventMs:nowMs,quoteTimestampBasis:'SERVER_RECEIVE'}}});
  assert.equal(r.executionAllowed,false);assert.equal(r.candidate,null);
});
test('exceptions, missing dependencies and dynamic controls fail closed',()=>{
  assert.throws(()=>createRiskBoundResearchAdapter(),/INVALID_DECISION_ADAPTER/);
  assert.equal(build({scopeFor:()=>{throw Error('secret');}})(args).reason,'RESEARCH_UNAVAILABLE');
  assert.equal(build({scopeFor:()=>({...scope(),controls:{...controls,manualStop:true}})})(args).reason,'CONTROL_BLOCKED');
  assert.equal(build({analyzeMarket:()=>null})(args).reason,'ANALYSIS_UNVERIFIED');
});
