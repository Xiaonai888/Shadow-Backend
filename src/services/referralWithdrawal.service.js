import { ReferralError, requireReady, verifiedActor, requestKey, requireUuid, withdrawalQuote, pageNumber, withdrawalStatus, paged } from './referralPolicy.service.js'
import { createReferralRepository, withdrawalView } from './referralRepository.service.js'
// Reuse canonical Bank QR/profile and admin passkey services via trusted adapters.
// No auto-requests; no bank transfer here; no raw profile passed from the client.
// loadRequestByKey must lock the user's wallet FIRST (same lock order as SQL 13)
// and return a previous accepted request, if present, for stable retry snapshots.
export function createReferralWithdrawalService({ready=false,authenticate,authorizeAdmin,execute,withTransaction,loadRequestByKey,loadPaymentTerms,checkWithdrawalRisk,verifyAdminAction}={}) {
  const auth=async context=>{requireReady(ready);return verifiedActor(authenticate,context)}
  const admin=async(context,permission)=>{
    requireReady(ready)
    if(typeof authorizeAdmin!=='function') throw new ReferralError('REFERRAL_NOT_READY',503)
    const actor=await authorizeAdmin(context,permission)
    if(actor?.authorized!==true) throw new ReferralError('REFERRAL_FORBIDDEN',403)
    return requireUuid(actor.userId)
  }
  const tx=fn=>{if(typeof withTransaction!=='function') throw new ReferralError('REFERRAL_NOT_READY',503);return withTransaction(fn)}
  return Object.freeze({
    async request(context,{diamonds,key}={}) {
      const u=await auth(context); const k=requestKey(key)
      if(![loadRequestByKey,loadPaymentTerms,checkWithdrawalRisk].every(f=>typeof f==='function')) throw new ReferralError('REFERRAL_NOT_READY',503)
      return tx(async t=>{
        const db=createReferralRepository(t.execute)
        const previous=await loadRequestByKey(t,u,k)
        if(previous){
          const quote=withdrawalQuote(diamonds,previous.usd_per_diamond)
          // Compare canonical decimal text, not floating point.
          const original=withdrawalQuote(previous.diamonds,previous.usd_per_diamond)
          if(previous.user_id!==u || quote.diamonds!==original.diamonds) throw new ReferralError('REFERRAL_WITHDRAWAL_REPLAY_MISMATCH',409)
          return withdrawalView(previous)
        }
        await db.requireEnabled()
        if(await checkWithdrawalRisk(t,u)!==true) throw new ReferralError('REFERRAL_WITHDRAWAL_REVIEW_REQUIRED',403)
        const terms=await loadPaymentTerms(t,u) // verified user's bank profile, server-side conversion rate
        if(terms?.verified!==true || !terms.profile || typeof terms.profile!=='object' || Array.isArray(terms.profile) || !Object.keys(terms.profile).length) throw new ReferralError('REFERRAL_PAYMENT_PROFILE_REQUIRED',400)
        const quote=withdrawalQuote(diamonds,terms.usdPerDiamond)
        return db.request({user:u,key:k,diamonds:quote.diamonds,usdPerDiamond:quote.usdPerDiamond,profile:terms.profile})
      })
    },
    async history(context,page=1){const u=await auth(context);const p=pageNumber(page);return paged(await createReferralRepository(execute).withdrawals(u,p),p)},
    async cancel(context,id){const u=await auth(context);return tx(t=>createReferralRepository(t.execute).resolve({user:u,id:requireUuid(id),target:'cancelled',actor:u}))},
    async adminList(context,page=1,status='open'){
      await admin(context,'referral.withdrawal.read');const p=pageNumber(page)
      return paged(await createReferralRepository(execute).adminWithdrawals(p,withdrawalStatus(status)),p)
    },
    async adminResolve(context,{id,userId,target,reference=null,note=null}={}){
      const actor=await admin(context,'referral.withdrawal.manage');const user=requireUuid(userId);const requestId=requireUuid(id)
      if(!['processing','completed','rejected'].includes(target)) throw new ReferralError('REFERRAL_WITHDRAWAL_INVALID_ACTION')
      if(target==='completed'&&(typeof reference!=='string'||reference.trim().length<4||reference.trim().length>120)) throw new ReferralError('REFERRAL_PAYMENT_REFERENCE_REQUIRED')
      if(target!=='completed'&&reference!==null) throw new ReferralError('REFERRAL_UNEXPECTED_PAYMENT_REFERENCE')
      if(note!==null&&(typeof note!=='string'||note.length>1000)) throw new ReferralError('REFERRAL_INVALID_NOTE')
      if(typeof verifyAdminAction!=='function') throw new ReferralError('REFERRAL_NOT_READY',503)
      return tx(async t=>{
        // Adapter must verify admin passkey/permission and actual payment proof;
        // on rejection of processing request, confirm bank payment was NOT sent.
        // Must lock wallet then request, and verify request owner and payment reference.
        const operation={user,id:requestId,target,actor,reference:reference?.trim()??null,note}
        if(await verifyAdminAction(t,context,operation)!==true) throw new ReferralError('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
        return createReferralRepository(t.execute).resolve(operation)
      })
    },
  })
}
