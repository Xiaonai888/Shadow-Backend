// Batch 110: pure offline evidence gate. Never changes reservations or submits orders.
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYMBOL = /^[A-Z0-9]{2,20}$/;
const DECIMAL = /^(?:0|[1-9][0-9]{0,19})(?:\.[0-9]{1,18})?$/;
const TERMINAL = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED']);
const deny = (status) => Object.freeze({status, safeToRelease: false, executionAllowed: false});
const units = (value) => {
  if (typeof value !== 'string' || !DECIMAL.test(value)) throw Error('INVALID_DECIMAL');
  const [whole, frac = ''] = value.split('.');
  return BigInt(whole) * 10n ** 18n + BigInt(frac.padEnd(18, '0'));
};

/**
 * Conservative evidence check to run before the existing recovery path.
 * This is never sufficient by itself to release a reservation; the existing
 * verified position ledger and atomic database release remain mandatory.
 */
export function assessRecoveryEvidence({reservation, order, trades, baseAsset} = {}) {
  if (!reservation || !RESERVATION.test(reservation.id) ||
      !UUID.test(reservation.account_id) || !SYMBOL.test(reservation.symbol) ||
      !['BUY', 'SELL'].includes(reservation.side) || !['RESERVED', 'UNKNOWN'].includes(reservation.state)) {
    return deny('INVALID_RESERVATION');
  }
  if (order == null) return deny('ORDER_NOT_PROVEN');
  if (order.clientOrderId !== reservation.id || order.symbol !== reservation.symbol ||
      order.side !== reservation.side || !Number.isSafeInteger(order.orderId) || order.orderId <= 0 ||
      (typeof reservation.exchange_order_id === 'string' && reservation.exchange_order_id !== String(order.orderId))) {
    return deny('ORDER_IDENTITY_MISMATCH');
  }
  if (order.status === 'NEW' || order.status === 'PARTIALLY_FILLED' || order.status === 'PENDING_CANCEL') {
    return deny('ORDER_STILL_OPEN');
  }
  if (!TERMINAL.has(order.status)) return deny('ORDER_STATUS_UNVERIFIED');
  if (!Array.isArray(trades) || trades.length > 20) return deny('TRADE_EVIDENCE_INCOMPLETE');
  if (!/^[A-Z0-9]{1,20}$/.test(baseAsset ?? '')) return deny('BASE_ASSET_UNVERIFIED');
  try {
    const executed = units(order.executedQty);
    const quote = units(order.cummulativeQuoteQty);
    const reserved = reservation.quantity === undefined ? null : units(String(reservation.quantity));
    if (reserved !== null && executed > reserved) return deny('OVERFILLED_ORDER');
    let filled = 0n; let quoted = 0n; let baseFees = 0n;
    const tradeIds = new Set();
    for (const trade of trades) {
      const id = String(trade?.id ?? '');
      if (!/^(?:0|[1-9][0-9]{0,19})$/.test(id) || tradeIds.has(id) ||
          String(trade.orderId) !== String(order.orderId) || trade.symbol !== order.symbol ||
          trade.isBuyer !== (order.side === 'BUY') ||
          !/^[A-Z0-9]{1,20}$/.test(trade.commissionAsset ?? '')) return deny('INVALID_TRADE');
      tradeIds.add(id);
      const q = units(trade.qty);
      const cost = units(trade.quoteQty);
      const fee = units(trade.commission);
      if (q <= 0n || cost <= 0n) return deny('INVALID_TRADE');
      filled += q;
      quoted += cost;
      if (trade.commissionAsset === baseAsset) baseFees += fee;
    }
    if (filled !== executed || quoted !== quote) return deny('FILL_TOTAL_MISMATCH');
    if (executed > 0n && trades.length === 0) return deny('MISSING_TRADES');
    if (executed === 0n) return deny('ZERO_FILL_REQUIRES_ORDER_PROOF');
    if (order.status === 'FILLED' && reserved !== null && executed !== reserved) return deny('FILLED_QUANTITY_MISMATCH');
    if (order.side === 'BUY' && baseFees >= filled) return deny('INVALID_NET_BASE');
    // Terminal PARTIAL fill is intentionally held until partial-ledger/exit rules are implemented.
    if (order.status !== 'FILLED') return deny('TERMINAL_PARTIAL_REQUIRES_REVIEW');
    return Object.freeze({status: 'EVIDENCE_COMPLETE_REQUIRES_LEDGER_VERIFICATION',
      safeToRelease: false, executionAllowed: false,
      tradeCount: trades.length,
      baseAssetCommissionPresent: baseFees > 0n});
  } catch {
    return deny('INVALID_FILL_EVIDENCE');
  }
}
