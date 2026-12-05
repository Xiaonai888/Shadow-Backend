import { ReferralError,requireReady,verifiedActor,requireUuid } from './referralPolicy.service.js'
import { createVerifiedPaymentRepository } from './referralVerifiedPaymentRepository.service.js'
export function paymentProfileView(p){return p?{id:p.id,bank_name:p.bank_name,account_name:p.account_name,verified_at:p.verified_at}:null}
export function canonicalRate(value){
  if(typeof value!=='string'||!/^(0|[1-9]\d{0,11})(\.\d{1,12})?$/.test(value)||!/[1-9]/.test(value))throw new ReferralError('REFERRAL_INVALID_CONVERSION_RATE',503)
  return value
}
function verifiedText(v,min,max){if(typeof v!=='string'||v.trim().length<min||v.trim().length>max||/[\x00-\x1f\x7f]/.test(v))throw new ReferralError('REFERRAL_PAYMENT_PROFILE_INVALID');return v.trim()}
export function createReferralPaymentProfileService({ready=false,authenticate,withTransaction,loadCanonicalRate,verifyPrivateQr}={}){
  const auth=async ctx=>{requireReady(ready);return verifiedActor(authenticate,ctx)}
  return Object.freeze({
    async terms(ctx){const user=await auth(ctx);return withTransaction(async t=>{
      const db=createVerifiedPaymentRepository(t);await db.enabled();const p=await db.profile(user)
      const usdPerDiamond=canonicalRate(await loadCanonicalRate(t,user))
      return {verified:!!p,usdPerDiamond,paymentLabel:p?`${p.bank_name} · ${p.account_name}`:null,profile:paymentProfileView(p)}
    })},
    async save(ctx,{uploadId}={}){const user=await auth(ctx);const id=requireUuid(uploadId);return withTransaction(async t=>{
      const db=createVerifiedPaymentRepository(t);await db.enabled()
      // Shared verifier must establish user ownership, bank/account data, immutable private QR and retained storage.
      const v=await verifyPrivateQr(t,{userId:user,uploadId:id,purpose:'referral_payment_profile'})
      if(v?.verified!==true||v.userId!==user||v.uploadId!==id||v.private!==true||v.immutable!==true)throw new ReferralError('REFERRAL_PAYMENT_PROFILE_UNVERIFIED',403)
      const key=verifiedText(v.objectKey,4,500)
      if(/(^\/|:\/\/|[?#]|\.\.)/.test(key))throw new ReferralError('REFERRAL_PAYMENT_PROFILE_INVALID')
      return paymentProfileView(await db.saveProfile({user,bank:verifiedText(v.bankName,1,120),account:verifiedText(v.accountName,2,150),key,verifier:requireUuid(v.verifierId)}))
    })},
  })
}
