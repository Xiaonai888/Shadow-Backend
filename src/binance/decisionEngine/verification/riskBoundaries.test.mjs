import test from 'node:test';
import assert from 'node:assert/strict';
import {buildResearchProtectivePlan} from '../risk/protectivePlan.mjs';
import {evaluateResearchRisk} from '../risk/riskEngine.mjs';
import {estimateTradeCosts} from '../risk/tradeCosts.mjs';
import {NOW,account,riskConfig,protective} from './decisionFixtures.mjs';
const plan=()=>buildResearchProtectivePlan(protective);
const check=(changes={})=>evaluateResearchRisk({plan:plan(),account:{...account,...changes},config:riskConfig,nowMs:NOW});

test('research risk accepts only a conservative costed hypothetical plan',()=>{
  assert.equal(check().ok,true);
  assert.equal(check().executionAllowed,false);
  assert.equal(plan().researchOnly,true);
  assert.equal(estimateTradeCosts(protective).estimatedLoss,'5.39');
});
test('daily loss/exposure/position/account limits fail closed',()=>{
  assert.equal(check({dailyLoss:'98'}).reason,'DAILY_LOSS_LIMIT');
  assert.equal(check({exposure:'450'}).reason,'EXPOSURE_LIMIT');
  assert.equal(check({openPositions:3}).reason,'POSITION_LIMIT');
  assert.equal(check({available:'10'}).reason,'INSUFFICIENT_CAPITAL');
  assert.equal(check({symbol:'ETHUSDT'}).reason,'ACCOUNT_SCOPE_MISMATCH');
  assert.equal(check({at:NOW-15001}).reason,'ACCOUNT_SNAPSHOT_STALE');
  assert.equal(check({at:NOW+1}).reason,'ACCOUNT_SNAPSHOT_STALE');
  assert.equal(check({equity:'invalid'}).reason,'RISK_INPUT_INVALID');
});
test('fees and protective geometry reject unsafe inputs',()=>{
  for(const change of [{feeBps:-1},{slippageBps:1001},{stopPrice:'100'},
    {takeProfitPrice:'99'},{quantity:'0'},{quantity:1},{symbol:'BTCEUR'}]){
    assert.equal(buildResearchProtectivePlan({...protective,...change}).ok,false,JSON.stringify(change));
  }
  assert.equal(evaluateResearchRisk({plan:{ok:true,researchOnly:true,executionAllowed:true},account,config:riskConfig,nowMs:NOW}).reason,'PROTECTIVE_PLAN_REQUIRED');
});
