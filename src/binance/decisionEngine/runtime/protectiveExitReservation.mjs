import { orderIntent } from '../../orderIntent.mjs';
import { parseDecimal } from '../core/decimal.mjs';

const ID = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,15})(?:\.\d{1,16})?$/;
const reject = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/**
 * Backend-only protective reservation. No submission, retries or schedule.
 * The only quote sent to SQL comes from a trusted SERVER-INJECTED testnet
 * adapter, never observedBid/quoteEventMs supplied with an input object.
 * bookTicker has no exchange event timestamp: this proves only the bounded
 * HTTPS read interval. An independent execution review is still mandatory.
 */
export function createProtectiveExitReservation(client, { quoteFor, clock = Date.now } = {}) {
  if (typeof client?.schema !== 'function') throw Error('EXIT_RESERVATION_CLIENT_REQUIRED');
  // No quote reader means FAIL CLOSED. Do not create a fallback reader here.
  if (quoteFor !== undefined && typeof quoteFor !== 'function') throw Error('INVALID_QUOTE_READER');
  if (typeof clock !== 'function') throw Error('INVALID_QUOTE_CLOCK');
  let busy = false;
  return Object.freeze({
    async reserve({ accountId, entryReservationId, symbol, decisionId, quantity,
      trigger, preview, controls } = {}) {
      if (busy) return reject('EXIT_RESERVATION_BUSY');
      busy = true;
      try {
        if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
            controls.pendingOrder !== false || controls.accountSwitchPending !== false ||
            controls.entriesPaused !== false) return reject('CONTROL_BLOCKED');
        if (!ID.test(entryReservationId ?? '') || !SYMBOL.test(symbol ?? '') ||
            !['STOP_LOSS', 'TAKE_PROFIT'].includes(trigger) ||
            typeof quantity !== 'string' || !DECIMAL.test(quantity) ||
            parseDecimal(quantity) <= 0n) return reject('INVALID_SCOPE');
        const status = trigger === 'STOP_LOSS' ? 'STOP_LOSS_PREVIEW' : 'TAKE_PROFIT_PREVIEW';
        if (preview?.status !== status || preview.researchOnly !== true ||
            preview.executionAllowed !== false) return reject('PREVIEW_MISMATCH');
        const intent = orderIntent({ accountId, decisionId, symbol, side: 'SELL', quantity });
        if (intent.id === entryReservationId) return reject('IDENTITY_CONFLICT');
        if (typeof quoteFor !== 'function') return reject('QUOTE_EVIDENCE_UNAVAILABLE');
        // The trusted reader MUST use fixed Binance Spot Testnet URL and GET.
        // A mock/injected reader must never be wired from a browser or API body.
        const quote = await quoteFor(symbol);
        const now = clock();
        if (!Number.isSafeInteger(now) || now < 0 || quote?.symbol !== symbol || quote?.quoteSource !== 'TESTNET_BOOK_TICKER' ||
            quote.quoteTimestampBasis !== 'SERVER_RECEIVE' ||
            !Number.isSafeInteger(quote.quoteRequestedAt) ||
            !Number.isSafeInteger(quote.quoteReceivedAt) ||
            quote.quoteReceivedAt !== quote.at ||
            quote.quoteRequestedAt < 0 || quote.quoteReceivedAt < quote.quoteRequestedAt ||
            quote.quoteReceivedAt - quote.quoteRequestedAt > 2000 ||
            quote.quoteReceivedAt > now || now - quote.quoteReceivedAt > 2000 ||
            typeof quote.bid !== 'string' || !DECIMAL.test(quote.bid) ||
            typeof quote.ask !== 'string' || !DECIMAL.test(quote.ask) ||
            parseDecimal(quote.bid) <= 0n || parseDecimal(quote.ask) < parseDecimal(quote.bid)) {
          return reject('QUOTE_EVIDENCE_UNAVAILABLE');
        }
        // A caller-provided quote, if present, is deliberately ignored.
        // SQL performs the definitive trigger and ledger checks atomically.
        const { data, error } = await client.schema('public').rpc('binance_bot_reserve_protective_exit', {
          p_account: intent.accountId,
          p_entry_reservation: entryReservationId,
          p_exit_id: intent.id,
          p_trigger: trigger,
          p_quantity: quantity,
          p_observed_bid: quote.bid,
          p_quote_at: new Date(quote.quoteReceivedAt).toISOString(),
        });
        if (error) return reject('EXIT_RESERVATION_UNAVAILABLE');
        if (data !== true) return reject('EXIT_RESERVATION_REJECTED');
        return Object.freeze({ status: 'EXIT_RESERVED_NOT_SUBMITTED',
          reservationId: intent.id, entryReservationId, symbol,
          researchOnly: true, executionAllowed: false });
      } catch {
        return reject('EXIT_RESERVATION_UNAVAILABLE');
      } finally { busy = false; }
    },
  });
}
