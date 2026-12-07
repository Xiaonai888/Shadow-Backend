// Preserve the server-verified original PDF price at checkout for future
// Affiliate settlement. No payment, wallet, eligibility or entitlement writes.
// Never build this snapshot from the browser cart or today's product price at
// settlement. Existing checkout/promotion verification remains authoritative.
function priceCents(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const text = String(value).trim()
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}

// Called by the two existing server-side checkout builders with their already
// priced items and canonical attribution. Never changes payable amounts or
// the old attribution source/promotion fields. An unprovable price produces
// no new snapshot, rather than blocking a normal purchase or guessing a price.
export function attachSellerPdfCheckoutPriceSnapshots(attribution, orderItems) {
  if (!attribution || !Array.isArray(attribution.items) || !Array.isArray(orderItems) ||
      attribution.items.length !== orderItems.length) return attribution
  const seen = new Set()
  const repeated = new Set()
  for (const item of orderItems) {
    const id = String(item?.product_id || '')
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  return {
    ...attribution,
    items: attribution.items.map((entry, index) => {
      const item = orderItems[index]
      if (!entry || !item || entry.product_type !== 'pdf' ||
          String(item.product_type || '').toLowerCase() !== 'pdf' ||
          !entry.product_id || entry.product_id !== String(item.product_id) ||
          repeated.has(entry.product_id) || item.quantity !== 1 || entry.quantity !== 1) return entry
      const original = priceCents(item.seller_original_price_usd)
      const authorPrice = priceCents(item.seller_author_price_usd)
      const paid = priceCents(item.unit_price_usd)
      if (original === null || authorPrice === null || paid === null ||
          paid > authorPrice || authorPrice > original ||
          priceCents(item.total_usd) !== paid || priceCents(entry.unit_price_usd) !== paid) return entry
      if (entry.source === 'author_store') {
        if (item.discover_promotion_snapshot || paid !== authorPrice) return entry
      } else if (entry.source === 'discover_promotion') {
        const promo = item.discover_promotion_snapshot
        if (!promo || priceCents(promo.original_price_usd) !== original ||
            priceCents(promo.author_price_usd) !== authorPrice ||
            priceCents(promo.promotion_price_usd) !== paid ||
            priceCents(entry.original_price_usd) !== original ||
            priceCents(entry.author_price_usd) !== authorPrice) return entry
      } else return entry
      return {
        ...entry,
        seller_price_snapshot_v1: {
          original_price_usd: original / 100,
          author_price_usd: authorPrice / 100,
          paid_price_usd: paid / 100,
        },
      }
    }),
  }
}

// Single isolated staging switch. Never run concurrently with the older ABA
// PayWay bridge. Existing production checkout must not acquire extra DB reads.
export function sellerPdfSharedAbaStagingReady(env = process.env) {
  return env.SHADOW_DEPLOYMENT_ENV === 'staging' &&
    env.SHADOW_SELLER_PDF_SHARED_ABA_STAGING === 'true' &&
    env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE !== 'true' &&
    env.SHADOW_SELLER_PDF_ACCOUNTING_READY !== 'true'
}
// Production must use the existing accounting flag, not a staging override.
// Only enable after the private RPC is granted and the provider hooks are installed.
export function sellerPdfProductionReady(env = process.env) {
  return env.SHADOW_DEPLOYMENT_ENV === 'production' &&
    env.SHADOW_SELLER_PDF_ACCOUNTING_READY === 'true' &&
    env.SHADOW_SELLER_PDF_SHARED_ABA_STAGING !== 'true' &&
    env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE !== 'true'
}
function sellerPdfCheckoutMode(env) {
  if (sellerPdfProductionReady(env)) return 'production'
  if (sellerPdfSharedAbaStagingReady(env)) return 'staging'
  return null
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
function invalid(code) { const error = new Error(code); error.statusCode = 503; return error }

// Obtain the canonical stage/share from the existing author revenue service,
// not from the buyer, PDF fee rate, or mutable product price. Snapshot at
// checkout creation, before returning the payment link. No historical backfill.
export async function attachSellerPdfCheckoutFundingSnapshot(attribution, orderItems, {
  authorPageId, resolveShare, env = process.env,
} = {}) {
  const priced = attachSellerPdfCheckoutPriceSnapshots(attribution, orderItems)
  const runtimeMode = sellerPdfCheckoutMode(env)
  if (!runtimeMode || !Array.isArray(priced?.items) ||
      !priced.items.length || !priced.items.every(item => item?.product_type === 'pdf') ||
      !priced.items.some(item => item.source === 'author_store' && item.seller_price_snapshot_v1 &&
        item.seller_price_snapshot_v1.paid_price_usd * 2 > item.seller_price_snapshot_v1.original_price_usd)) return priced
  if (!uuid.test(authorPageId || '') || typeof resolveShare !== 'function') throw invalid('SELLER_PDF_SHARE_RESOLVER_REQUIRED')
  const share = await resolveShare(authorPageId)
  if (!share || share.authorPageId !== authorPageId || !uuid.test(share.authorUserId || '') ||
      typeof share.stageSharePercent !== 'number' || typeof share.effectiveAuthorSharePercent !== 'number' ||
      !Number.isFinite(share.stageSharePercent) || !Number.isFinite(share.effectiveAuthorSharePercent) ||
      share.stageSharePercent < 0 || share.effectiveAuthorSharePercent < share.stageSharePercent ||
      share.effectiveAuthorSharePercent > 100 ||
      !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/.test(String(share.usdPerDiamond)) ||
      Number(share.usdPerDiamond) <= 0 || !Number.isFinite(Date.parse(share.capturedAt))) {
    throw invalid('SELLER_PDF_INVALID_SHARE_SNAPSHOT')
  }
  return { ...priced, seller_funding_snapshot_v3: {
    version: 3, runtime_mode: runtimeMode, author_page_id: share.authorPageId, author_user_id: share.authorUserId,
    stage_share_percent: share.stageSharePercent, author_share_percent: share.effectiveAuthorSharePercent,
    usd_per_diamond: String(share.usdPerDiamond), captured_at: share.capturedAt,
  } }
}

// Called only after the existing ABA bot validated merchant, persisted the
// bank alert, and found exactly one matching order across payment systems.
// SQL independently checks the durable receipt and locks the paid transition.
// Never fall back after an uncertain RPC/reload error.
export async function claimSellerSharedAba(db, order, receipt, matchWindowMinutes, { env = process.env } = {}) {
  const snapshot = order?.request_payload?.checkout_attribution?.seller_funding_snapshot_v3
  if (!snapshot || order.request_payload.payment_method !== 'aba_payment_link' ||
      order.aba_payload?.mode !== 'shared_aba_payment_link') return null
  // Once a production checkout was issued, drain it through its original
  // atomic path even if the issue-new-checkouts flag is switched off. The DB
  // policy is the commission authority; retain the RPC grant while draining.
  // Never silently use the legacy writer for a production snapshot.
  if (snapshot.runtime_mode === 'production') {
    if (env.SHADOW_DEPLOYMENT_ENV !== 'production' || snapshot.version !== 3 ||
        env.SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE === 'true' ||
        env.SHADOW_SELLER_PDF_SHARED_ABA_STAGING === 'true') throw invalid('SELLER_PDF_RUNTIME_MODE_CONFLICT')
  } else {
    if (!sellerPdfSharedAbaStagingReady(env)) return null
    if (snapshot.runtime_mode !== undefined && snapshot.runtime_mode !== 'staging') throw invalid('SELLER_PDF_RUNTIME_MODE_CONFLICT')
  }
  if (!uuid.test(order.id || '') || !uuid.test(order.buyer_id || '') || !uuid.test(receipt?.id || '') ||
      !Number.isInteger(matchWindowMinutes) || matchWindowMinutes < 3 || matchWindowMinutes > 120 ||
      typeof receipt.trx_id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(receipt.trx_id)) {
    throw invalid('SELLER_PDF_INVALID_TELEGRAM_CLAIM')
  }
  const {data,error} = await db.rpc('shadow_seller_pdf_claim_shared_aba_v3', {
    p_order: order.id, p_receipt: receipt.id, p_ref: receipt.trx_id, p_window_minutes: matchWindowMinutes,
  })
  if (error) throw error
  if (!data || data.orderId !== order.id || data.state !== 'claimed' || typeof data.replay !== 'boolean') {
    throw invalid('SELLER_PDF_INVALID_TELEGRAM_CLAIM_RESULT')
  }
  const result = await db.from('author_store_orders').select('*, items:author_store_order_items(*)')
    .eq('id',order.id).eq('buyer_id',order.buyer_id).maybeSingle()
  if (result.error) throw result.error
  if (!result.data || result.data.id !== order.id || result.data.buyer_id !== order.buyer_id ||
      result.data.payment_status !== 'paid' || !['under_review','confirmed','preparing','shipped','completed'].includes(result.data.status) ||
      !Array.isArray(result.data.items) || !result.data.items.length) throw invalid('SELLER_PDF_TELEGRAM_RELOAD_REQUIRED')
  return result.data
}

// Exact thousandths of USD for 10% of a cent-priced PDF.
export function sellerPdfMoneyMills(value) {
  const raw = String(value ?? 0)
  const match = /^(-?)(0|[1-9]\d{0,14})(?:\.(\d{1,3})0*)?$/.exec(raw)
  if (!match) throw invalid('SELLER_PDF_INVALID_FINANCE_PRECISION')
  const mills = BigInt(match[2]) * 1000n + BigInt((match[3] || '').padEnd(3,'0'))
  return match[1] ? -mills : mills
}
export function sellerPdfMillsToCents(mills, { spendable = false } = {}) {
  if (typeof mills !== 'bigint') throw invalid('SELLER_PDF_INVALID_FINANCE_PRECISION')
  // For available balances, leave the sub-cent remainder in the account.
  // For display-only totals round once, not per sale.
  const cents = spendable ? (mills < 0n ? 0n : mills / 10n)
    : (mills < 0n ? -((-mills + 5n) / 10n) : (mills + 5n) / 10n)
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < -BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('SELLER_PDF_FINANCE_OVERFLOW')
  return Number(cents)
}

// Preserve historical legacy per-order rounding while honoring every committed
// v3 settlement (including a negative platform subsidy) after a flag rollback.
// Staging's existing all-exact mode is retained for regression testing.
export function sellerPdfFinanceOrderMills(order, { exactLegacy = false, legacyCents } = {}) {
  if (!order || typeof legacyCents !== 'function') throw invalid('SELLER_PDF_INVALID_FINANCE_PRECISION')
  const exact = exactLegacy || order.seller_accounting?.version === 3
  const toMills = exact ? sellerPdfMoneyMills : value => {
    const cents = legacyCents(value)
    if (!Number.isSafeInteger(cents)) throw invalid('SELLER_PDF_INVALID_FINANCE_PRECISION')
    return BigInt(cents) * 10n
  }
  return {
    platformMills: toMills(order.platform_fee_usd),
    earnedMills: toMills(order.author_income_usd) + toMills(order.delivery_fee_usd),
  }
}
