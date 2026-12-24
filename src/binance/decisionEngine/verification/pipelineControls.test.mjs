import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateResearchDecision} from '../core/decisionPipeline.mjs';
import {decisionRequest,controls,NOW} from './decisionFixtures.mjs';
const run=changes=>evaluateResearchDecision({...decisionRequest,...changes});

test('a valid research candidate never becomes an executable order',()=>{
  const x=run({});
  assert.equal(x.action,'RESEARCH_CANDIDATE');
  assert.equal(x.executionAllowed,false);
  assert.equal(x.researchOnly,true);
  assert.equal(x.protectivePlan?.executionAllowed,false);
  assert.equal(x.symbol,'BTCUSDT');
});
test('manual stop, pause, pending order and account switching block the pipeline',()=>{
  for(const key of ['manualStop','entriesPaused','pendingOrder','accountSwitchPending']){
    const x=run({controls:{...controls,[key]:true}});
    assert.equal(x.action,'WAIT',key);
    assert.equal(x.reason,'CONTROL_BLOCKED_OR_UNKNOWN',key);
    assert.equal(x.executionAllowed,false,key);
  }
  assert.equal(run({controls:null}).action,'WAIT');
  assert.equal(run({controls:{...controls,mode:'SPOT_LIVE'}}).action,'WAIT');
});
test('stale/mismatched/invalid inputs cannot proceed',()=>{
  assert.equal(run({nowMs:NOW+30001}).action,'WAIT');
  assert.equal(run({protective:{...decisionRequest.protective,symbol:'ETHUSDT'}}).reason,'PROTECTIVE_SCOPE_MISMATCH');
  assert.equal(run({analysis:{...decisionRequest.analysis,features:{...decisionRequest.analysis.features,symbol:'ETHUSDT'}}}).action,'WAIT');
  assert.equal(run({account:{...decisionRequest.account,mode:'SPOT_LIVE'}}).action,'WAIT');
});
