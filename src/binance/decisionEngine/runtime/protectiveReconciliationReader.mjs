import { createPositionOrderVerifier } from '../../positionOrderVerifier.mjs';
import { evaluateProtectiveFillEvidence } from './protectiveFillEvidence.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const fail = status => Object.freeze({ status, researchOnly: true, executionAllowed: false });

/** A single explicit, bounded, backend-only read. No scheduler or retries. */
export function createProtectiveReconciliationReader(client, { clock = Date.now } = {}) {
  if (typeof client?.schema !== 'function' || typeof clock !== 'function') {
    throw Error('INVALID_RECONCILIATION_READER');
  }
  const verify = createPositionOrderVerifier(client);
  const one = (table, columns, filters) => {
    let query = client.schema('public').from(table).select(columns);
    for (const [key, value] of filters) query = query.eq(key, value);
    return query.limit(1).maybeSingle();
  };
  return Object.freeze({
    async preview({ accountId, reservationId, symbol } = {}) {
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof reservationId !== 'string' || !RESERVATION.test(reservationId) ||
          typeof symbol !== 'string' || !SYMBOL.test(symbol)) return fail('INVALID_SCOPE');
      const scope = { accountId: accountId.toLowerCase(), reservationId, symbol };
      // Explicit serial reads (at most four rows) with no fan-out.
      // If any read fails, stop; do not assume a missing row is an empty position.
      try {
        const filters = [['account_id', scope.accountId]];
        const reads = [
          ['binance_bot_protective_drafts', 'reservation_id,account_id,symbol,entry_price,stop_price,target_price', [...filters, ['reservation_id', reservationId], ['symbol', symbol]]],
          ['binance_bot_order_reservations', 'id,account_id,symbol,side,quantity,state', [...filters, ['id', reservationId], ['symbol', symbol]]],
          ['binance_bot_fill_summaries', 'reservation_id,account_id,summary', [...filters, ['reservation_id', reservationId]]],
          ['binance_bot_positions', 'account_id,symbol,quantity,base_asset,quote_asset,last_executed_at,last_trade_id', [...filters, ['symbol', symbol]]],
        ];
        const rows = [];
        for (const [table, columns, criteria] of reads) {
          const { data, error } = await one(table, columns, criteria);
          if (error) return fail('EVIDENCE_READ_UNAVAILABLE');
          if (!data) return fail('EVIDENCE_MISSING');
          rows.push(data);
        }
        const verification = await verify({ accountId: scope.accountId, reservationId });
        const nowMs = clock();
        return evaluateProtectiveFillEvidence({
          scope, draft: rows[0], reservation: rows[1], fill: rows[2],
          position: rows[3], verification, nowMs,
        });
      } catch {
        return fail('EVIDENCE_READ_UNAVAILABLE');
      }
    },
  });
}
