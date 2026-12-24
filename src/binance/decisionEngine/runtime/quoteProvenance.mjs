// Batch 115: pure quote provenance validator, not an exchange feed or order permit.
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,16})?$/;
const SCALE = 10n ** 16n;
function units(s) {
  if (typeof s !== 'string' || !DECIMAL.test(s)) throw Error('INVALID_PRICE');
  const [whole, fraction = ''] = s.split('.');
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(16, '0'));
}
const deny = (status) => Object.freeze({ status, exchangeEventVerified: false, executionAllowed: false });
/**
 * Only an exchange-origin event timestamp is acceptable as exchange event evidence.
 * A server receipt interval can be audited, but cannot establish exchange freshness.
 * This function never fetches, persists, reserves, or submits an order.
 */
export function assessExchangeQuote({ quote, symbol, nowMs, maxAgeMs = 1500, maxFutureMs = 0 } = {}) {
  if (!SYMBOL.test(symbol ?? '') || quote?.symbol !== symbol) return deny('INVALID_SCOPE');
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(maxAgeMs) ||
      maxAgeMs < 1 || maxAgeMs > 15_000 || !Number.isSafeInteger(maxFutureMs) ||
      maxFutureMs < 0 || maxFutureMs > 1000) return deny('INVALID_CLOCK_POLICY');
  try {
    if (units(quote.bid) <= 0n || units(quote.ask) < units(quote.bid)) return deny('INVALID_SPREAD');
  } catch { return deny('INVALID_PRICE'); }
  if (quote?.quoteSource === 'TESTNET_BOOK_TICKER' || quote?.quoteTimestampBasis === 'SERVER_RECEIVE') {
    return deny('SERVER_RECEIPT_NOT_EXCHANGE_EVENT');
  }
  if (quote?.quoteTimestampBasis !== 'EXCHANGE_EVENT' || quote?.exchangeEventVerified !== true ||
      quote?.quoteSource !== 'TESTNET_EXCHANGE_EVENT') return deny('UNVERIFIED_EXCHANGE_EVENT');
  if (!Number.isSafeInteger(quote.eventMs) || quote.eventMs <= 0) return deny('INVALID_EXCHANGE_TIME');
  const ageMs = nowMs - quote.eventMs;
  if (ageMs < -maxFutureMs) return deny('EXCHANGE_TIME_IN_FUTURE');
  if (ageMs >= maxAgeMs) return deny('STALE_EXCHANGE_EVENT');
  // Pure check: even a valid event cannot authorize execution by itself.
  return Object.freeze({ status: 'EXCHANGE_EVENT_FRESHNESS_CONFIRMED', exchangeEventVerified: true,
    ageMs, symbol, executionAllowed: false });
}
