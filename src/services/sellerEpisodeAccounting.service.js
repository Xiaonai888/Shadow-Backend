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

// V2 funding snapshots validate both debits and the purchase-time share.
// Historical V1 rows still use the unchanged author-funded validator.
const TOLERANCE = 0.000001
function snapshotAmount(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '' ||
      !Number.isFinite(Number(value)) || Number(value) < 0) {
    throw new Error('SELLER_INVALID_FUNDING_SNAPSHOT')
  }
  return Number(value)
}
function readSellerV2Commission(row, marker) {
  const invalid = () => { throw new Error('SELLER_INVALID_FUNDING_SNAPSHOT') }
  if (!marker || marker.policy_version !== 2 || marker.commission_bps !== 1000 ||
      !row.unlock_transaction_id || marker.source_unlock_key !== String(row.unlock_transaction_id)) invalid()
  const paid = snapshotAmount(row.paid_diamonds)
  const price = snapshotAmount(row.original_diamonds)
  const commission = snapshotAmount(marker.commission_diamonds)
  const stage = snapshotAmount(marker.stage_share_percent)
  const share = snapshotAmount(marker.author_share_percent)
  const author = snapshotAmount(row.author_earned_diamonds)
  const platform = snapshotAmount(row.platform_earned_diamonds)
  const originalAuthor = snapshotAmount(marker.original_author_diamonds)
  const originalPlatform = snapshotAmount(marker.original_platform_diamonds)
  const net = snapshotAmount(row.net_paid_diamonds)
  const expectedFunding = share === 50 ? 'platform' : 'author'
  const authorDebit = expectedFunding === 'author' ? commission : 0
  const platformDebit = expectedFunding === 'platform' ? commission : 0
  if (paid <= 0 || paid > price || paid * 2 <= price || commission <= 0 ||
      Math.abs(commission - paid * 0.1) > TOLERANCE ||
      stage < 50 || stage > 100 || share < stage || share > 100 ||
      share !== snapshotAmount(row.author_share_percent) ||
      marker.funding_source !== expectedFunding ||
      originalAuthor < authorDebit || originalPlatform < platformDebit ||
      Math.abs(originalAuthor - author - authorDebit) > TOLERANCE ||
      Math.abs(originalPlatform - platform - platformDebit) > TOLERANCE ||
      Math.abs(originalAuthor + originalPlatform - net) > TOLERANCE ||
      net > paid + TOLERANCE ||
      Math.abs(author + platform + commission - net) > TOLERANCE) invalid()
  return commission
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
  const marker = meta?.shadow_seller_v1
  const sellerDiamonds = hasSeller
    ? marker && (Object.hasOwn(marker, 'policy_version') || Object.hasOwn(marker, 'funding_source'))
      ? readSellerV2Commission(row, marker)
      : readReferralCommissionDiamonds({ ...row, metadata: { shadow_referral_v1: marker } })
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
