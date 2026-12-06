// Staging-only pure policy: no API call, writes, payout, or provider verification.
// The actual payment writer must independently verify canonical source records.
function cents(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,9})\.\d{2}$/.test(value)) throw new Error('SELLER_PDF_INVALID_AMOUNT')
  const [whole, fraction] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction)
}
function usd(value) { return `${value / 100n}.${String(value % 100n).padStart(2, '0')}` }
export function quoteSellerPdfCentCompatible({ originalUsd, paidUsd, authorUsd, platformUsd, source = 'author_store' } = {}) {
  const original = cents(originalUsd), paid = cents(paidUsd), author = cents(authorUsd), platform = cents(platformUsd)
  if (paid > original || author + platform !== paid) throw new Error('SELLER_PDF_INVALID_ALLOCATION')
  if (source !== 'author_store' || paid === 0n || paid * 2n <= original || author * 10n < paid) return Object.freeze({ eligible: false, reason: 'ineligible' })
  if (paid % 10n !== 0n) return Object.freeze({ eligible: false, reason: 'fractional_cent_policy_required', exactCommissionUsd: `${paid / 1000n}.${String(paid % 1000n).padStart(3, '0')}` })
  const commission = paid / 10n
  return Object.freeze({ eligible: true, commissionUsd: usd(commission), authorNetUsd: usd(author - commission), platformUsd })
}
// All amounts above use integer cents; no floating-point rounding or silent
// adjustment. A quote is not proof of payment or a promise of commission.

// V2 follows SQL 67: commission is exactly 10% of paid price, and the
// canonical Stage and effective episode revenue share are independent of the
// existing PDF fee split. The caller must obtain both shares from trusted
// purchase-time records. This pure quote must NOT be used to mark orders paid.
// Keep the old staging quote above for regression tests of SQL 64/65 only.
function milliUsd(value) {
  return `${value / 1000n}.${String(value % 1000n).padStart(3, '0')}`
}
export function quoteSellerPdfFundingV2({ originalUsd, paidUsd, authorUsd, platformUsd,
  stageSharePercent, effectiveAuthorSharePercent, source = 'author_store' } = {}) {
  const original = cents(originalUsd), paid = cents(paidUsd)
  const author = cents(authorUsd) * 10n, platform = cents(platformUsd) * 10n
  if (original === 0n || paid > original || author + platform !== paid * 10n) {
    throw new Error('SELLER_PDF_INVALID_ALLOCATION')
  }
  const none = reason => Object.freeze({ eligible: false, fundingSource: 'none', reason,
    commissionUsd: '0.000', authorNetUsd: milliUsd(author), platformNetUsd: milliUsd(platform), centCompatible: true })
  if (source !== 'author_store') return none('source_excluded')
  const stage = stageSharePercent, share = effectiveAuthorSharePercent
  if (typeof stage !== 'number' || typeof share !== 'number' || !Number.isFinite(stage) ||
      !Number.isFinite(share) || stage < 0 || stage > 100 || share < stage || share > 100) {
    return none('stage_or_share_unverified')
  }
  if (paid * 2n <= original) return none('discount_excluded')
  if (stage < 50 || share < 50) return none('stage_below_50')
  const fundingSource = share === 50 ? 'platform' : 'author'
  // A cent of paid price contributes one thousandth of a dollar in commission.
  const commission = paid
  if ((fundingSource === 'author' ? author : platform) < commission) return none('funding_insufficient')
  const authorNet = author - (fundingSource === 'author' ? commission : 0n)
  const platformNet = platform - (fundingSource === 'platform' ? commission : 0n)
  return Object.freeze({ eligible: true, fundingSource, reason: 'eligible',
    commissionUsd: milliUsd(commission), authorNetUsd: milliUsd(authorNet), platformNetUsd: milliUsd(platformNet),
    // A true quote may still be unrepresentable in current cent-based payouts.
    // The payment adapter MUST NOT settle until this is true or exact fractional
    // accounting has been implemented across all payout/refund consumers.
    centCompatible: commission % 10n === 0n })
}
