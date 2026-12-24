import test from 'node:test';
import assert from 'node:assert/strict';
import { validateResearchDecisionScope } from './researchDecisionScope.mjs';
const nowMs = 1800000000000;
const scope = () => ({ controls: { mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false },
  account:{ mode:'SPOT_DEMO',symbol:'BTCUSDT',at:nowMs },
  protective:{symbol:'BTCUSDT',interval:'5m'}, riskConfig:{scope:'spot_demo',version:'v1'} });
const request = override => ({symbol:'BTCUSDT',interval:'5m',nowMs,scope:scope(),...override});
test('trusted Spot Demo scope is research-only',()=>{
  const result=validateResearchDecisionScope(request());
  assert.equal(result.ok,true);assert.equal(result.executionAllowed,false);
  assert.equal(result.researchOnly,true);
});
test('every kill switch blocks research scope',()=>{
  for(const key of ['manualStop','entriesPaused','pendingOrder','accountSwitchPending']){
    const s=scope();s.controls[key]=true;
    assert.equal(validateResearchDecisionScope(request({scope:s})).status,'CONTROL_BLOCKED');
  }
});
test('unknown/missing control, non-Spot mode and missing scope reject',()=>{
  for(const s of [undefined,{}, {...scope(),controls:{...scope().controls,manualStop:undefined}},
    {...scope(),controls:{...scope().controls,mode:'SPOT_REAL'}}]){
    assert.equal(validateResearchDecisionScope(request({scope:s})).ok,false);
  }
});
test('account scope and freshness reject all mismatches',()=>{
  for(const a of [{...scope().account,symbol:'ETHUSDT'}, {...scope().account,at:nowMs-15001},
    {...scope().account,at:nowMs+1}, {...scope().account,mode:'SPOT_REAL'}]){
    assert.equal(validateResearchDecisionScope(request({scope:{...scope(),account:a}})).status,'ACCOUNT_UNVERIFIED');
  }
});
test('protective, risk and input validation fail closed',()=>{
  assert.equal(validateResearchDecisionScope(request({scope:{...scope(),protective:{symbol:'ETHUSDT',interval:'5m'}}})).ok,false);
  assert.equal(validateResearchDecisionScope(request({scope:{...scope(),riskConfig:{scope:'spot_real'}}})).ok,false);
  assert.equal(validateResearchDecisionScope(request({interval:'1s'})).ok,false);
  assert.equal(validateResearchDecisionScope(request({symbol:'BTCEUR'})).ok,false);
});
