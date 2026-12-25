import { bindResearchProtectiveInput } from '../risk/quoteBoundProtectiveInput.mjs';
import { verifyDecisionEvidence } from './decisionEvidenceGate.mjs';
import { verifyRiskEvidence } from './riskEvidenceGate.mjs';
import { runtimePreview } from '../runtime/runtimePreview.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deny = status => Object.freeze({ accepted: false, status, researchOnly: true, executionAllowed: false });

/** Verify one in-memory research decision against its original server snapshot.
 * This is not an exchange-event check, reservation, protective arm or approval.
 */
export function auditQuoteBoundDecision({ snapshot, decision, protective, accountId,
  account, controls, riskConfig, strategyConfig, nowMs } = {}) {
  try {
    if (snapshot?.ok !== true || snapshot.nowMs !== nowMs ||
        typeof accountId !== 'string' || !UUID.test(accountId) ||
        typeof account?.accountId !== 'string' || account.accountId.toLowerCase() !== accountId.toLowerCase())
      return deny('ACCOUNT_OR_SNAPSHOT_MISMATCH');

    const decisionCheck = verifyDecisionEvidence({ decision, controls, account, nowMs });
    if (!decisionCheck.accepted) return deny(decisionCheck.status);
    if (decision.symbol !== snapshot.symbol || decision.interval !== snapshot.interval ||
        decision.candleCloseMs !== snapshot.candleCloseMs ||
        decision.strategyVersion !== strategyConfig?.version ||
        decision.riskPolicyVersion !== riskConfig?.version)
      return deny('DECISION_SNAPSHOT_MISMATCH');

    // Recompute exact geometry and fees. The risk gate alone consumes plan
    // totals, so never let an externally supplied total replace these values.
    const bound = bindResearchProtectiveInput({ snapshot, protective });
    if (!bound.ok) return deny(bound.status);
    const expectedKeys = Object.keys(bound.plan);
    const actual = decision.protectivePlan;
    if (Object.keys(actual).length !== expectedKeys.length ||
        expectedKeys.some(key => !Object.hasOwn(actual, key) || actual[key] !== bound.plan[key]))
      return deny('PROTECTIVE_PLAN_MISMATCH');

    const risk = verifyRiskEvidence({ plan: bound.plan, account, config: riskConfig, controls, nowMs });
    if (!risk.accepted) return deny(risk.status);
    if (risk.policyVersion !== decision.riskPolicyVersion) return deny('POLICY_VERSION_MISMATCH');
    const preview = runtimePreview({ decision, accountId, nowMs });
    if (preview.status !== 'PROTECTION_NOT_ARMED' || preview.executionAllowed !== false || !preview.decisionId)
      return deny('PREVIEW_SCOPE_UNVERIFIED');

    return Object.freeze({ accepted: true, status: 'QUOTE_BOUND_RESEARCH_VERIFIED',
      decisionId: preview.decisionId, symbol: decision.symbol, interval: decision.interval,
      candleCloseMs: decision.candleCloseMs, strategyVersion: decision.strategyVersion,
      riskPolicyVersion: risk.policyVersion, exchangeEventVerified: false,
      researchOnly: true, executionAllowed: false });
  } catch {
    return deny('DECISION_AUDIT_INVALID');
  }
}
