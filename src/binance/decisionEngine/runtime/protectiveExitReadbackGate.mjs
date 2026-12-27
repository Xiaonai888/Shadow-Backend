// Staging-only, read-only verification of a previously reserved protective SELL.
// This is not an authorization for exchange submission, retries, or claim release.
import {equalDecimal} from '../../demoProtectedExecutionReview.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[a-f0-9]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const deny = status => Object.freeze({status, researchOnly:true, executionAllowed:false,
  submitAllowed:false, retryAllowed:false, releaseAllowed:false});

export function createProtectiveExitReadbackGate(client) {
  if (typeof client?.schema !== 'function') throw Error('INVALID_EXIT_READBACK_CLIENT');
  return Object.freeze({
    async inspect({accountId, entryReservationId, exitReservationId, symbol, quantity} = {}) {
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          !RESERVATION.test(entryReservationId ?? '') ||
          !RESERVATION.test(exitReservationId ?? '') ||
          entryReservationId === exitReservationId ||
          !SYMBOL.test(symbol ?? '') || !equalDecimal(quantity, quantity) ||
          equalDecimal(quantity, '0')) return deny('INVALID_SCOPE');
      // A bounded, account-scoped SELECT. Never search by symbol alone.
      try {
        const {data,error} = await client.schema('public')
          .from('binance_bot_order_reservations')
          .select('id,account_id,symbol,side,quantity,state')
          .eq('id',exitReservationId)
          .eq('account_id',accountId.toLowerCase())
          .eq('symbol',symbol)
          .eq('side','SELL')
          .limit(2);
        if (error || !Array.isArray(data)) return deny('READBACK_UNAVAILABLE');
        if (data.length !== 1) return deny('READBACK_NOT_UNIQUE');
        const row = data[0];
        if (row?.id !== exitReservationId || row.account_id !== accountId.toLowerCase() ||
            row.symbol !== symbol || row.side !== 'SELL' || row.state !== 'RESERVED' ||
            !equalDecimal(row.quantity,quantity)) return deny('READBACK_MISMATCH');
        return deny('EXIT_RESERVATION_READBACK_VERIFIED');
      } catch {
        return deny('READBACK_UNAVAILABLE');
      }
    }
  });
}
