const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const denied = status => Object.freeze({ status, executionAllowed: false });

/** Durable, explicit accounting finalization after verified SELL recovery.
 * SQL 113 checks claim/order/ledger and commits a partial rebind or closed
 * position history atomically. This adapter cannot release a recovery lock,
 * submit an order or delete a claim itself.
 */
export function createProtectiveExitFinalization(client) {
  if (typeof client?.schema !== 'function') throw Error('INVALID_FINALIZATION_CLIENT');
  let busy = false;
  return Object.freeze({
    async finalize({ accountId, reservationId } = {}) {
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof reservationId !== 'string' || !ID.test(reservationId)) return denied('INVALID_SCOPE');
      if (busy) return denied('FINALIZATION_BUSY');
      busy = true;
      try {
        const { data, error } = await client.schema('public').rpc('binance_bot_finalize_protective_exit', {
          p_account: accountId.toLowerCase(), p_exit: reservationId,
        });
        if (error) return denied('FINALIZATION_UNAVAILABLE');
        return denied(data === true ? 'EXIT_ACCOUNTING_FINALIZED' : 'FINALIZATION_REJECTED');
      } catch { return denied('FINALIZATION_UNAVAILABLE'); }
      finally { busy = false; }
    },
  });
}
