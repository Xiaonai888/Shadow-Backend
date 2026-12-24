import { evaluateResearchSignal } from '../strategies/signalEngine.mjs';
import { buildResearchProtectivePlan } from '../risk/protectivePlan.mjs';
import { evaluateResearchRisk } from '../risk/riskEngine.mjs';

const wait = reason => Object.freeze({ action: 'WAIT', reason, researchOnly: true, executionAllowed: false });
/** Offline-only orchestration of the existing research signal engine; not an executor. */
export function evaluateResearchDecision({ analysis, strategyConfig, riskConfig, account, protective, controls, nowMs } = {}) {
  if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
      controls.entriesPaused !== false || controls.pendingOrder !== false ||
      controls.accountSwitchPending !== false) return wait('CONTROL_BLOCKED_OR_UNKNOWN');
  const signal = evaluateResearchSignal({ analysis, config: strategyConfig, nowMs });
  if (signal.candidate !== 'BUY_CANDIDATE' || !signal.strategyId || signal.researchOnly !== true) {
    return wait(signal.reason ?? 'NO_RESEARCH_CANDIDATE');
  }
  if (analysis?.symbol !== protective?.symbol || analysis?.interval !== protective?.interval ||
      signal.symbol !== protective.symbol || signal.interval !== protective.interval) {
    return wait('PROTECTIVE_SCOPE_MISMATCH');
  }
  const plan = buildResearchProtectivePlan(protective);
  if (!plan.ok) return wait(plan.reason);
  const risk = evaluateResearchRisk({ plan, account, config: riskConfig, nowMs });
  if (!risk.ok) return wait(risk.reason);
  return Object.freeze({ action: 'RESEARCH_CANDIDATE', reason: 'RESEARCH_PREVIEW_PASSED',
    strategyId: signal.strategyId, symbol: signal.symbol, interval: signal.interval,
    candleCloseMs: signal.candleCloseMs, strategyVersion: signal.configVersion,
    riskPolicyVersion: risk.policyVersion, protectivePlan: plan,
    researchOnly: true, executionAllowed: false });
}
