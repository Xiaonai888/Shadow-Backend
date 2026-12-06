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
