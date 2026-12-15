import { REFERRAL_WELCOME_GIFT as gift } from './referralWelcomeGiftPolicy.service.js'
import { ReferralError, requireUuid, referralCode } from './referralPolicy.service.js'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const status = Object.freeze({REFERRAL_DISABLED:503,REFERRAL_ACCOUNT_NOT_ELIGIBLE:403,REFERRAL_BINDING_NOT_ELIGIBLE:403,REFERRAL_CODE_INVALID:400,REFERRAL_SELF_BIND:400,REFERRAL_ALREADY_BOUND:409,REFERRAL_EXPLICIT_CONSENT_REQUIRED:400})
// Inert until mounted. Never retry/fall back to the old binding RPC after failure.
export function createReferralWelcomeGiftBinding(db) {
  if (typeof db?.rpc !== 'function') throw new ReferralError('REFERRAL_NOT_READY',503)
  return async ({userId,code,consent}={}) => {
    const user=requireUuid(userId), canonical=referralCode(code)
    if(consent!==true) throw new ReferralError('REFERRAL_EXPLICIT_CONSENT_REQUIRED',400)
    let result
    try { result=await db.rpc('shadow_referral_bind_welcome_gift_v1',{p_user:user,p_code:canonical,p_consent:true}) }
    catch { throw new ReferralError('REFERRAL_OPERATION_FAILED',503) }
    const {data,error}=result??{}
    if(error) {
      if(Object.hasOwn(status,error.message)) throw new ReferralError(error.message,status[error.message])
      throw new ReferralError('REFERRAL_OPERATION_FAILED',503)
    }
    const g=data?.welcomeGift
    if(data?.everBound!==true || !Number.isFinite(Date.parse(data.linkedAt)) || !Number.isFinite(Date.parse(data.expiresAt)) ||
      typeof g?.mailId!=='string' || !UUID.test(g.mailId) || g.coins!==gift.coins || g.vouchers!==gift.vouchers || typeof g.claimed!=='boolean') {
      throw new ReferralError('REFERRAL_INVALID_DATABASE_RESPONSE',503)
    }
    return data
  }
}
