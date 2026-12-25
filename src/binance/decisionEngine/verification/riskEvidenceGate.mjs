import { evaluateResearchRisk } from '../risk/riskEngine.mjs';
const deny = status => Object.freeze({status, accepted:false, executionAllowed:false});
/** Recomputes risk from fresh trusted snapshots; never trusts browser risk flags. */
export function verifyRiskEvidence({plan,account,config,controls,nowMs}={}) {
  if (controls?.mode!=='SPOT_DEMO' || controls.manualStop!==false ||
      controls.entriesPaused!==false || controls.pendingOrder!==false ||
      controls.accountSwitchPending!==false) return deny('CONTROLS_BLOCKED');
  if (!Number.isSafeInteger(nowMs) || nowMs<0) return deny('CLOCK_INVALID');
  const risk=evaluateResearchRisk({plan,account,config,nowMs});
  if (risk?.ok!==true || risk.researchOnly!==true || risk.executionAllowed!==false)
    return deny(typeof risk?.reason==='string'?risk.reason:'RISK_REJECTED');
  return Object.freeze({status:'RISK_EVIDENCE_ACCEPTED',accepted:true,
    policyVersion:risk.policyVersion,executionAllowed:false});
}
