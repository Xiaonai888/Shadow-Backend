import { summarizeResearchScan } from './researchScanReport.mjs';

const deny = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;

/**
 * A server-only, on-demand preview callback for the EXISTING durableDemoPreview.
 * This module does not claim a tick, schedule work, log reports, execute trades,
 * change risk controls, or expose an HTTP route. All config is trusted backend data.
 */
export function createResearchScanPreviewBridge({ scanner, scopeFor, enabled = () => false } = {}) {
  if (typeof scanner?.scan !== 'function' || typeof scopeFor !== 'function' ||
      typeof enabled !== 'function') throw Error('INVALID_PREVIEW_DEPENDENCIES');
  return Object.freeze({
    async preview() {
      if (enabled() !== true) return deny('DISABLED');
      try {
        const scope = await scopeFor();
        if (enabled() !== true) return deny('DISABLED');
        if (!scope || !Array.isArray(scope.symbols) || scope.symbols.length < 1 ||
            scope.symbols.length > 20 || !scope.symbols.every(s => typeof s === 'string' && SYMBOL.test(s)) ||
            new Set(scope.symbols).size !== scope.symbols.length ||
            !['5m', '15m', '1h', '4h'].includes(scope.interval) ||
            !scope.marketConfig || typeof scope.marketConfig !== 'object' ||
            !scope.strategyConfig || typeof scope.strategyConfig !== 'object' ||
            scope.controls?.mode !== 'SPOT_DEMO' ||
            scope.controls.manualStop !== false ||
            scope.controls.entriesPaused !== false ||
            scope.controls.pendingOrder !== false ||
            scope.controls.accountSwitchPending !== false) return deny('PREVIEW_SCOPE_BLOCKED');
        const { symbols, interval, marketConfig, strategyConfig, controls } = scope;
        const scan = await scanner.scan({ symbols, interval, marketConfig, strategyConfig, controls });
        return summarizeResearchScan({ scan, symbols, maxItems: 10 });
      } catch {
        return deny('PREVIEW_UNAVAILABLE');
      }
    },
  });
}
