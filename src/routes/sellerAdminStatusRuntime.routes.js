import { rateLimit } from 'express-rate-limit'

// Not mounted automatically. Register on the existing Seller admin router,
// before the disabled catch-all, only behind the master/read/write release gates.
// The injected origin guard and write limiter must be the existing trusted ones.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const verifyPin=async args=>(await import('../services/adminPasskeyPin.service.js')).verifyAdminPasskeyPin(args)
const safeMode=async()=> (await import('../services/securityControlPlane.service.js')).isSecuritySafeMode()
const errors=Object.freeze({SELLER_ADMIN_INVALID_ACTION:400,SELLER_FORBIDDEN:403,SELLER_ADMIN_VERIFICATION_REQUIRED:403,SELLER_STORE_NOT_AVAILABLE:404,SELLER_ADMIN_STATUS_CHANGED:409,SELLER_NOT_READY:503,SELLER_INVALID_DATABASE_RESPONSE:503})
const deny=(res,code,status=errors[code]??503)=>res.status(status).json({ok:false,code})
const states=['active','suspended']
export function registerSellerAdminStatusRoute(router,{ready=false,db,requireAdmin,adminWriteLimit,writeGuard,pinVerifier=verifyPin,isSafeMode=safeMode}={}){
 if(ready!==true)return
 if(typeof router?.post!=='function'||typeof db?.rpc!=='function'||[requireAdmin,adminWriteLimit,writeGuard,pinVerifier,isSafeMode].some(fn=>typeof fn!=='function'))throw new TypeError('Seller owner moderation security adapters required')
 // Use a shared per-IP budget across all store IDs, before any auth or write checks.
 const sellerStatusIpLimit=rateLimit({
  windowMs:60000,
  limit:30,
  standardHeaders:'draft-8',
  legacyHeaders:false,
  handler:(_req,res)=>{
   res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, nofollow')
   return deny(res,'SELLER_RATE_LIMITED',429)
  },
 })
 router.post('/stores/:storeId/status',sellerStatusIpLimit,writeGuard,requireAdmin,adminWriteLimit,async(req,res)=>{
  // Also set on the route itself; never cache a moderation response.
  res.set('Cache-Control','private, no-store');res.set('X-Robots-Tag','noindex, nofollow')
  try{
   const admin=req.admin
   if(String(admin?.role||'').toLowerCase()!=='owner'||!admin.session||!admin.device||!UUID.test(admin.admin_id??''))return deny(res,'SELLER_FORBIDDEN')
   const id=req.params?.storeId,b=req.body,keys=['expected','target','reason','passkey_pin']
   if(typeof id!=='string'||!UUID.test(id)||Object.keys(req.query??{}).length||!b||typeof b!=='object'||Array.isArray(b)||![Object.prototype,null].includes(Object.getPrototypeOf(b))||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))return deny(res,'SELLER_ADMIN_INVALID_ACTION')
   const {expected,target,reason,passkey_pin:pin}=b
   if(!states.includes(expected)||!states.includes(target)||expected===target||typeof reason!=='string'||reason.includes('\0')||Array.from(reason.trim()).length<1||Array.from(reason.trim()).length>500)return deny(res,'SELLER_ADMIN_INVALID_ACTION')
   if(typeof pin!=='string'||!/^\d{6}$/.test(pin))return deny(res,'SELLER_ADMIN_VERIFICATION_REQUIRED')
   if(await isSafeMode()!==false)return deny(res,'SELLER_NOT_READY')
   const verified=await pinVerifier({admin,req,pin,purpose:'seller_store_status_change'})
   if(verified?.ok!==true||verified?.status?.is_enabled!==true)return deny(res,'SELLER_ADMIN_VERIFICATION_REQUIRED')
   // Fail closed if the security control plane changed while verifying PIN.
   if(await isSafeMode()!==false)return deny(res,'SELLER_NOT_READY')
   const storeId=id.toLowerCase()
   const {data,error}=await db.rpc('shadow_seller_admin_status_server_v1',{p_store:storeId,p_actor:admin.admin_id.toLowerCase(),p_expected:expected,p_target:target,p_reason:reason.trim()})
   if(error)return deny(res,Object.hasOwn(errors,error.message)?error.message:'SELLER_OPERATION_FAILED')
   if(!data||data.storeId!==storeId||data.status!==target)return deny(res,'SELLER_INVALID_DATABASE_RESPONSE')
   return res.status(200).json({ok:true,data:{storeId,status:target}})
  }catch{return deny(res,'SELLER_OPERATION_FAILED')}
 })
}
