import {reconcileFills} from './fillAccounting.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const ASSET = /^[A-Z0-9]{1,20}$/;
const TRADE_ID = /^(0|[1-9][0-9]{0,19})$/;
const MAX_TRADES = 20; // Bounded DB writes per explicit reconciliation, never a background scan.

/**
 * Explicit, trusted-server-only reconciler. Inject the existing Spot Testnet
 * fill probe, backend credentials resolver, and validated market metadata.
 * Does not create orders, start trading, or fetch data on a timer.
 */
export function createPositionEventIngest({client,probe,credentialsFor,marketFor,clock=Date.now}) {
  if (!client || typeof probe !== 'function' || typeof credentialsFor !== 'function' ||
      typeof marketFor !== 'function') throw Error('INVALID_DEPENDENCIES');
  let running = false;
  return {
    async run(reservation) {
      if (running) return {status:'BUSY',executionAllowed:false};
      running = true;
      try {
        if (!reservation || !RESERVATION.test(reservation.id) ||
            !UUID.test(reservation.account_id) ||
            !/^[A-Z0-9]{2,20}$/.test(reservation.symbol) ||
            !['BUY','SELL'].includes(reservation.side)) throw Error('INVALID_RESERVATION');
        const market = await marketFor(reservation.symbol);
        if (!market || !ASSET.test(market.base) || !ASSET.test(market.quote) ||
            market.base === market.quote || market.base + market.quote !== reservation.symbol)
          throw Error('INVALID_MARKET');
        const credentials = await credentialsFor(reservation.account_id);
        if (!credentials) throw Error('NO_CREDENTIALS');
        // Probe is expected to be createFillProbe: fixed official TESTNET endpoint.
        const {order,trades} = await probe({order:reservation,credentials});
        if (!order || order.clientOrderId !== reservation.id ||
            order.symbol !== reservation.symbol || order.side !== reservation.side)
          throw Error('ORDER_MISMATCH');
        if (!Array.isArray(trades) || trades.length > MAX_TRADES) throw Error('BATCH_LIMIT');
        // Verify all quantities, quote totals and unique Binance trade IDs BEFORE any write.
        const summary = reconcileFills(order,trades);
        if (!summary || summary.tradeIds.length !== trades.length) throw Error('FILL_MISMATCH');
        const verified = trades.map(t => {
          const id = String(t.id);
          if (!TRADE_ID.test(id) || !Number.isSafeInteger(t.time) ||
              t.time < Date.UTC(2020,0,1) || t.time > clock() + 300000 ||
              !ASSET.test(t.commissionAsset) ||
              ![market.base,market.quote].includes(t.commissionAsset))
            throw Error('UNVERIFIED_TRADE');
          return {id, time:t.time, qty:t.qty, quoteQty:t.quoteQty,
            commissionAsset:t.commissionAsset,commission:t.commission};
        });
        verified.sort((a,b) => a.time-b.time || (BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0));
        for (const t of verified) {
          const {data,error} = await client.schema('public').rpc('binance_bot_apply_position_trade',{
            p_reservation:reservation.id,
            p_trade_id:t.id,
            p_executed_at:new Date(t.time).toISOString(),
            p_base:market.base,p_quote:market.quote,
            p_quantity:t.qty,p_quote_quantity:t.quoteQty,
            p_commission_asset:t.commissionAsset,p_commission:t.commission
          });
          if (error || data !== true) throw Error('POSITION_WRITE_FAILED');
        }
        return {status:'RECORDED',count:verified.length,executionAllowed:false};
      } catch {
        // Never expose Binance credentials or raw exchange/database details.
        return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};
      } finally {running=false;}
    }
  };
}
