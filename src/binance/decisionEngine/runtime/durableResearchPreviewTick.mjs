import { createDurableDemoPreview } from '../../durableDemoPreview.mjs';
import { createDemoWorkerClaim } from '../../demoWorkerClaim.mjs';

const denied = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const STATUSES = new Set(['RESEARCH_CANDIDATE', 'WAIT', 'MARKET_UNAVAILABLE', 'STOPPED']);

/** Consume only the existing durable 5-minute claim; never add a scheduler. */
export function createDurableResearchPreviewTick({ client, claim, runtime, enabled = () => false,
  clock = Date.now } = {}) {
  if (typeof runtime?.preview !== 'function' || typeof enabled !== 'function' ||
      typeof clock !== 'function' ||
      (typeof claim !== 'function' && typeof client?.schema !== 'function')) {
    throw Error('INVALID_DURABLE_RESEARCH_TICK');
  }
  const claimTick = typeof claim === 'function' ? claim : createDemoWorkerClaim(client);
  let busy = false;
  let latest = null;
  const worker = createDurableDemoPreview({ claim: claimTick, clock, enabled,
    preview: async () => {
      const report = await runtime.preview();
      if (report?.status !== 'RESEARCH_REPORT_READY' || report.researchOnly !== true ||
          report.executionAllowed !== false || !Array.isArray(report.items) ||
          !Number.isSafeInteger(report.scanned) || report.scanned < 1 || report.scanned > 20 ||
          !Number.isSafeInteger(report.returned) || report.returned !== report.items.length ||
          report.returned < 1 || report.returned > 10 ||
          report.omitted !== report.scanned - report.returned ||
          !report.items.every(x => x && typeof x.symbol === 'string' && SYMBOL.test(x.symbol) &&
            STATUSES.has(x.status) && x.researchOnly === true && x.executionAllowed === false &&
            (!Object.hasOwn(x, 'reason') || (typeof x.reason === 'string' && x.reason.length <= 80)))) {
        throw Error('INVALID_RESEARCH_PREVIEW');
      }
      // Quote-bound batch reports intentionally omit reason. Preserve the old
      // durable report shape with a neutral label, never inferred trade advice.
      latest = Object.freeze({ status: 'RESEARCH_REPORT_READY', scanned: report.scanned,
        returned: report.returned, omitted: report.omitted,
        items: Object.freeze(report.items.map(x => Object.freeze({ symbol: x.symbol,
          status: x.status, reason: Object.hasOwn(x, 'reason') ? x.reason : 'RESEARCH_ONLY',
          researchOnly: true, executionAllowed: false }))),
        researchOnly: true, executionAllowed: false });
    },
  });
  return Object.freeze({
    async tick(scheduledTime) {
      if (busy) return denied('BUSY');
      if (enabled() !== true) return denied('DISABLED');
      busy = true;
      latest = null;
      try {
        const response = await worker.tick(scheduledTime);
        if (response?.status !== 'PREVIEW_COMPLETE') return denied(response?.status ?? 'PREVIEW_UNAVAILABLE');
        if (enabled() !== true) return denied('DISABLED');
        return latest ?? denied('PREVIEW_UNAVAILABLE');
      } catch { return denied('PREVIEW_UNAVAILABLE'); }
      finally { busy = false; latest = null; }
    },
  });
}
