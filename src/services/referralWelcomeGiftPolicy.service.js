// Referral welcome gift: independent from referrer milestone rewards.
// This module is inert until wired into the existing referral/mail flow.
export const REFERRAL_WELCOME_GIFT = Object.freeze({
  referenceId: 'referral_welcome_gift_v1',
  coins: 20_000,
  vouchers: 100,
})

export function isReferralWelcomeGiftMail(mail) {
  return mail?.reference_id === REFERRAL_WELCOME_GIFT.referenceId
}

export function isUnclaimedReferralWelcomeGift(mail) {
  return isReferralWelcomeGiftMail(mail) && mail.claimed_at == null
}

// Use the same predicate when protecting unclaimed mail from retention.
// Database retention/count RPCs must also be updated in the integration stage.
export function canExpireReaderMail(mail) {
  return !isUnclaimedReferralWelcomeGift(mail)
}
