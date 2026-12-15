import {
  REFERRAL_WELCOME_GIFT,
  isReferralWelcomeGiftMail,
} from './referralWelcomeGiftPolicy.service.js'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const CLAIM_RPC = 'shadow_referral_welcome_gift_claim_v1'

function failure(code, status) {
  return Object.assign(new Error(code), { code, status })
}

function uuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw failure('REFERRAL_WELCOME_GIFT_INVALID_ID', 400)
  }
  return value.toLowerCase()
}

// Future database RPC contract: verify owner and eligibility, lock the gift,
// grant both currencies, write durable receipt and mark mail claimed in ONE
// transaction. No fallback to the legacy non-atomic Mail claim path.
// The RPC is not installed by this file. Do not wire it until SQL is verified.
export function createReferralWelcomeGiftService(db) {
  if (typeof db?.rpc !== 'function') {
    throw failure('REFERRAL_WELCOME_GIFT_NOT_READY', 503)
  }

  return Object.freeze({
    async claim({ userId, mailId } = {}) {
      const user = uuid(userId)
      const id = uuid(mailId)
      let response
      try {
        response = await db.rpc(CLAIM_RPC, { p_user_id: user, p_mail_id: id })
      } catch {
        throw failure('REFERRAL_WELCOME_GIFT_CLAIM_FAILED', 503)
      }
      const { data, error } = response ?? {}
      if (error) {
        if (error.message === 'REFERRAL_WELCOME_GIFT_NOT_FOUND') {
          throw failure('REFERRAL_WELCOME_GIFT_NOT_FOUND', 404)
        }
        throw failure('REFERRAL_WELCOME_GIFT_CLAIM_FAILED', 503)
      }
      const mail = data?.mail
      if (data?.ok !== true || typeof data.already_claimed !== 'boolean' ||
          data.coins !== REFERRAL_WELCOME_GIFT.coins ||
          data.vouchers !== REFERRAL_WELCOME_GIFT.vouchers ||
          mail?.id !== id || mail?.user_id !== user ||
          !isReferralWelcomeGiftMail(mail) ||
          mail.action_type !== 'claim' || mail.mail_type !== 'reward' ||
          typeof mail.claimed_at !== 'string' ||
          !Number.isFinite(Date.parse(mail.claimed_at))) {
        throw failure('REFERRAL_WELCOME_GIFT_INVALID_RESPONSE', 503)
      }
      return data
    },
  })
}
