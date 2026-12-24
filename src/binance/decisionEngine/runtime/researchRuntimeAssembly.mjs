import { createMarketScanner } from './marketScanner.mjs';
import { createResearchScanPreviewBridge } from './researchScanPreviewBridge.mjs';

/**
 * An explicit on-demand wiring seam for existing market and strategy adapters.
 * Inject the existing MarketState constructor, scanResearchSignal and testnet
 * createMarketDataAdapter().load from trusted backend code only.
 * No scheduler, order intent, SQL, retry, or execution authority exists here.
 */
export function createResearchRuntimeAssembly({ dataFor, marketFor, researchFor, scopeFor,
  enabled = () => false, clock = Date.now } = {}) {
  if (typeof dataFor?.load !== 'function' || typeof marketFor !== 'function' ||
      typeof researchFor !== 'function' || typeof scopeFor !== 'function' ||
      typeof enabled !== 'function' || typeof clock !== 'function') {
    throw Error('INVALID_RESEARCH_ASSEMBLY');
  }
  const scanner = createMarketScanner({ dataFor, marketFor, researchFor, enabled, clock });
  const bridge = createResearchScanPreviewBridge({ scanner, scopeFor, enabled });
  return Object.freeze({ preview: () => bridge.preview() });
}
