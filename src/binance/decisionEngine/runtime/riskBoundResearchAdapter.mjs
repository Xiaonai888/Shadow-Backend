import { validateResearchDecisionScope } from './researchDecisionScope.mjs';

const deny = (symbol, interval, reason) => Object.freeze({
  symbol, interval, candidate: null, strategyId: null, candleCloseMs: null,
  reason, researchOnly: true, executionAllowed: false,
});
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;

/**
 * Callback matching EXISTING createMarketScanner({ researchFor }) signature.
 * The hosting backend supplies existing analyzeMarket and evaluateResearchDecision
 * functions and a preloaded synchronous scopeFor; no new strategy, scanner,
 * scheduler, SQL, retry, order submission, or approval path is introduced.
 * NEVER use outputs as execution authorization, including BUY_CANDIDATE.
 */
export function createRiskBoundResearchAdapter({ analyzeMarket, evaluateResearchDecision,
  scopeFor, enabled = () => false } = {}) {
  if (![analyzeMarket, evaluateResearchDecision, scopeFor, enabled].every(f => typeof f === 'function')) {
    throw Error('INVALID_DECISION_ADAPTER');
  }
  return Object.freeze(function researchFor({ market, symbol, interval, nowMs,
    marketConfig, strategyConfig } = {}) {
    const block = reason => deny(symbol, interval, reason);
    try { if (enabled() !== true) return block('DISABLED'); }
    catch { return block('DISABLED'); }
    if (typeof symbol !== 'string' || !SYMBOL.test(symbol) ||
        !market || typeof market !== 'object' ||
        !marketConfig || typeof marketConfig !== 'object' ||
        !strategyConfig || typeof strategyConfig !== 'object' ||
        !Number.isSafeInteger(nowMs) || nowMs < 0) return block('RESEARCH_INPUT_INVALID');
    try {
      // scopeFor MUST return in-memory, backend-trusted snapshots, never a Promise.
      const scope = scopeFor({ symbol, interval, nowMs });
      if (scope && typeof scope.then === 'function') return block('ASYNC_SCOPE_FORBIDDEN');
      const checked = validateResearchDecisionScope({ symbol, interval, nowMs, scope });
      if (!checked.ok) return block(checked.status);
      const analysis = analyzeMarket({ market, symbol, interval, nowMs, config: marketConfig });
      if (analysis && typeof analysis.then === 'function') return block('ASYNC_ANALYSIS_FORBIDDEN');
      if (!analysis || analysis.symbol !== symbol || analysis.interval !== interval ||
          analysis.executionAllowed === true || analysis.researchOnly === false ||
          !Number.isSafeInteger(analysis.nowMs) || analysis.nowMs > nowMs ||
          nowMs - analysis.nowMs > 15000) return block('ANALYSIS_UNVERIFIED');
      if (enabled() !== true) return block('STOPPED');
      // Existing single engine performs strategy, protective costs, and capital risk.
      const decision = evaluateResearchDecision({
        analysis, strategyConfig, riskConfig: checked.riskConfig,
        account: checked.account, protective: checked.protective,
        controls: checked.controls, nowMs,
      });
      if (decision && typeof decision.then === 'function') return block('ASYNC_DECISION_FORBIDDEN');
      if (!decision || decision.researchOnly !== true || decision.executionAllowed !== false ||
          !['WAIT', 'RESEARCH_CANDIDATE'].includes(decision.action)) return block('DECISION_UNVERIFIED');
      if (enabled() !== true) return block('STOPPED');
      if (decision.action !== 'RESEARCH_CANDIDATE') return block(
        typeof decision.reason === 'string' ? decision.reason.slice(0, 80) : 'WAIT');
      if (decision.symbol !== symbol || decision.interval !== interval ||
          !Number.isSafeInteger(decision.candleCloseMs) || decision.candleCloseMs < 0 ||
          typeof decision.strategyId !== 'string' || !/^[\w-]{1,100}$/.test(decision.strategyId) ||
          decision.protectivePlan?.researchOnly !== true ||
          decision.protectivePlan?.executionAllowed !== false ||
          decision.protectivePlan?.ok !== true) return block('DECISION_SCOPE_MISMATCH');
      return Object.freeze({ symbol, interval, candidate: 'BUY_CANDIDATE',
        strategyId: decision.strategyId, candleCloseMs: decision.candleCloseMs,
        reason: 'RISK_RESEARCH_PASSED', researchOnly: true, executionAllowed: false });
    } catch {
      return block('RESEARCH_UNAVAILABLE');
    }
  });
}
