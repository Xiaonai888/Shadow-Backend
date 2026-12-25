import { normalizeResearchAccountId, normalizeResearchAccountSnapshot, isResearchObservationFresh } from './researchAccountSnapshot.mjs';
import { normalizeResearchBatchScope } from './researchBatchScope.mjs';
import { validateResearchDecisionScope } from './researchDecisionScope.mjs';
import { validateRiskConfig } from '../risk/riskConfig.mjs';
import { validateStrategyConfig } from '../strategies/strategyConfig.mjs';
import { buildResearchProtectivePlan } from '../risk/protectivePlan.mjs';

/**
 * Build immutable batch and per-symbol scope from ONE trusted account-wide
 * observation. Caller supplies current aggregate account numbers and explicit
 * research policy/geometry. Never use browser inputs or default risk settings.
 */
export function prepareResearchBatch({ expectedAccountId, source, nowMs } = {}) {
  const accountId = normalizeResearchAccountId(expectedAccountId);
  if (normalizeResearchAccountId(source?.accountId) !== accountId ||
      !isResearchObservationFresh(source.controlsAt, nowMs)) throw Error('BATCH_SCOPE_UNVERIFIED');
  const normalized = normalizeResearchBatchScope(source.batch);
  const account = normalizeResearchAccountSnapshot({ accountId, account: source.account, nowMs });
  const { version, maxPositions, maxPositionFraction, maxExposureFraction,
    maxLossFraction, maxDailyLossFraction, minRewardRisk, scope } = source.riskConfig ?? {};
  const riskConfig = Object.freeze({ version, scope, maxPositions, maxPositionFraction,
    maxExposureFraction, maxLossFraction, maxDailyLossFraction, minRewardRisk });
  validateRiskConfig(riskConfig);
  const { maxAgeMs, maxSpreadBps, trendGapPercent, highAtrPercent } = normalized.marketConfig;
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 1 || maxAgeMs > 15000 ||
      !Number.isFinite(maxSpreadBps) || maxSpreadBps < 0 ||
      !Number.isFinite(trendGapPercent) || trendGapPercent <= 0 ||
      !Number.isFinite(highAtrPercent) || highAtrPercent <= 0) throw Error('MARKET_POLICY_INVALID');
  const marketConfig = Object.freeze({ maxAgeMs, maxSpreadBps, trendGapPercent, highAtrPercent });
  const { version: strategyVersion, maxSignalAgeMs, minRsi, maxRsi, minRoc, minRelativeVolume } = normalized.strategyConfig;
  const strategyConfig = Object.freeze({ version: strategyVersion, maxSignalAgeMs, minRsi, maxRsi, minRoc, minRelativeVolume });
  validateStrategyConfig(strategyConfig);
  const controls = Object.freeze({ mode: normalized.controls.mode, manualStop: normalized.controls.manualStop,
    entriesPaused: normalized.controls.entriesPaused, pendingOrder: normalized.controls.pendingOrder,
    accountSwitchPending: normalized.controls.accountSwitchPending });
  const symbols = Object.freeze([...normalized.symbols]), interval = normalized.interval;
  const batch = Object.freeze({ symbols, interval, controls, marketConfig, strategyConfig });
  if (!Array.isArray(source.protectivePlans) || source.protectivePlans.length !== symbols.length)
    throw Error('PROTECTIVE_SCOPE_INCOMPLETE');
  const scopes = new Map();
  for (const p of source.protectivePlans) {
    if (!symbols.includes(p?.symbol) || p.interval !== interval || scopes.has(p.symbol))
      throw Error('PROTECTIVE_SCOPE_MISMATCH');
    const protective = Object.freeze({ symbol: p.symbol, interval, quantity: p.quantity,
      entryPrice: p.entryPrice, stopPrice: p.stopPrice, takeProfitPrice: p.takeProfitPrice,
      feeBps: p.feeBps, slippageBps: p.slippageBps });
    if (!buildResearchProtectivePlan(protective).ok) throw Error('PROTECTIVE_INPUT_INVALID');
    const decisionScope = Object.freeze({ accountId, account: Object.freeze({ ...account, symbol: p.symbol }),
      controls, riskConfig, protective });
    if (!validateResearchDecisionScope({ symbol: p.symbol, interval, nowMs, scope: decisionScope }).ok)
      throw Error('DECISION_SCOPE_INVALID');
    scopes.set(p.symbol, decisionScope);
  }
  const controlsAt = source.controlsAt;
  const isFresh = time => Number.isSafeInteger(time) && time >= nowMs &&
    isResearchObservationFresh(account.at, time) && isResearchObservationFresh(controlsAt, time);
  return Object.freeze({ accountId, batch, isFresh,
    decisionScopeFor(request) {
      if (request?.interval !== interval || !isFresh(request.nowMs)) return null;
      return scopes.get(request.symbol) ?? null;
    },
    researchOnly: true, executionAllowed: false });
}
