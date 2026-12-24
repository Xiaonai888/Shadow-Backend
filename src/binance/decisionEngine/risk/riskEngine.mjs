import { parseDecimal } from '../core/decimal.mjs';
import { validateRiskConfig } from './riskConfig.mjs';
import { checkCapital } from './capitalLimits.mjs';

const reject = reason => Object.freeze({ ok: false, reason, researchOnly: true, executionAllowed: false });
/** Check a hypothetical candidate against a supplied versioned Spot Demo policy and fresh snapshot. */
export function evaluateResearchRisk({ plan, account, config, nowMs }) {
  try {
    if (plan?.ok !== true || plan.researchOnly !== true || plan.executionAllowed !== false) {
      return reject('PROTECTIVE_PLAN_REQUIRED');
    }
    if (account?.mode !== 'SPOT_DEMO' || account.symbol !== plan.symbol) return reject('ACCOUNT_SCOPE_MISMATCH');
    if (!Number.isSafeInteger(nowMs) || !Number.isSafeInteger(account.at) ||
        account.at > nowMs || nowMs - account.at > 15000) return reject('ACCOUNT_SNAPSHOT_STALE');
    const validated = validateRiskConfig(config);
    const cost = parseDecimal(plan.entryCapital);
    const loss = parseDecimal(plan.estimatedLoss);
    const reward = parseDecimal(plan.estimatedReward);
    if (cost <= 0n || loss <= 0n || reward <= 0n) return reject('NET_REWARD_INSUFFICIENT');
    if (reward * parseDecimal('1') < loss * validated.minRewardRisk) return reject('REWARD_RISK_TOO_LOW');
    const capitalReason = checkCapital({ account, config: validated, cost, loss });
    if (capitalReason) return reject(capitalReason);
    return Object.freeze({ ok: true, reason: 'RISK_PREVIEW_PASSED',
      policyVersion: validated.version, researchOnly: true, executionAllowed: false });
  } catch {
    return reject('RISK_INPUT_INVALID');
  }
}
