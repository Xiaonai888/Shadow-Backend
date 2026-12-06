// Candidate adapter for SQL 84. Must be explicitly mounted only after owner
// approval of manual settlement and staging validation. Does not send money.
import { ReferralError, requireUuid, diamondAmount } from './referralPolicy.service.js'
import { bodyFields, queryFields, referralHandler as handle } from '../routes/referralHttp.js'
import { createReferralManualReceiptStorage, validManualReceiptImage, manualReceiptKey } from './referralManualReceipt.service.js'
const fail=(code,status=400)=>{throw new ReferralError(code,status)}
const verifyPin=async args=>(await import('./adminPasskeyPin.service.js')).verifyAdminPasskeyPin(args)
const safeMode=async()=> (await import('./securityControlPlane.service.js')).isSecuritySafeMode()
function checkedText(v,min,max){if(typeof v!=='string'||v.trim().length<min||v.trim().length>max||/[\x00-\x1f\x7f]/.test(v))fail('REFERRAL_MANUAL_INVALID');return v.trim()}
function money(v){if(typeof v!=='string'||!/^(0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(v))fail('REFERRAL_MANUAL_INVALID');const [a,b='']=v.split('.');const cents=BigInt(a)*100n+BigInt(b.padEnd(2,'0'));if(cents<1000n)fail('REFERRAL_MANUAL_INVALID');return `${a}.${b.padEnd(2,'0')}`}
const states={pending:[null],processing:['started','recorded',null],completed:['completed',null],rejected:['rejected',null],cancelled:[null]}
function state(r,id){
 if(!r||typeof r!=='object'||Array.isArray(r)||r.id!==id||!Object.hasOwn(states,r.status)||!states[r.status].includes(r.phase))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
 const user=requireUuid(r.user_id);money(r.amount_usd);diamondAmount(r.diamonds)
 if(['recorded','completed'].includes(r.phase)){checkedText(r.reference,4,120);if(r.phase==='completed')manualReceiptKey(id,r.receipt_key);else if(r.receipt_key!==null)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)}
 else if(r.reference!==null||r.receipt_key!==null)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
 return {...r,user_id:user,amount_usd:money(r.amount_usd)}
}
const view=r=>({id:r.id,user_id:r.user_id,status:r.status,phase:r.phase,amount_usd:r.amount_usd,diamonds:r.diamonds,reference:r.reference,receipt_available:r.phase==='completed',verification_method:r.phase==='completed'?'owner_bank_app_receipt':null})
const dbStatus={REFERRAL_DISABLED:503,REFERRAL_WITHDRAWAL_NOT_FOUND:404,REFERRAL_WALLET_NOT_FOUND:409,REFERRAL_MANUAL_INVALID:400,REFERRAL_PAYMENT_AMOUNT_MISMATCH:409,REFERRAL_PAYMENT_PROFILE_MISMATCH:409,REFERRAL_PAYMENT_REPLAY_MISMATCH:409,REFERRAL_PAYMENT_REFERENCE_CONFLICT:409,REFERRAL_RECOVERY_PENDING:409,REFERRAL_WITHDRAWAL_INVALID_TRANSITION:409}
export function registerReferralManualSettlementRoutes({adminRouter,db,ready=false,storage=createReferralManualReceiptStorage(),pinVerifier=verifyPin,isSafeMode=safeMode}={}){
 if(ready!==true)return false
 if(typeof adminRouter?.post!=='function'||typeof db?.rpc!=='function'||['init','promote','sign'].some(k=>typeof storage?.[k]!=='function'))throw new TypeError('Manual settlement dependencies missing')
 async function auth(req,pin,purpose){
  if(String(req.admin?.role||'').toLowerCase()!=='owner'||!req.admin?.session||!req.admin?.device)fail('REFERRAL_FORBIDDEN',403)
  const actor=requireUuid(req.admin.admin_id)
  if(typeof pin!=='string'||!/^\d{6}$/.test(pin))fail('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
  if(await isSafeMode()!==false)fail('REFERRAL_NOT_READY',503)
  const r=await pinVerifier({admin:req.admin,req,pin,purpose});if(r?.ok!==true||r?.status?.is_enabled!==true)fail('REFERRAL_ADMIN_VERIFICATION_REQUIRED',403)
  return actor
 }
 async function rpc(action,id,actor,args={}){
  const {data,error}=await db.rpc('shadow_referral_manual_settlement_server_v1',{p_action:action,p_request:id,p_actor:actor,p_reference:null,p_amount_usd:null,p_receipt_key:null,p_note:null,p_bank_attested:false,...args})
  if(error){if(Object.hasOwn(dbStatus,error.message))fail(error.message,dbStatus[error.message]);fail('REFERRAL_OPERATION_FAILED',503)}
  return state(data,id)
 }
 const path='/withdrawals/:id/settlement'
 // Separate routes avoid changing the old QR approval or pending reject routes.
 // The existing mount must enforce authenticated Owner and shared rate limits.
 const route=(action,fields,fn)=>adminRouter.post(`${path}/${action}`,handle(async req=>{
  queryFields(req);const id=requireUuid(req.params.id),b=bodyFields(req,['passkey_pin',...fields],['passkey_pin',...fields]);const actor=await auth(req,b.passkey_pin,`referral_manual_${action.replaceAll('-','_')}`);return fn(id,actor,b)
 }))
 const exact=(r,status,phase)=>{if(r.status!==status||r.phase!==phase)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503);return view(r)}
 const attested=b=>{if(b.bank_attested!==true)fail('REFERRAL_MANUAL_INVALID')}
 route('inspect',[],async(id,a)=>view(await rpc('inspect',id,a)))
 route('start',[],async(id,a)=>exact(await rpc('start',id,a),'processing','started'))
 route('record',['reference','amount_usd','note','bank_attested'],async(id,a,b)=>{
  attested(b);const reference=checkedText(b.reference,4,120),amount=money(b.amount_usd),note=checkedText(b.note,2,500)
  const r=await rpc('record',id,a,{p_reference:reference,p_amount_usd:amount,p_note:note,p_bank_attested:true})
  if(r.reference!==reference||r.amount_usd!==amount||!['recorded','completed'].includes(r.phase))fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return view(r)
 })
 route('receipt-init',['mime_type','file_size'],async(id,a,b)=>{
  if(!validManualReceiptImage(b.mime_type,b.file_size))fail('REFERRAL_MANUAL_RECEIPT_INVALID')
  const r=await rpc('inspect',id,a);if(r.status!=='processing'||r.phase!=='recorded')fail('REFERRAL_WITHDRAWAL_INVALID_TRANSITION',409)
  return storage.init({request:id,actor:a,reference:r.reference,amount:r.amount_usd},b.mime_type,b.file_size)
 })
 route('complete',['upload_token','bank_attested'],async(id,a,b)=>{
  attested(b);if(typeof b.upload_token!=='string'||b.upload_token.length<1||b.upload_token.length>4096)fail('REFERRAL_MANUAL_RECEIPT_INVALID')
  const r=await rpc('inspect',id,a)
  // Lost response: the authoritative completed state is returned without a
  // second ledger write, new receipt copy or any instruction to pay again.
  if(r.status==='completed'&&r.phase==='completed')return view(r)
  if(r.status!=='processing'||r.phase!=='recorded')fail('REFERRAL_WITHDRAWAL_INVALID_TRANSITION',409)
  const key=manualReceiptKey(id,await storage.promote({request:id,actor:a,reference:r.reference,amount:r.amount_usd},b.upload_token))
  // Do not delete candidate on ambiguous RPC/network failure: the commit may
  // have succeeded. Orphan cleanup needs a separate DB-referenced audit.
  const done=await rpc('complete',id,a,{p_reference:r.reference,p_amount_usd:r.amount_usd,p_receipt_key:key,p_bank_attested:true})
  if(done.receipt_key!==key||done.reference!==r.reference||done.amount_usd!==r.amount_usd)fail('REFERRAL_INVALID_DATABASE_RESPONSE',503)
  return exact(done,'completed','completed')
 })
 route('reject-no-transfer',['note','bank_attested'],async(id,a,b)=>{attested(b);return exact(await rpc('reject_no_transfer',id,a,{p_note:checkedText(b.note,2,500),p_bank_attested:true}),'rejected','rejected')})
 route('receipt-view',[],async(id,a)=>{const r=await rpc('inspect',id,a);if(r.phase!=='completed'||r.status!=='completed')fail('REFERRAL_WITHDRAWAL_INVALID_TRANSITION',409);return storage.sign(id,r.receipt_key)})
 return true
}
