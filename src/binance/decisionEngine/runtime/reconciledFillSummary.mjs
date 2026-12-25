import { parseDecimal } from '../core/decimal.mjs';
import { canonicalAuditQuantity } from './reconciledReservationScope.mjs';

const TERMINAL = new Set(['FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED']);
const EXCHANGE_ID = /^(0|[1-9]\d{0,19})$/;
const MAX_TRADES = 20; // Same maximum as positionEventIngest.mjs.
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);

/**
 * Adapt the actual binance_bot_fill_summaries row (nested summary JSON).
 * Account/symbol/side come from the scoped reservation, never browser flags.
 * The existing independent position verifier is still mandatory.
 */
export function normalizeReconciledFillSummary({reservation, fillRow}) {
  if (!record(reservation) || !record(fillRow) ||
      fillRow.reservation_id !== reservation.id ||
      fillRow.account_id !== reservation.account_id ||
      !record(fillRow.summary)) throw Error('FILL_SCOPE_MISMATCH');

  const raw = fillRow.summary;
  if (!TERMINAL.has(raw.status)) throw Error('NONTERMINAL_ORDER');
  if (typeof raw.exchangeOrderId !== 'string' || !EXCHANGE_ID.test(raw.exchangeOrderId) ||
      !Array.isArray(raw.tradeIds) || raw.tradeIds.length > MAX_TRADES ||
      !raw.tradeIds.every(id => typeof id === 'string' && EXCHANGE_ID.test(id)) ||
      new Set(raw.tradeIds).size !== raw.tradeIds.length ||
      raw.tradeIds.some((id,i) => i > 0 && raw.tradeIds[i-1] >= id) ||
      !record(raw.fees)) throw Error('INVALID_FILL_SUMMARY');

  const requested = parseDecimal(canonicalAuditQuantity(reservation.quantity));
  const quantity = canonicalAuditQuantity(raw.quantity);
  const quoteQuantity = canonicalAuditQuantity(raw.quoteQuantity);
  const filled = parseDecimal(quantity), quote = parseDecimal(quoteQuantity);
  if (requested <= 0n || filled > requested ||
      (raw.status === 'FILLED' && filled !== requested) ||
      (raw.status === 'REJECTED' && filled !== 0n)) throw Error('FILL_QUANTITY_MISMATCH');

  const feeAssets = Object.keys(raw.fees);
  const base = reservation.symbol.slice(0,-4);
  if (feeAssets.length > 2 || !feeAssets.every(asset => asset === base || asset === 'USDT'))
    throw Error('INVALID_FEE_ASSET');
  const fees = Object.freeze(Object.fromEntries(feeAssets.map(asset => [
    asset, canonicalAuditQuantity(raw.fees[asset]),
  ])));

  if (filled === 0n) {
    if (quote !== 0n || raw.tradeIds.length !== 0 || feeAssets.length !== 0)
      throw Error('ZERO_FILL_MISMATCH');
  } else if (quote <= 0n || raw.tradeIds.length < 1 || feeAssets.length < 1) {
    throw Error('INCOMPLETE_FILL_EVIDENCE');
  }
  if ((fees[base] !== undefined && parseDecimal(fees[base]) > filled) ||
      (fees.USDT !== undefined && parseDecimal(fees.USDT) > quote)) {
    throw Error('INVALID_FEE_TOTAL');
  }

  return Object.freeze({
    orderId:reservation.id, accountId:reservation.account_id, symbol:reservation.symbol,
    side:reservation.side, status:raw.status, quantity, quoteQuantity,
    exchangeOrderId:raw.exchangeOrderId, tradeCount:raw.tradeIds.length,
    fees, outcome:filled===0n?'ZERO_FILL':filled===requested?'FULL_FILL':'PARTIAL_FILL',
  });
}
