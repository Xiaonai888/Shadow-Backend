const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const denied = status => Object.freeze({ status, executionAllowed: false });

/** Explicit backend-only readiness marker for an independently verified BUY.
 * This is not permission to place an order, nor proof of exchange-side SL/TP.
 * SQL 114 rechecks the bound position, revision, risk and pending orders under lock.
 */
export function createProtectiveArmRevision(client) {
  if (typeof client?.schema !== 'function') throw Error('INVALID_ARM_CLIENT');
  let busy = false;
  return Object.freeze({
    async arm({ accountId, reservationId } = {}) {
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof reservationId !== 'string' || !ID.test(reservationId)) return denied('INVALID_SCOPE');
      if (busy) return denied('ARM_BUSY');
      busy = true;
      try {
        const { data, error } = await client.schema('public').rpc('binance_bot_arm_protective_revision', {
          p_account: accountId.toLowerCase(), p_entry: reservationId,
        });
        if (error) return denied('ARM_UNAVAILABLE');
        return denied(data === true ? 'POSITION_REVISION_ARMED_NOT_EXECUTABLE' : 'ARM_REJECTED');
      } catch { return denied('ARM_UNAVAILABLE'); }
      finally { busy = false; }
    },
  });
}
