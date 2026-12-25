import { parseDecimal, formatDecimal } from '../core/decimal.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^\d{1,30}(?:\.\d{1,18})?$/;
const STATES = new Set(['RESERVED', 'UNKNOWN', 'RECONCILED']);
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Read-only audit input. The caller must authorize the trusted server account. */
export function normalizeReconciledAuditScope(scope) {
  if (!record(scope) ||
      typeof scope.accountId !== 'string' || !UUID.test(scope.accountId) ||
      typeof scope.reservationId !== 'string' || !ID.test(scope.reservationId) ||
      typeof scope.symbol !== 'string' || !SYMBOL.test(scope.symbol) || scope.symbol === 'USDTUSDT' ||
      !['BUY', 'SELL'].includes(scope.side)) throw Error('INVALID_SCOPE');
  return Object.freeze({ accountId: scope.accountId.toLowerCase(),
    reservationId: scope.reservationId, symbol: scope.symbol, side: scope.side });
}

/** No floating-point coercion, rounding or missing-value defaults. */
export function canonicalAuditQuantity(value) {
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw Error('INVALID_QUANTITY');
  return formatDecimal(parseDecimal(value));
}

export function normalizeReconciledReservation({scope, reservation}) {
  const s = normalizeReconciledAuditScope(scope);
  if (!record(reservation) || reservation.id !== s.reservationId ||
      reservation.account_id !== s.accountId || reservation.symbol !== s.symbol ||
      reservation.side !== s.side || !STATES.has(reservation.state)) {
    throw Error('RESERVATION_SCOPE_MISMATCH');
  }
  const quantity = canonicalAuditQuantity(reservation.quantity);
  if (parseDecimal(quantity) <= 0n) throw Error('INVALID_QUANTITY');
  if (reservation.state !== 'RECONCILED') throw Error('RESERVATION_NOT_RECONCILED');
  return Object.freeze({ id:s.reservationId, account_id:s.accountId, symbol:s.symbol,
    side:s.side, quantity, state:'RECONCILED' });
}
