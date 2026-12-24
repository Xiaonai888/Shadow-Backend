import { parseDecimal, formatDecimal } from '../core/decimal.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const TRADE = /^(0|[1-9][0-9]{0,19})$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,29})(?:\.\d{1,18})?$/;

const fail = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/**
 * Offline assessment of already recorded facts. It never arms protection,
 * grants order permission, or treats a fill summary as proof of ownership.
 * The independent DB verifier MUST have returned VERIFIED before this call.
 */
export function evaluateProtectiveFillEvidence({ scope, draft, reservation, fill, position, verification, nowMs } = {}) {
  try {
    if (!UUID.test(scope?.accountId ?? '') || !ID.test(scope?.reservationId ?? '') ||
        !SYMBOL.test(scope?.symbol ?? '') || !Number.isSafeInteger(nowMs) || nowMs < 0) {
      return fail('INVALID_SCOPE');
    }
    const account = scope.accountId.toLowerCase();
    if (draft?.account_id !== account || draft?.reservation_id !== scope.reservationId || draft?.symbol !== scope.symbol ||
        reservation?.account_id !== account || reservation?.id !== scope.reservationId || reservation?.symbol !== scope.symbol ||
        fill?.account_id !== account || fill?.reservation_id !== scope.reservationId ||
        position?.account_id !== account || position?.symbol !== scope.symbol) return fail('EVIDENCE_SCOPE_MISMATCH');

    // A terminal, fully recorded BUY is required. Partial fills and unknown
    // reservations must be reconciled separately; never infer their quantity.
    if (reservation.side !== 'BUY' || reservation.state !== 'RECONCILED' ||
        fill.summary?.status !== 'FILLED') return fail('FILL_NOT_TERMINAL');
    if (verification?.status !== 'VERIFIED' || verification.executionAllowed !== false) return fail('LEDGER_NOT_VERIFIED');

    const ids = fill.summary.tradeIds;
    // PostgreSQL numeric(20,0) can be decoded as a JSON number for safe IDs.
    // Unsafe JS numbers are deliberately rejected to avoid precision loss.
    const lastId = typeof position.last_trade_id === 'number' &&
      Number.isSafeInteger(position.last_trade_id) && position.last_trade_id >= 0
      ? String(position.last_trade_id) : position.last_trade_id;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 ||
        !ids.every(id => typeof id === 'string' && TRADE.test(id)) || new Set(ids).size !== ids.length ||
        typeof lastId !== 'string' || !TRADE.test(lastId) || !ids.includes(lastId)) {
      return fail('TRADE_PROOF_MISMATCH');
    }
    if (position.quote_asset !== 'USDT' || !/^[A-Z0-9]{1,16}$/.test(position.base_asset ?? '') ||
        position.base_asset + position.quote_asset !== scope.symbol) return fail('MARKET_SCOPE_MISMATCH');
    const lastFillMs = Date.parse(position.last_executed_at);
    if (!Number.isFinite(lastFillMs) || lastFillMs > nowMs || lastFillMs < Date.UTC(2020, 0, 1)) {
      return fail('POSITION_TIME_INVALID');
    }

    const numericFields = [reservation.quantity, fill.summary.quantity, fill.summary.quoteQuantity,
      position.quantity, draft.entry_price, draft.stop_price, draft.target_price];
    if (!numericFields.every(value => typeof value === 'string' && DECIMAL.test(value))) return fail('EVIDENCE_DECIMAL_INVALID');
    const requested = parseDecimal(reservation.quantity);
    const filled = parseDecimal(fill.summary.quantity);
    const owned = parseDecimal(position.quantity);
    const totalQuote = parseDecimal(fill.summary.quoteQuantity);
    const entry = parseDecimal(draft.entry_price);
    const stop = parseDecimal(draft.stop_price);
    const target = parseDecimal(draft.target_price);
    if (requested <= 0n || totalQuote <= 0n || filled !== requested || owned <= 0n || owned > filled) {
      return fail('POSITION_QUANTITY_MISMATCH');
    }
    if (stop <= 0n || stop >= entry || target <= entry) return fail('PROTECTIVE_PRICE_INVALID');
    // Matching this verified order does not prove that the entire held position
    // came from it. For that reason, this result NEVER equals ARMED.
    return Object.freeze({
      status: 'FILL_EVIDENCE_PREVIEW_ONLY',
      accountId: account, reservationId: scope.reservationId, symbol: scope.symbol,
      ownedBase: formatDecimal(owned),
      researchOnly: true, executionAllowed: false,
    });
  } catch {
    return fail('EVIDENCE_INVALID');
  }
}
