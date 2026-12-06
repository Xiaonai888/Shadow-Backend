import {
  referralEpisodeAccountingReady,
  insertReferralAuthorEarnings,
  readReferralCommissionDiamonds,
  referralRevenueBalances,
} from './referralEpisodeAccounting.service.js'

// The existing funded unlock pipeline must be active. Do not enable until
// the canonical unique index, refund/recovery and income reports pass staging.
export function sellerEpisodeAccountingReady(env = process.env) {
  return referralEpisodeAccountingReady(env) && env.SHADOW_SELLER_EPISODE_ACCOUNTING_READY === 'true'
}

// Reuse the existing payout precision, batching and transaction-ID checks.
// Only the fixed, server-only SQL 48 writer changes. No legacy fallback.
// The canonical author-earnings writer selects this helper only under the
// explicit accounting release gate. Keep the flag off until staging passes.
export async function insertSellerAuthorEarnings(db, rows, { env = process.env } = {}) {
  if (!sellerEpisodeAccountingReady(env)) throw new Error('SELLER_EPISODE_ACCOUNTING_NOT_READY')
  if (typeof db?.rpc !== 'function') throw new TypeError('Existing Supabase client required')
  if (!Array.isArray(rows)) throw new Error('SELLER_INVALID_EARNING_BATCH')
  for (const row of rows) {
    const meta = row?.metadata
    if (!meta || typeof meta !== 'object' || Array.isArray(meta) ||
        Object.hasOwn(meta, 'shadow_seller_v1') || Object.hasOwn(meta, 'shadow_referral_v1')) {
      throw new Error('SELLER_INVALID_EARNING_INPUT')
    }
  }
  const result = await insertReferralAuthorEarnings({
    rpc(name, args) {
      if (name !== 'shadow_referral_insert_author_earnings_v1') throw new Error('SELLER_UNEXPECTED_RPC')
      return db.rpc('shadow_seller_insert_author_earnings_v1', args)
    },
  }, rows)
  // Returned rows may be canonical replays. Validate the actual stored
  // allocation rather than reconstructing it using today's author tier.
  for (const row of result) readEpisodeAffiliateAllocation(row)
  return result
}

// Read only canonical SQL-authored author_earnings snapshots, never HTTP input.
// A row must belong to at most one affiliate program. Keep both amounts distinct
// so existing Referral reports are not silently relabeled as Seller income.
export function readEpisodeAffiliateAllocation(row) {
  const meta = row?.metadata
  const hasReferral = meta != null && Object.hasOwn(meta, 'shadow_referral_v1')
  const hasSeller = meta != null && Object.hasOwn(meta, 'shadow_seller_v1')
  if (hasReferral && hasSeller) throw new Error('SELLER_REFERRAL_DOUBLE_ALLOCATION')
  const referralDiamonds = hasReferral ? readReferralCommissionDiamonds(row) : 0
  // SQL 46 uses the same canonical source key, 10% and discount threshold as
  // SQL 37. Reuse its existing validation without mutating the stored row.
  const sellerDiamonds = hasSeller
    ? readReferralCommissionDiamonds({ ...row, metadata: { shadow_referral_v1: meta.shadow_seller_v1 } })
    : 0
  return { referralDiamonds, sellerDiamonds, totalDiamonds: referralDiamonds + sellerDiamonds }
}

export function episodeAffiliateRevenueBalances(row) {
  const { totalDiamonds } = readEpisodeAffiliateAllocation(row)
  const amounts = [row?.net_paid_diamonds, row?.author_earned_diamonds, row?.platform_earned_diamonds]
  if (amounts.some(v => !['number', 'string'].includes(typeof v) || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) return false
  return referralRevenueBalances(...amounts.map(Number), totalDiamonds)
}

// Aggregate canonical earning rows, not purchase request metadata. Preserve the
// separate referral and seller buckets even when a package has both across
// different episodes. Duplicate canonical keys are an accounting error.
export function sumEpisodeAffiliateAllocations(rows) {
  if (!Array.isArray(rows)) throw new Error('SELLER_INVALID_EARNING_BATCH')
  const seen = new Set()
  let referralDiamonds = 0
  let sellerDiamonds = 0
  for (const row of rows) {
    const key = row?.unlock_transaction_id
    if (typeof key !== 'string' || !key.trim() || seen.has(key)) {
      throw new Error('SELLER_INVALID_EARNING_BATCH')
    }
    seen.add(key)
    const allocation = readEpisodeAffiliateAllocation(row)
    referralDiamonds += allocation.referralDiamonds
    sellerDiamonds += allocation.sellerDiamonds
  }
  const totalDiamonds = referralDiamonds + sellerDiamonds
  if (!Number.isFinite(totalDiamonds)) throw new Error('SELLER_INVALID_EARNING_BATCH')
  return { referralDiamonds, sellerDiamonds, totalDiamonds }
}
