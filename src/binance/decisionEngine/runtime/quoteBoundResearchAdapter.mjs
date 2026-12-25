import { captureResearchMarketSnapshot } from './researchMarketSnapshot.mjs';
import { validateResearchDecisionScope } from './researchDecisionScope.mjs';
import { bindResearchProtectiveInput } from '../risk/quoteBoundProtectiveInput.mjs';
import { analyzeMarket } from '../intelligence/marketIntelligence.mjs';
import { evaluateResearchDecision } from '../core/decisionPipeline.mjs';
import { auditQuoteBoundDecision } from '../verification/quoteBoundDecisionAudit.mjs';

const deny = (symbol, interval, reason) => Object.freeze({
  symbol, interval, candidate: null, strategyId: null, candleCloseMs: null,
  reason, researchOnly: true, executionAllowed: false,
});

/**
 * Optional, default-disabled callback for the existing market scanner.
 * scopeFor must synchronously return preloaded trusted server data for one
 * account: accountId, account (including accountId), controls, protective,
 * riskConfig. The quote and closed candle timestamp are from the same snapshot.
 * Never connect this callback directly to an HTTP body or an order executor.
 */
export function createQuoteBoundResearchAdapter({ scopeFor, enabled = () => false } = {}) {
  if (typeof scopeFor !== 'function' || typeof enabled !== 'function') throw Error('INVALID_RESEARCH_ADAPTER');
  return Object.freeze(function researchFor({ market, symbol, interval, nowMs, marketConfig, strategyConfig } = {}) {
    const block = reason => deny(symbol, interval, reason);
    try { if (enabled() !== true) return block('DISABLED'); }
    catch { return block('DISABLED'); }
    try {
      const snapshot = captureResearchMarketSnapshot({ market, symbol, interval, nowMs, marketConfig });
      if (!snapshot.ok) return block(snapshot.status);
      if (enabled() !== true) return block('STOPPED');
      const scope = scopeFor(Object.freeze({ symbol, interval, nowMs, quote: snapshot.quote,
        quoteTimestampBasis: snapshot.quoteTimestampBasis, candleCloseMs: snapshot.candleCloseMs }));
      if (scope && typeof scope.then === 'function') {
        // Disallow asynchronous providers, including already-rejected native promises.
        if (scope instanceof Promise) scope.catch(() => {});
        return block('ASYNC_SCOPE_FORBIDDEN');
      }
      if (enabled() !== true) return block('STOPPED');
      const checked = validateResearchDecisionScope({ symbol, interval, nowMs, scope });
      if (!checked.ok) return block(checked.status);

      // Copy preloaded primitives before running the synchronous decision pipeline.
      const { accountId } = scope;
      const account = Object.freeze({ ...checked.account });
      const riskConfig = Object.freeze({ ...checked.riskConfig });
      const controls = Object.freeze({ ...checked.controls });
      const strategy = Object.freeze({ ...strategyConfig });
      const bound = bindResearchProtectiveInput({ snapshot, protective: checked.protective });
      if (!bound.ok) return block(bound.status);
      const analysis = analyzeMarket({ market: snapshot.analysisMarket, symbol, interval, nowMs, config: marketConfig });
      if (analysis.status !== 'ANALYZED' || analysis.features?.closeMs !== snapshot.candleCloseMs)
        return block(analysis.reason ?? 'ANALYSIS_UNAVAILABLE');

      if (enabled() !== true) return block('STOPPED');
      const decision = evaluateResearchDecision({ analysis, strategyConfig: strategy, riskConfig,
        account, protective: bound.input, controls, nowMs });
      if (decision.action !== 'RESEARCH_CANDIDATE') return block(decision.reason ?? 'WAIT');
      const audit = auditQuoteBoundDecision({ snapshot, decision, protective: bound.input, accountId,
        account, controls, riskConfig, strategyConfig: strategy, nowMs });
      if (!audit.accepted) return block(audit.status);
      if (enabled() !== true) return block('STOPPED');

      return Object.freeze({ symbol, interval, candidate: 'BUY_CANDIDATE',
        strategyId: decision.strategyId, candleCloseMs: audit.candleCloseMs,
        decisionId: audit.decisionId, reason: 'QUOTE_BOUND_RESEARCH_VERIFIED',
        exchangeEventVerified: false, researchOnly: true, executionAllowed: false });
    } catch { return block('RESEARCH_UNAVAILABLE'); }
  });
}
