import { createQuoteBoundBatchRuntime } from './quoteBoundBatchRuntime.mjs';
import { MarketState } from '../market/marketState.mjs';
import { createScannerDiagnosticLoader } from '../market/scannerDiagnosticLoader.mjs';
import { createScannerDiagnosticBuffer } from '../market/scannerDiagnosticBuffer.mjs';

const empty = Object.freeze([]);
const flags = Object.freeze({ researchOnly: true, executionAllowed: false });
const deny = status => Object.freeze({ status, ...flags });
const diagnostic = (status, items = empty) => Object.freeze({ status, ...flags, items });

/**
 * Trusted, on-demand Spot Testnet research entry point. Diagnostics are derived
 * from the same candle/quote reads used by the existing quote-bound pipeline.
 * No second scanner, scheduler, external publication, or execution authority.
 */
export function createQuoteBoundDiagnosticRuntime({
  scopeFor, decisionScopeFor, enabled = () => false, clock = Date.now,
  fetcher = globalThis.fetch,
} = {}) {
  if (![scopeFor, decisionScopeFor, enabled, clock, fetcher].every(f => typeof f === 'function'))
    throw Error('INVALID_DIAGNOSTIC_RUNTIME');

  const active = () => { try { return enabled() === true; } catch { return false; } };
  const buffer = createScannerDiagnosticBuffer();
  const guardedFetch = async (url, options) => {
    if (!active()) throw Error('RESEARCH_STOPPED');
    const response = await fetcher(url, options);
    if (!active()) throw Error('RESEARCH_STOPPED');
    return response;
  };
  const dataFor = createScannerDiagnosticLoader({
    enabled: active, clock, fetcher: guardedFetch,
    record: item => buffer.record(item),
  });

  // Keep one runtime for the entire lifetime, preserving its scanner cooldown.
  const runtime = createQuoteBoundBatchRuntime({
    scopeFor, decisionScopeFor, enabled: active, clock,
    dataFor, marketFor: config => new MarketState(config),
  });
  let busy = false;
  let latest = diagnostic('NOT_RUN');
  function invalidate(status) {
    latest = diagnostic(status);
    return latest;
  }

  return Object.freeze({
    async preview() {
      if (!active()) {
        invalidate('DISABLED');
        return deny('DISABLED');
      }
      if (busy) return deny('BUSY');
      busy = true;
      buffer.clear();
      invalidate('BUSY');
      try {
        const report = await runtime.preview();
        if (!active()) {
          invalidate('DISABLED');
          return deny('DISABLED');
        }
        // Only publish observations from a completed, validated report.
        // A blocked, failed, or throttled run cannot expose previous symbols.
        if (report.status === 'RESEARCH_REPORT_READY') {
          const observed = new Set(report.items.map(item => item.symbol));
          const items = Object.freeze(buffer.snapshot().filter(item => observed.has(item.symbol)));
          latest = diagnostic('DIAGNOSTICS_READY', items);
        } else {
          invalidate(report.status);
        }
        return report;
      } catch {
        invalidate('PREVIEW_UNAVAILABLE');
        return deny('PREVIEW_UNAVAILABLE');
      } finally {
        buffer.clear();
        busy = false;
      }
    },
    diagnostics() {
      if (!active()) return invalidate('DISABLED');
      return busy ? diagnostic('BUSY') : latest;
    },
  });
}
