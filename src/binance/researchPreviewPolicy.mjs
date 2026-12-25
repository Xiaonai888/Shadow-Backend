import { normalizeResearchAccountId, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeResearchBatchScope } from './decisionEngine/runtime/researchBatchScope.mjs';
import { validateRiskConfig } from './decisionEngine/risk/riskConfig.mjs';
import { validateStrategyConfig } from './decisionEngine/strategies/strategyConfig.mjs';
import { buildResearchProtectivePlan } from './decisionEngine/risk/protectivePlan.mjs';

/**
 * Explicit, server-owned policy and controls. No defaults, HTTP input,
 * credentials, external calls, strategy recommendations or order authority.
 * policyFor must be a synchronous, preloaded provider controlled by the host.
 */
export function normalizeResearchPreviewPolicy({ expectedAccountId, policy, nowMs } = {}) {
  const accountId=normalizeResearchAccountId(expectedAccountId);
  if(normalizeResearchAccountId(policy?.accountId)!==accountId||
     policy.researchOnly!==true||policy.executionAllowed!==false||
     !isResearchObservationFresh(policy.controlsAt,nowMs)||
     typeof policy.revision!=='string'||!/^[A-Za-z0-9_.:-]{1,80}$/.test(policy.revision))
    throw Error('POLICY_SCOPE_UNVERIFIED');

  const n=normalizeResearchBatchScope(policy.batch);
  const controls=Object.freeze({mode:n.controls.mode,manualStop:n.controls.manualStop,
    entriesPaused:n.controls.entriesPaused,pendingOrder:n.controls.pendingOrder,
    accountSwitchPending:n.controls.accountSwitchPending});
  const {maxAgeMs,maxSpreadBps,trendGapPercent,highAtrPercent}=n.marketConfig;
  if(!Number.isSafeInteger(maxAgeMs)||maxAgeMs<1||maxAgeMs>15000||
     !Number.isFinite(maxSpreadBps)||maxSpreadBps<0||
     !Number.isFinite(trendGapPercent)||trendGapPercent<=0||
     !Number.isFinite(highAtrPercent)||highAtrPercent<=0)throw Error('MARKET_POLICY_INVALID');
  const marketConfig=Object.freeze({maxAgeMs,maxSpreadBps,trendGapPercent,highAtrPercent});
  const {version,maxSignalAgeMs,minRsi,maxRsi,minRoc,minRelativeVolume}=n.strategyConfig;
  const strategyConfig=Object.freeze({version,maxSignalAgeMs,minRsi,maxRsi,minRoc,minRelativeVolume});
  validateStrategyConfig(strategyConfig);
  const r=policy.riskConfig??{};
  const riskConfig=Object.freeze({scope:r.scope,version:r.version,maxPositions:r.maxPositions,
    maxPositionFraction:r.maxPositionFraction,maxExposureFraction:r.maxExposureFraction,
    maxLossFraction:r.maxLossFraction,maxDailyLossFraction:r.maxDailyLossFraction,minRewardRisk:r.minRewardRisk});
  validateRiskConfig(riskConfig);

  const batch=Object.freeze({symbols:Object.freeze([...n.symbols]),interval:n.interval,
    controls,marketConfig,strategyConfig});
  if(!Array.isArray(policy.protectivePlans)||policy.protectivePlans.length!==batch.symbols.length)
    throw Error('PROTECTIVE_POLICY_INCOMPLETE');
  const plans=new Map();
  for(const p of policy.protectivePlans){
    if(!batch.symbols.includes(p?.symbol)||p.interval!==batch.interval||plans.has(p.symbol))
      throw Error('PROTECTIVE_POLICY_SCOPE');
    const plan=Object.freeze({symbol:p.symbol,interval:p.interval,quantity:p.quantity,entryPrice:p.entryPrice,
      stopPrice:p.stopPrice,takeProfitPrice:p.takeProfitPrice,feeBps:p.feeBps,slippageBps:p.slippageBps});
    if(!buildResearchProtectivePlan(plan).ok)throw Error('PROTECTIVE_POLICY_INVALID');
    plans.set(p.symbol,plan);
  }
  const protectivePlans=Object.freeze(batch.symbols.map(s=>plans.get(s)));
  return Object.freeze({accountId,controlsAt:policy.controlsAt,revision:policy.revision,
    batch,riskConfig,protectivePlans,researchOnly:true,executionAllowed:false});
}

export function sameResearchPreviewPolicy(a,b){
  if(!a||!b||a.accountId!==b.accountId||a.revision!==b.revision)return false;
  // Compare only canonical, allowlisted config. A newer timestamp alone is
  // not a policy change; any actual parameter/plan/controls change is.
  return JSON.stringify([a.batch,a.riskConfig,a.protectivePlans])===
    JSON.stringify([b.batch,b.riskConfig,b.protectivePlans]);
}
