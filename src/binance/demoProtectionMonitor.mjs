import { parseDecimal } from './decisionEngine/core/decimal.mjs';
import { normalizeDemoProtectionScope } from './demoProtectionDurableReader.mjs';
const deny = status => Object.freeze({status, researchOnly:true, executionAllowed:false});
const PRICE = /^(?:0|[1-9]\d{0,15})(?:\.\d{1,16})?$/;
const time = n => Number.isSafeInteger(n) && n >= 0;

/** Explicit one-shot monitoring preview. No timers, retries, reservation or submission.
 * Wire only to the backend reader and createDemoMarketData, never HTTP quote fields.
 * Testnet bookTicker is a server receipt, NOT a verified exchange event.
 */
export function createDemoProtectionMonitor({reader, quoteFor, enabled = () => false, clock = Date.now} = {}) {
  if (typeof reader?.read !== 'function' || typeof quoteFor !== 'function' ||
      typeof enabled !== 'function' || typeof clock !== 'function') throw Error('INVALID_MONITOR');
  let busy = false;
  return Object.freeze({async inspect(input) {
    let scope;
    try { scope = normalizeDemoProtectionScope(input); } catch { return deny('INVALID_SCOPE'); }
    if (busy) return deny('BUSY');
    busy = true;
    try {
      if (enabled() !== true) return deny('DISABLED');
      const state = await reader.read(scope);
      if (enabled() !== true) return deny('DISABLED');
      if (state?.researchOnly !== true || state.executionAllowed !== false) return deny('SNAPSHOT_UNAVAILABLE');
      if (state.status !== 'ARMED_SNAPSHOT') {
        const safe = ['NOT_FOUND','ENTRY_PENDING','NOT_BOUND','BINDING_MISMATCH','REARM_REQUIRED',
          'CONTROL_BLOCKED','EXIT_PENDING','EXIT_FINALIZED','EXIT_RECONCILIATION_REQUIRED','SNAPSHOT_STALE'];
        return deny(safe.includes(state.status) ? state.status : 'SNAPSHOT_UNAVAILABLE');
      }
      const start = clock();
      if (state.accountId !== scope.accountId || state.reservationId !== scope.reservationId ||
          state.symbol !== scope.symbol || !time(start) || !time(state.at) ||
          state.at > start || start - state.at > 5000) return deny('SNAPSHOT_STALE');
      const quote = await quoteFor(scope.symbol);
      if (enabled() !== true) return deny('DISABLED');
      const now = clock();
      if (!time(now) || now < start || now - state.at > 5000) return deny('SNAPSHOT_STALE');
      if (quote?.symbol !== scope.symbol || quote.quoteSource !== 'TESTNET_BOOK_TICKER' ||
          quote.quoteTimestampBasis !== 'SERVER_RECEIVE' || !time(quote.quoteRequestedAt) ||
          !time(quote.quoteReceivedAt) || quote.at !== quote.quoteReceivedAt ||
          quote.quoteRequestedAt < start || quote.quoteReceivedAt < quote.quoteRequestedAt ||
          quote.quoteReceivedAt - quote.quoteRequestedAt > 2000 ||
          quote.quoteReceivedAt > now || now - quote.quoteReceivedAt > 2000 ||
          typeof quote.bid !== 'string' || !PRICE.test(quote.bid) ||
          typeof quote.ask !== 'string' || !PRICE.test(quote.ask)) return deny('QUOTE_UNAVAILABLE');
      const bid = parseDecimal(quote.bid), ask = parseDecimal(quote.ask);
      const entry = parseDecimal(state.entryPrice), stop = parseDecimal(state.stopPrice),
        take = parseDecimal(state.takeProfitPrice), quantity = parseDecimal(state.quantity);
      if (bid <= 0n || ask < bid || stop <= 0n || entry <= stop || take <= entry || quantity <= 0n)
        return deny('QUOTE_UNAVAILABLE');
      const status = bid <= stop ? 'STOP_LOSS_RECEIPT_PREVIEW' :
        bid >= take ? 'TAKE_PROFIT_RECEIPT_PREVIEW' : 'HOLD_RECEIPT_PREVIEW';
      return Object.freeze({...deny(status), ...scope, bid:quote.bid, stopPrice:state.stopPrice,
        takeProfitPrice:state.takeProfitPrice, quantity:state.quantity, snapshotAt:state.at,
        quoteReceivedAt:quote.quoteReceivedAt, exchangeEventVerified:false,
        quoteTimestampBasis:'SERVER_RECEIVE'});
    } catch { return deny('MONITOR_UNAVAILABLE'); }
    finally { busy = false; }
  }});
}
