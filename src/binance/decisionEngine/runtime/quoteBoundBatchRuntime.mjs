import { createResearchRuntimeAssembly } from './researchRuntimeAssembly.mjs';
import { createQuoteBoundResearchAdapter } from './quoteBoundResearchAdapter.mjs';
import { normalizeResearchBatchScope } from './researchBatchScope.mjs';
import { sanitizeResearchBatchReport } from './researchBatchReport.mjs';
import { createMarketDataAdapter } from '../market/marketDataAdapter.mjs';
import { MarketState } from '../market/marketState.mjs';

const deny = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/**
 * Backend-only, on-demand Spot Testnet research composition.
 * scopeFor and decisionScopeFor must be trusted server providers. No HTTP
 * route, scheduler, storage, credentials or order executor is created here.
 * The existing injected data/market pair remains supported for isolated callers.
 */
export function createQuoteBoundBatchRuntime({ dataFor, marketFor,
  scopeFor, decisionScopeFor, enabled = () => false, clock = Date.now,
  fetcher = globalThis.fetch } = {}) {
  if (![scopeFor, decisionScopeFor, enabled, clock].every(f => typeof f === 'function'))
    throw Error('INVALID_RUNTIME');
  const active = () => { try { return enabled() === true; } catch { return false; } };

  // A caller either supplies both existing adapters or uses the concrete
  // Spot Testnet path. Never combine a partial custom pair with live defaults.
  if (dataFor === undefined && marketFor === undefined) {
    if (typeof fetcher !== 'function') throw Error('INVALID_MARKET_ADAPTER');
    const guardedFetch = async (url, options) => {
      // A stop while klines are pending must not launch another network read.
      if (!active()) throw Error('RESEARCH_STOPPED');
      const response = await fetcher(url, options);
      if (!active()) throw Error('RESEARCH_STOPPED');
      return response;
    };
    dataFor = createMarketDataAdapter({ fetcher: guardedFetch, clock });
    marketFor = config => new MarketState(config);
  } else if (typeof dataFor?.load !== 'function' || typeof marketFor !== 'function') {
    throw Error('INVALID_RESEARCH_ASSEMBLY');
  }
  const researchFor = createQuoteBoundResearchAdapter({ scopeFor: decisionScopeFor, enabled: active });
  const runtime = createResearchRuntimeAssembly({
    dataFor, marketFor, researchFor, enabled: active, clock,
    scopeFor: async () => normalizeResearchBatchScope(await scopeFor()),
  });
  let busy = false;
  return Object.freeze({
    async preview() {
      if (!active()) return deny('DISABLED');
      if (busy) return deny('BUSY');
      busy = true;
      try {
        const report = await runtime.preview();
        return active() ? sanitizeResearchBatchReport(report) : deny('DISABLED');
      } catch { return deny('PREVIEW_UNAVAILABLE'); }
      finally { busy = false; }
    },
  });
}
