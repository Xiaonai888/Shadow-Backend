import { orderIntent } from '../../orderIntent.mjs';
import { parseDecimal } from '../core/decimal.mjs';

const ID = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,15})(?:\.\d{1,16})?$/;
const reject = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/**
 * One explicit backend-only reservation attempt, not an order submitter.
 * `trigger` must be an independently authenticated and freshness-checked
 * backend observation. This adapter cannot prove exchange quote freshness.
 * The database performs the definitive position/risk/price checks atomically.
 */
export function createProtectiveExitReservation(client) {
  if (typeof client?.schema !== 'function') throw Error('EXIT_RESERVATION_CLIENT_REQUIRED');
  return Object.freeze({
    async reserve({ accountId, entryReservationId, symbol, decisionId, quantity,
      trigger, observedBid, quoteEventMs, nowMs, preview, controls } = {}) {
      try {
        if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
            controls.pendingOrder !== false || controls.accountSwitchPending !== false ||
            controls.entriesPaused !== false) return reject('CONTROL_BLOCKED');
        if (!ID.test(entryReservationId ?? '') || !SYMBOL.test(symbol ?? '') ||
            !['STOP_LOSS', 'TAKE_PROFIT'].includes(trigger) ||
            typeof quantity !== 'string' || !DECIMAL.test(quantity) ||
            typeof observedBid !== 'string' || !DECIMAL.test(observedBid) ||
            parseDecimal(quantity) <= 0n || parseDecimal(observedBid) <= 0n ||
            !Number.isSafeInteger(nowMs) || !Number.isSafeInteger(quoteEventMs) ||
            nowMs < 0 || quoteEventMs > nowMs || nowMs - quoteEventMs >= 15000) return reject('INVALID_SCOPE');
        const status = trigger === 'STOP_LOSS' ? 'STOP_LOSS_PREVIEW' : 'TAKE_PROFIT_PREVIEW';
        if (preview?.status !== status || preview.researchOnly !== true ||
            preview.executionAllowed !== false) return reject('PREVIEW_MISMATCH');
        const intent = orderIntent({ accountId, decisionId, symbol, side: 'SELL', quantity });
        if (intent.id === entryReservationId) return reject('IDENTITY_CONFLICT');
        const rpc = client.schema('public').rpc('binance_bot_reserve_protective_exit', {
          p_account: intent.accountId,
          p_entry_reservation: entryReservationId,
          p_exit_id: intent.id,
          p_trigger: trigger,
          p_quantity: quantity,
          p_observed_bid: observedBid,
          p_quote_at: new Date(quoteEventMs).toISOString(),
        });
        const { data, error } = await rpc;
        if (error) return reject('EXIT_RESERVATION_UNAVAILABLE');
        if (data !== true) return reject('EXIT_RESERVATION_REJECTED');
        return Object.freeze({ status: 'EXIT_RESERVED_NOT_SUBMITTED',
          reservationId: intent.id, entryReservationId, symbol,
          researchOnly: true, executionAllowed: false });
      } catch {
        return reject('EXIT_RESERVATION_UNAVAILABLE');
      }
    },
  });
}
