// One read-only database snapshot for the original reservation ID and its
// protective draft. Parameterized; the caller supplies a trusted staging
// query adapter (same interface as createReservedOwnerReview).
export const STAGING_TIMEOUT_QUERY = `
 SELECT r.id, r.account_id::text AS account_id, r.symbol, r.side, r.state,
        r.order_type, r.quantity::text AS quantity,
        r.limit_price::text AS limit_price, r.reserved_quote::text AS reserved_quote,
        d.reservation_id AS protection_id, d.account_id::text AS protection_account_id,
        d.symbol AS protection_symbol, d.entry_price::text AS entry_price,
        d.stop_price::text AS stop_price, d.target_price::text AS target_price
 FROM public.binance_bot_order_reservations r
 LEFT JOIN public.binance_bot_protective_drafts d ON d.reservation_id = r.id
 WHERE r.account_id = $1::uuid AND r.id = $2::text
 LIMIT 2
`;

// A null row is observational only. It never proves the write did not commit.
export async function readStagingTimeoutRow(query,accountId,id){
 const result=await query(STAGING_TIMEOUT_QUERY,[accountId,id]);
 if(!Array.isArray(result?.rows)||result.rows.length>1)
   throw Error('READBACK_UNAVAILABLE');
 if(!result.rows.length)return null;
 if(!result.rows[0]||typeof result.rows[0]!=='object'||Array.isArray(result.rows[0]))
   throw Error('READBACK_UNAVAILABLE');
 return result.rows[0];
}
