// Public UI hints for the existing Referral routes, independent of Seller.
// Database policies, authenticated routes, wallet checks and QR validation
// remain authoritative. No credentials, user data, DB requests or writes.
export function resolveReferralBrowserCapabilities(env = process.env) {
  const readReady = env.SHADOW_REFERRAL_READ_API_READY === 'true'
  const writesReady = readReady && env.SHADOW_REFERRAL_WRITE_API_READY === 'true'
  const qrReady = readReady && env.SHADOW_REFERRAL_QR_REVIEW_READY === 'true'
  const withdrawalReady = writesReady && qrReady &&
    env.SHADOW_REFERRAL_WITHDRAWAL_READY === 'true'
  return Object.freeze({ readReady, writesReady, qrReady, withdrawalReady })
}
