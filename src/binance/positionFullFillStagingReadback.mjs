// Explicit service-role staging diagnostic. No writes, order submission or release.
// Requires the SQL 139 full-fill verifier and a separately authorized caller.
// NEVER interpret a positive readback as permission to release a reservation.
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const RESERVATION = /^shd_[a-f0-9]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/;
const TRADE_ID = /^(?:0|[1-9]\d{0,19})$/;
const DENIED = Object.freeze({
  status: 'RECONCILIATION_REQUIRED', verified: false,
  executionAllowed: false, safeToRelease: false
});
const DISABLED = Object.freeze({
  status: 'DISABLED', verified: false,
  executionAllowed: false, safeToRelease: false
});
const VERIFIED = Object.freeze({
  status: 'FULL_FILL_VERIFIED_READ_ONLY', verified: true,
  executionAllowed: false, safeToRelease: false
});

function validSummary(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      value.status !== 'FILLED' || typeof value.quantity !== 'string' ||
      typeof value.quoteQuantity !== 'string' ||
      !DECIMAL.test(value.quantity) || !DECIMAL.test(value.quoteQuantity) ||
      !Array.isArray(value.tradeIds) || value.tradeIds.length < 1 ||
      value.tradeIds.length > 20 ||
      !value.tradeIds.every(id => typeof id === 'string' && TRADE_ID.test(id)) ||
      new Set(value.tradeIds).size !== value.tradeIds.length ||
      !value.fees || typeof value.fees !== 'object' || Array.isArray(value.fees)) {
    return false;
  }
  for (const [asset, amount] of Object.entries(value.fees)) {
    if (!/^[A-Z0-9]{1,20}$/.test(asset) || typeof amount !== 'string' || !DECIMAL.test(amount)) return false;
  }
  return BigInt(value.quantity.split('.')[0]) > 0n ||
    value.quantity.includes('.') && /[1-9]/.test(value.quantity.split('.')[1]);
}

/**
 * Read-only diagnostic for ONE account-bound reservation. The SQL verifier is
 * authoritative, so this adapter never recomputes database numeric values
 * from lossy JSON numbers. SQL 139 must be installed before use.
 */
export function createPositionFullFillStagingReadback({client, enabled = () => false} = {}) {
  if (typeof enabled !== 'function') throw Error('INVALID_STAGING_CONFIG');
  return async ({accountId, reservationId} = {}) => {
    try {
      if (enabled() !== true) return DISABLED;
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof reservationId !== 'string' || !RESERVATION.test(reservationId) ||
          typeof client?.schema !== 'function') return DENIED;
      const db = client.schema('public');
      if (!db || typeof db.from !== 'function' || typeof db.rpc !== 'function') return DENIED;
      const reservationResult = await db.from('binance_bot_order_reservations')
        .select('id,account_id,symbol,side,state')
        .eq('account_id', accountId).eq('id', reservationId).maybeSingle();
      if (enabled() !== true || reservationResult?.error) return DENIED;
      const row = reservationResult?.data;
      if (row?.id !== reservationId || row.account_id !== accountId ||
          !SYMBOL.test(row.symbol ?? '') || !['BUY', 'SELL'].includes(row.side) ||
          !['RESERVED', 'UNKNOWN', 'RECONCILED'].includes(row.state)) return DENIED;
      const fillResult = await db.from('binance_bot_fill_summaries')
        .select('reservation_id,account_id,summary')
        .eq('account_id', accountId).eq('reservation_id', reservationId).maybeSingle();
      if (enabled() !== true || fillResult?.error) return DENIED;
      const fill = fillResult?.data;
      if (fill?.reservation_id !== reservationId || fill.account_id !== accountId ||
          !validSummary(fill.summary)) return DENIED;
      const {data, error} = await db.rpc('binance_bot_verify_position_order', {
        p_account: accountId, p_reservation: reservationId
      });
      return !error && data === true && enabled() === true ? VERIFIED : DENIED;
    } catch {
      return DENIED;
    }
  };
}
