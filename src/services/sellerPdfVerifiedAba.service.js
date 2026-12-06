// STAGING ONLY. Call after an independent successful PayWay verification.
// Do not install SQL 70 or set these flags on production. Never fall back
// to the legacy paid update after an uncertain RPC or reload failure.
export function sellerPdfVerifiedAbaReady(env = process.env) {
  return env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE === 'true' &&
    env.SHADOW_DEPLOYMENT_ENV === 'staging' &&
    env.SHADOW_SELLER_PDF_ACCOUNTING_READY !== 'true'
}
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
function failure(code) { const e = new Error(code); e.statusCode = 503; return e }
export async function claimSellerVerifiedAba(db, order, { verified, env = process.env } = {}) {
  if (!sellerPdfVerifiedAbaReady(env)) return null
  if (verified !== true) throw failure('SELLER_PDF_PAYMENT_NOT_VERIFIED')
  if (!UUID.test(order?.id || '') || typeof order.order_id !== 'string' || !order.order_id ||
      !UUID.test(order?.buyer_id || '')) throw failure('SELLER_PDF_INVALID_ORDER')
  const method = String(order.request_payload?.payment_method || '').toLowerCase()
  if (!['','aba','aba_payway'].includes(method) || order.request_payload?.binance_purchase_id ||
      order.aba_payload?.mode === 'shared_aba_payment_link') return null
  // Legacy non-USD ABA orders retain their existing path. Staged snapshots
  // cannot be non-USD under SQL 69.
  if (order.currency !== 'USD') return null
  const paid = String(order.total_usd ?? '')
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(paid) || Number(paid) <= 0) throw failure('SELLER_PDF_INVALID_AMOUNT')
  const {data,error} = await db.rpc('shadow_seller_pdf_claim_verified_aba_v2', {
    p_order:order.id,p_ref:order.order_id,p_paid:paid,p_currency:order.currency,
  })
  if (error) throw error
  if (!data || data.orderId !== order.id) throw failure('SELLER_PDF_INVALID_CLAIM')
  if (data.state === 'legacy') return null
  if (data.state !== 'claimed' || !['seller','none'].includes(data.allocation) || typeof data.replay !== 'boolean') throw failure('SELLER_PDF_INVALID_CLAIM')
  const result = await db.from('author_store_orders').select('*, items:author_store_order_items(*)')
    .eq('id',order.id).eq('buyer_id',order.buyer_id).maybeSingle()
  if (result.error) throw result.error
  if (!result.data || result.data.id !== order.id || result.data.buyer_id !== order.buyer_id ||
      result.data.payment_status !== 'paid' || !['under_review','confirmed','preparing','shipped','completed'].includes(result.data.status) ||
      !Array.isArray(result.data.items)) throw failure('SELLER_PDF_CLAIM_RELOAD_REQUIRED')
  return result.data
}
