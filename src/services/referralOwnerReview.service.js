import { ReferralError, requireUuid } from './referralPolicy.service.js'
import { bodyFields, queryFields, referralHandler as handle } from '../routes/referralHttp.js'
import { createReferralPrivateQrStorage } from './referralPrivateQr.service.js'
const fail=(code,status=400)=>{throw new ReferralError(code,status)}
const note=v=>{if(typeof v!=='string'||v.trim().length<2||v.trim().length>500||/[\x00-\x1f\x7f]/.test(v))fail('REFERRAL_REVIEW_INVALID');return v.trim()}
const verifyPin=async args=>(await import('./adminPasskeyPin.service.js')).verifyAdminPasskeyPin(args)
const safeMode=async()=> (await import('./securityControlPlane.service.js')).isSecuritySafeMode()
export function registerReferralOwnerReviewRoutes({adminRouter,db,storage=createReferralPrivateQrStorage(),pinVerifier=verifyPin,isSafeMode=safeMode}={}){
 // Mounted only after the shared authenticated owner limiter. Do not charge it twice.
 if(typeof db?.rpc!=='function')throw new TypeError('Referral owner review dependencies missing')
 async function auth(req,pin,purpose){
  if(String(req.admin?.role||'').toLowerCase()!=='owner'||!req.admin?.session||!req.admin?.device)fail('REFERRAL_FORBIDDEN',403)
  const actor=requireUuid(req.admin.admin_id)
  if(typeof pin!=='string'||!/^\d{6}$/.test(pin))fail('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
  if(await isSafeMode()!==false)fail('REFERRAL_NOT_READY',503)
  const result=await pinVerifier({admin:req.admin,req,pin,purpose})
  if(result?.ok!==true||result?.status?.is_enabled!==true)fail('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
  return actor
 }
 async function rpc(name,args){const {data,error}=await db.rpc(name,args);if(error){const codes={REFERRAL_DISABLED:503,REFERRAL_QR_NOT_FOUND:404,REFERRAL_WITHDRAWAL_NOT_FOUND:404,REFERRAL_REVIEW_CONFLICT:409,REFERRAL_WITHDRAWAL_INVALID_TRANSITION:409,REFERRAL_ACCOUNT_NOT_ELIGIBLE:403,REFERRAL_REVIEW_INVALID:400};if(Object.hasOwn(codes,error.message))fail(error.message,codes[error.message]);fail('REFERRAL_OPERATION_FAILED',503)}if(!data||typeof data!=='object'||Array.isArray(data))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);return data}
 adminRouter.post('/payment-profiles/:id/resolve',handle(async req=>{
  queryFields(req);const id=requireUuid(req.params.id),b=bodyFields(req,['target','passkey_pin','note','bank_verified'],['target','passkey_pin','note','bank_verified']);const n=note(b.note)
  if(!['approved','rejected'].includes(b.target)||b.bank_verified!==(b.target==='approved'))fail('REFERRAL_REVIEW_INVALID')
  const actor=await auth(req,b.passkey_pin,'referral_bank_qr_review')
  if(b.target==='approved'){
   const r=await rpc('shadow_referral_owner_qr_inspect_v1',{p_id:id});if(r.id!==id||!['pending','approved'].includes(r.status))fail('REFERRAL_REVIEW_CONFLICT',409)
   if(r.status==='pending'){const user=requireUuid(r.user_id);const key=r.object_key;const prefix=`referral-qr-review/${user}/${id}/`;if(typeof key!=='string'||!key.startsWith(prefix))fail('REFERRAL_PRIVATE_QR_UNAVAILABLE',503);await storage.sign(user,key)}
  }
  const r=await rpc('shadow_referral_owner_qr_decision_v1',{p_id:id,p_actor:actor,p_action:b.target==='approved'?'approve':'reject',p_note:n,p_bank_verified:b.bank_verified})
  if(r.id!==id||r.status!==b.target||(b.target==='approved'&&!r.profile_id)||(b.target==='rejected'&&r.profile_id!=null))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return {id,status:r.status,profile_id:r.profile_id?requireUuid(r.profile_id):null,reviewed_at:r.reviewed_at}
 }))
 // Existing Admin UI's resolve route; only pending rejection is permitted.
 // Never accept payment proof, processing, completed or a caller-provided actor.
 adminRouter.post('/withdrawals/:id/resolve',handle(async req=>{
  queryFields(req);const id=requireUuid(req.params.id),b=bodyFields(req,['userId','target','passkey_pin','note','transfer_confirmed','reference','proof_id'],['userId','target','passkey_pin','note'])
  if(b.target!=='rejected')fail('REFERRAL_SETTLEMENT_NOT_READY',503)
  if(b.transfer_confirmed===true||b.reference!=null||b.proof_id!=null)fail('REFERRAL_REVIEW_INVALID')
  const user=requireUuid(b.userId),n=note(b.note),actor=await auth(req,b.passkey_pin,'referral_pending_withdrawal_reject')
  const r=await rpc('shadow_referral_owner_reject_pending_v1',{p_request:id,p_user:user,p_actor:actor,p_note:n})
  if(r.id!==id||r.user_id!==user||r.status!=='rejected')fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return {id,status:r.status,user_id:requireUuid(r.user_id),diamonds:r.diamonds,amount_usd:r.amount_usd,resolved_at:r.resolved_at}
 }))
}
