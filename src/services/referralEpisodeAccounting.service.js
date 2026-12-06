// Server-only bridge to the previously prepared SQL 54 and 58.
// Do not enable until the payment, funding, refund and reporting cutover is tested.
const TOLERANCE = 0.000001
const EARNINGS_BATCH_SIZE = 500

export function referralEpisodeAccountingReady(env = process.env) {
  return env.SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY === 'true'
}

export function diamondUnlockPurchaseRpcName(ready = referralEpisodeAccountingReady()) {
  return ready === true
    ? 'shadow_referral_commit_funded_unlock_v1'
    : 'commit_diamond_episode_unlock_purchase'
}

// PostgreSQL numeric rounds positive values half up. Avoid binary float rounding
// when supplying the six-decimal payout amounts checked by SQL 37/58.
function decimal(value) {
  const s = String(value)
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s)
  if (!match || (typeof value !== 'number' && typeof value !== 'string')) {
    throw new Error('REFERRAL_INVALID_PAYOUT_NUMBER')
  }
  const [, whole, fraction = '', exponent = '0'] = match
  const scale = fraction.length - Number(exponent)
  if (!Number.isSafeInteger(scale) || Math.abs(scale) > 100 || s.length > 120) {
    throw new Error('REFERRAL_INVALID_PAYOUT_NUMBER')
  }
  const digits = BigInt(whole + fraction)
  return scale >= 0 ? { n: digits, scale } : { n: digits * 10n ** BigInt(-scale), scale: 0 }
}

function productMicros(values, extraScale = 0) {
  let n = 1n
  let scale = extraScale
  for (const value of values) {
    const d = decimal(value)
    n *= d.n
    scale += d.scale
  }
  const shift = scale - 6
  if (shift <= 0) return n * 10n ** BigInt(-shift)
  const divisor = 10n ** BigInt(shift)
  return (n + divisor / 2n) / divisor
}

function microsText(n) {
  return `${n / 1000000n}.${String(n % 1000000n).padStart(6, '0')}`
}

export function prepareReferralEarningRow(row) {
  const gross = productMicros([row.author_earned_diamonds, row.diamond_to_usd_rate])
  const withholding = row.withholding_enabled === true
    ? productMicros([row.author_earned_diamonds, row.diamond_to_usd_rate, row.withholding_percent], 2)
    : 0n
  if (withholding > gross) throw new Error('REFERRAL_INVALID_WITHHOLDING')
  return {
    ...row,
    author_gross_usd: microsText(gross),
    withholding_amount_usd: microsText(withholding),
    author_net_payout_usd: microsText(gross - withholding),
  }
}

// The SQL RPC validates funding evidence, locks the canonical earning, applies
// commission and inserts the earning atomically. Never fall back to a legacy
// insert after an RPC failure: the result may have committed before disconnect.
export async function insertReferralAuthorEarnings(supabase, rows) {
  if (!Array.isArray(rows)) throw new Error('REFERRAL_INVALID_EARNING_BATCH')
  const ids = new Set()
  for (const row of rows) {
    if (!row?.unlock_transaction_id || ids.has(row.unlock_transaction_id)) {
      throw new Error('REFERRAL_INVALID_EARNING_BATCH')
    }
    ids.add(row.unlock_transaction_id)
  }
  const prepared = rows.map(prepareReferralEarningRow)
  const result = []
  for (let offset = 0; offset < prepared.length; offset += EARNINGS_BATCH_SIZE) {
    const batch = prepared.slice(offset, offset + EARNINGS_BATCH_SIZE)
    const { data, error } = await supabase.rpc('shadow_referral_insert_author_earnings_v1', { p_rows: batch })
    if (error) throw error
    const expected = new Set(batch.map(row => row.unlock_transaction_id))
    if (!Array.isArray(data) || data.length !== batch.length || data.some(row => !expected.delete(row?.unlock_transaction_id)) || expected.size) {
      throw new Error('REFERRAL_EARNING_RPC_RESULT_INVALID')
    }
    result.push(...data)
  }
  return result
}

export function normalizeReferralDiamonds(value = 0) {
  if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) {
    throw new Error('REFERRAL_INVALID_COMMISSION_AMOUNT')
  }
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0) throw new Error('REFERRAL_INVALID_COMMISSION_AMOUNT')
  return amount
}

// Read only the SQL-authored snapshot, not purchase request metadata or an
// independently calculated commission. Legacy rows have no snapshot.
export function readReferralCommissionDiamonds(row) {
  const marker = row?.metadata?.shadow_referral_v1
  if (marker === undefined) return 0
  if (!marker || typeof marker !== 'object' || Array.isArray(marker) ||
      !row.unlock_transaction_id || marker.source_unlock_key !== String(row.unlock_transaction_id) ||
      marker.commission_bps !== 1000) {
    throw new Error('REFERRAL_INVALID_EARNING_SNAPSHOT')
  }
  const commission = normalizeReferralDiamonds(marker.commission_diamonds)
  const original = normalizeReferralDiamonds(marker.original_author_diamonds)
  const paid = normalizeReferralDiamonds(row.paid_diamonds)
  const author = normalizeReferralDiamonds(row.author_earned_diamonds)
  const price = normalizeReferralDiamonds(row.original_diamonds)
  if (commission <= 0 || paid <= 0 || paid * 2 <= price || paid > price ||
      Math.abs(commission - paid * 0.1) > TOLERANCE ||
      Math.abs(original - author - commission) > TOLERANCE) {
    throw new Error('REFERRAL_INVALID_EARNING_SNAPSHOT')
  }
  return commission
}

export function sumReferralCommissionDiamonds(rows) {
  return rows.reduce((sum, row) => sum + readReferralCommissionDiamonds(row), 0)
}

export function referralRevenueBalances(net, author, platform, referral = 0) {
  return Math.abs(net - author - platform - normalizeReferralDiamonds(referral)) <= TOLERANCE
}
