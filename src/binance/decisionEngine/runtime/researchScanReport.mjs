/** Bounded, fail-closed, research-only summary of the existing MarketScanner output. */
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const STATUS = new Set(['RESEARCH_CANDIDATE', 'WAIT', 'MARKET_UNAVAILABLE', 'STOPPED']);
const NON_SUCCESS = new Set(['DISABLED', 'CONTROL_BLOCKED', 'INVALID_SCAN_REQUEST', 'CLOCK_INVALID', 'BUSY', 'CLOCK_REGRESSED', 'THROTTLED', 'SCAN_UNAVAILABLE']);
const deny = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/** Never turn a research candidate into a sell/buy instruction. Default 10 report rows. */
export function summarizeResearchScan({ scan, symbols, maxItems = 10 } = {}) {
  if (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems > 10 ||
      !Array.isArray(symbols) || symbols.length < 1 || symbols.length > 20 ||
      !symbols.every(s => typeof s === 'string' && SYMBOL.test(s)) ||
      new Set(symbols).size !== symbols.length) return deny('INVALID_REPORT_SCOPE');
  if (!scan || scan.researchOnly !== true || scan.executionAllowed !== false || typeof scan.status !== 'string') {
    return deny('INVALID_SCAN_RESULT');
  }
  if (NON_SUCCESS.has(scan.status)) return deny(scan.status);
  if (scan.status !== 'SCAN_COMPLETE' || !Array.isArray(scan.items) ||
      scan.items.length < 1 || scan.items.length > symbols.length ||
      scan.scanned !== scan.items.length) return deny('INVALID_SCAN_RESULT');
  let seenStopped = false;
  const items = [];
  for (let i = 0; i < scan.items.length; i++) {
    const entry = scan.items[i];
    if (!entry || entry.symbol !== symbols[i] || !STATUS.has(entry.status) ||
        entry.researchOnly !== true || entry.executionAllowed !== false ||
        seenStopped ||
        (entry.status === 'RESEARCH_CANDIDATE' &&
         (!Number.isSafeInteger(entry.candleCloseMs) || entry.candleCloseMs < 0 ||
          !['5m', '15m', '1h', '4h'].includes(entry.interval)))) {
      return deny('INVALID_SCAN_RESULT');
    }
    if (entry.status === 'STOPPED') seenStopped = true;
    if (i < maxItems) items.push(Object.freeze({
      symbol: entry.symbol,
      status: entry.status,
      reason: typeof entry.reason === 'string' ? entry.reason.slice(0, 80) : 'RESEARCH_ONLY',
      researchOnly: true,
      executionAllowed: false,
    }));
  }
  return Object.freeze({
    status: 'RESEARCH_REPORT_READY',
    scanned: scan.items.length,
    returned: items.length,
    omitted: scan.items.length - items.length,
    items: Object.freeze(items),
    researchOnly: true,
    executionAllowed: false,
  });
}
