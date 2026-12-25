import { parseDecimal } from './decisionEngine/core/decimal.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTRY = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const PASSIVE = new Set(['NOT_FOUND', 'ENTRY_PENDING', 'NOT_BOUND', 'BINDING_MISMATCH',
  'REARM_REQUIRED', 'CONTROL_BLOCKED', 'EXIT_PENDING', 'EXIT_FINALIZED',
  'EXIT_RECONCILIATION_REQUIRED']);
const deny = status => Object.freeze({status, researchOnly:true, executionAllowed:false});
const validTime = n => Number.isSafeInteger(n) && n >= 0;

export function normalizeDemoProtectionScope(input) {
  if (typeof input?.accountId !== 'string' || !UUID.test(input.accountId) ||
      typeof input.reservationId !== 'string' || !ENTRY.test(input.reservationId) ||
      typeof input.symbol !== 'string' || !SYMBOL.test(input.symbol)) throw Error('INVALID_SCOPE');
  return Object.freeze({accountId:input.accountId.toLowerCase(),
    reservationId:input.reservationId, symbol:input.symbol});
}

/** One scoped, server-only, uncached read of the existing durable lifecycle.
 * The caller must already authorize the account. This never arms or reserves.
 */
export function createDemoProtectionDurableReader(client, {clock = Date.now} = {}) {
  if (typeof client?.schema !== 'function' || typeof clock !== 'function')
    throw Error('INVALID_PROTECTION_READER');
  return Object.freeze({async read(input) {
    let scope;
    try { scope = normalizeDemoProtectionScope(input); } catch { return deny('INVALID_SCOPE'); }
    try {
      const {data, error} = await client.schema('public').rpc('binance_bot_demo_protection_snapshot', {
        p_account:scope.accountId, p_entry:scope.reservationId, p_symbol:scope.symbol
      });
      if (error || !data || Array.isArray(data) || data.mode !== 'SPOT_DEMO' ||
          data.accountId !== scope.accountId || data.reservationId !== scope.reservationId ||
          data.symbol !== scope.symbol || data.researchOnly !== true || data.executionAllowed !== false)
        return deny('SNAPSHOT_UNAVAILABLE');
      const now = clock();
      if (!validTime(now) || !validTime(data.at) || data.at > now || now - data.at > 5000)
        return deny('SNAPSHOT_STALE');
      if (PASSIVE.has(data.status)) return deny(data.status);
      if (data.status !== 'ARMED_SNAPSHOT') return deny('SNAPSHOT_UNAVAILABLE');
      const entry = parseDecimal(data.entryPrice), stop = parseDecimal(data.stopPrice);
      const take = parseDecimal(data.takeProfitPrice), qty = parseDecimal(data.quantity);
      if (stop <= 0n || entry <= stop || take <= entry || qty <= 0n ||
          typeof data.lastTradeId !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(data.lastTradeId) ||
          typeof data.lastExecutedAt !== 'string' || !Number.isFinite(Date.parse(data.lastExecutedAt)) ||
          Date.parse(data.lastExecutedAt) > data.at ||
          data.at - Date.parse(data.lastExecutedAt) > 30 * 86400000)
        return deny('SNAPSHOT_UNAVAILABLE');
      return Object.freeze({...scope, ...deny('ARMED_SNAPSHOT'), at:data.at,
        entryPrice:data.entryPrice, stopPrice:data.stopPrice, takeProfitPrice:data.takeProfitPrice,
        quantity:data.quantity, lastTradeId:data.lastTradeId, lastExecutedAt:data.lastExecutedAt});
    } catch { return deny('SNAPSHOT_UNAVAILABLE'); }
  }});
}
