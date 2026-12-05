import {ReferralError,requireReady,verifiedActor,requireUuid,requestKey,diamondAmount,withdrawalQuote,pageNumber,withdrawalStatus,paged} from './referralPolicy.service.js'
import {withdrawalView} from './referralRepository.service.js'
import {canonicalRate} from './referralPaymentProfile.service.js'
import {createVerifiedPaymentRepository} from './referralVerifiedPaymentRepository.service.js'
const fail=(code,status=403)=>{throw new ReferralError(code,status)}
const mustFind=r=>{if(!r)fail('REFERRAL_WITHDRAWAL_NOT_FOUND',404);return r}
const adminView=r=>({...withdrawalView(r),user_id:r.user_id})
export function createVerifiedReferralWithdrawalService({ready=false,authenticate,authorizeAdmin,withTransaction,loadCanonicalRate,checkWithdrawalRisk,verifyOwnerPin,verifyBankPayment,claimPayment,verifyNoPayment,signPrivateQr}={}){
  const auth=async ctx=>{requireReady(ready);return verifiedActor(authenticate,ctx)}
  const admin=async(ctx,permission)=>{requireReady(ready);const a=await authorizeAdmin(ctx,permission);if(a?.authorized!==true)fail('REFERRAL_FORBIDDEN');return requireUuid(a.userId)}
  const run=fn=>withTransaction(t=>fn(t,createVerifiedPaymentRepository(t)))
  return Object.freeze({
    async request(ctx,{diamonds,key}={}){const user=await auth(ctx);const k=requestKey(key);const d=diamondAmount(diamonds)
      return run(async(t,db)=>{const previous=await db.lockForRequest(user,k)
        if(previous){if(d.n!==diamondAmount(previous.diamonds).n)fail('REFERRAL_WITHDRAWAL_REPLAY_MISMATCH',409);return withdrawalView(previous)}
        await db.enabled();if(await checkWithdrawalRisk(t,user)!==true)fail('REFERRAL_WITHDRAWAL_REVIEW_REQUIRED')
        const quote=withdrawalQuote(d.text,canonicalRate(await loadCanonicalRate(t,user)))
        return withdrawalView(await db.request({user,key:k,diamonds:quote.diamonds,rate:quote.usdPerDiamond}))
      })},
    async history(ctx,page=1){const user=await auth(ctx);const p=pageNumber(page);return run(async(t,db)=>paged(await db.history(user,p),p))},
    async cancel(ctx,id){const user=await auth(ctx);return run(async(t,db)=>withdrawalView(await db.resolve({user,id:requireUuid(id),target:'cancelled',actor:user,note:null})))},
    async adminList(ctx,page=1,status='open'){await admin(ctx,'referral.withdrawal.read');const p=pageNumber(page);return run(async(t,db)=>paged(await db.adminList(p,withdrawalStatus(status)),p))},
    async adminDetail(ctx,id){const actor=await admin(ctx,'referral.withdrawal.read');return run(async(t,db)=>{
      const r=mustFind(await db.detail(requireUuid(id)));const p=r.payment_profile_snapshot
      // Never return a raw object key or a public permanent URL.
      if(!p?.profile_id||typeof p.qr_object_key!=='string')fail('REFERRAL_PAYMENT_PROFILE_REQUIRED',409)
      const signed=await signPrivateQr(t,{actorId:actor,userId:r.user_id,requestId:r.id,objectKey:p.qr_object_key,purpose:'referral_withdrawal'})
      let url;try{url=new URL(signed?.url)}catch{fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503)}
      if(signed?.authorized!==true||url.protocol!=='https:'||url.username||url.password||!Number.isFinite(signed.expiresAt)||signed.expiresAt<=Date.now()||signed.expiresAt>Date.now()+300000)fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503)
      return {...adminView(r),payment_profile:{id:p.profile_id,bank_name:p.bank_name,account_name:p.account_name,qr_url:url.href,expires_at:new Date(signed.expiresAt).toISOString()}}
    })},
    async adminResolve(ctx,{id,userId,target,reference=null,note=null}={}){
      const actor=await admin(ctx,'referral.withdrawal.manage');const user=requireUuid(userId);const requestId=requireUuid(id)
      if(!['processing','completed','rejected'].includes(target))fail('REFERRAL_WITHDRAWAL_INVALID_ACTION',400)
      if(note!==null&&(typeof note!=='string'||note.length>1000))fail('REFERRAL_INVALID_NOTE',400)
      if(target==='completed'&&(typeof reference!=='string'||reference.trim().length<4||reference.trim().length>120))fail('REFERRAL_PAYMENT_REFERENCE_REQUIRED',400)
      if(target!=='completed'&&reference!==null)fail('REFERRAL_UNEXPECTED_PAYMENT_REFERENCE',400)
      const pin=ctx?.body?.passkey_pin
      if(typeof pin!=='string'||!/^\d{6}$/.test(pin)||await verifyOwnerPin(ctx,{actorId:actor,pin,purpose:'referral_withdrawal',requestId,target})!==true)fail('REFERRAL_ADMIN_VERIFICATION_REQUIRED')
      return run(async(t,db)=>{
        const r=mustFind(await db.lockedRequest(user,requestId))
        if(target==='completed'){
          if(!['processing','completed'].includes(r.status))fail('REFERRAL_WITHDRAWAL_INVALID_TRANSITION',409)
          if(ctx?.body?.transfer_confirmed!==true)fail('REFERRAL_PAYMENT_PROOF_REQUIRED',400)
          const proofId=requireUuid(ctx?.body?.proof_id);const ref=reference.trim();const profileId=requireUuid(r.payment_profile_snapshot?.profile_id)
          const expected={source:'referral',requestId,userId:user,actorId:actor,proofId,reference:ref,amountUsd:r.amount_usd,profileId}
          // Independent bank verification, not the UI checkbox. Must match payee and exact amount.
          const v=await verifyBankPayment(t,expected)
          if(v?.verified!==true||v.payeeMatched!==true||v.currency!=='USD'||v.requestId!==requestId||v.userId!==user||v.profileId!==profileId||v.proofId!==proofId||v.reference!==ref||v.amountUsd!==r.amount_usd)fail('REFERRAL_PAYMENT_PROOF_INVALID')
          // Shared claim must be atomic in this transaction and idempotent for this source/request only.
          if(await claimPayment(t,expected)!==true)fail('REFERRAL_PAYMENT_REFERENCE_CONFLICT',409)
          return withdrawalView(await db.confirm({user,id:requestId,actor,proofId,reference:ref,amountUsd:r.amount_usd,note}))
        }
        if(r.status===target)return withdrawalView(r)
        if(target==='processing'&&r.status!=='pending'||target==='rejected'&&!['pending','processing'].includes(r.status))fail('REFERRAL_WITHDRAWAL_INVALID_TRANSITION',409)
        if(target==='rejected'&&r.status==='processing'&&await verifyNoPayment(t,{source:'referral',requestId,userId:user,actorId:actor})!==true)fail('REFERRAL_PAYMENT_STATUS_UNVERIFIED',409)
        return withdrawalView(await db.resolve({user,id:requestId,target,actor,note}))
      })
    },
  })
}
