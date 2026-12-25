/** Spot Demo research evidence boundary; never authorizes exchange execution. */
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const INTERVALS = new Set(['5m', '15m', '1h', '4h']);
const deny = status => Object.freeze({status, accepted:false, executionAllowed:false});
export function verifyDecisionEvidence({decision, controls, account, nowMs}={}) {
  if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
      controls.entriesPaused !== false || controls.pendingOrder !== false ||
      controls.accountSwitchPending !== false) return deny('CONTROLS_BLOCKED');
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || account?.mode !== 'SPOT_DEMO' ||
      !Number.isSafeInteger(account.at) || account.at > nowMs || nowMs - account.at > 15000)
    return deny('ACCOUNT_STALE');
  if (decision?.action !== 'RESEARCH_CANDIDATE' || decision.researchOnly !== true ||
      decision.executionAllowed !== false || !SYMBOL.test(decision.symbol ?? '') ||
      !INTERVALS.has(decision.interval) || account.symbol !== decision.symbol ||
      !Number.isSafeInteger(decision.candleCloseMs) || decision.candleCloseMs < 0 ||
      decision.candleCloseMs > nowMs || nowMs - decision.candleCloseMs > 86400000 ||
      typeof decision.strategyId !== 'string' || !/^[\w-]{1,100}$/.test(decision.strategyId) ||
      typeof decision.riskPolicyVersion !== 'string' || !decision.riskPolicyVersion.trim())
    return deny('DECISION_UNVERIFIED');
  const p=decision.protectivePlan;
  if (p?.ok !== true || p.researchOnly !== true || p.executionAllowed !== false ||
      p.symbol !== decision.symbol || p.interval !== decision.interval)
    return deny('PROTECTION_UNVERIFIED');
  return Object.freeze({status:'RESEARCH_EVIDENCE_ACCEPTED',accepted:true,
    symbol:decision.symbol,interval:decision.interval,candleCloseMs:decision.candleCloseMs,
    strategyId:decision.strategyId,riskPolicyVersion:decision.riskPolicyVersion,executionAllowed:false});
}
