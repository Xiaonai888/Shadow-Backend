import {autoPostId,autoPostError} from '../services/socialMedia/authorAutoPostRpc.service.js'

export function authorAutoPostActor(req){
 const userId=autoPostId(req.user?.user_id,401)
 const session=req.user?.session_id,device=req.user?.device_id
 if(typeof session!=='string'||!session||session.length>128||typeof device!=='string'||!device||device.length>128)throw autoPostError('UNAUTHORIZED',401)
 return {userId,sessionBinding:JSON.stringify([session,device])}
}
export function adminAutoPostActor(req){
 const adminId=req.admin?.admin_id
 if(typeof adminId!=='string'||!adminId.trim()||adminId.length>128)throw autoPostError('ADMIN_UNAUTHORIZED',401)
 if(req.admin?.has_all_permissions!==true)throw autoPostError('ADMIN_PERMISSION_REQUIRED',403)
 return {adminId,hasAllPermissions:true}
}
export function autoPostBody(req){
 const body=req.body
 if(!body||typeof body!=='object'||Array.isArray(body))throw autoPostError('INVALID_BODY')
 return body
}
export function autoPostHeaders(req,res,next){
 res.set('Cache-Control','private, no-store')
 res.set('Referrer-Policy','no-referrer')
 return next()
}
export function autoPostFeatureGate(req,res,next){
 if(process.env.AUTHOR_AUTO_POST_API_ENABLED!=='true')return res.status(503).json({ok:false,code:'AUTHOR_AUTO_POST_API_DISABLED'})
 return next()
}
export function autoPostHandler(operation,{onError=()=>{}}={}){
 if(typeof operation!=='function')throw new TypeError('AUTHOR_AUTO_POST_OPERATION_REQUIRED')
 return async(req,res)=>{
  try{
   const result=await operation(req)
   if(!result||typeof result!=='object'||Array.isArray(result))throw autoPostError('RESPONSE_INVALID',503)
   return res.json({...result,ok:true})
  }catch(error){
   const known=typeof error?.code==='string'&&/^(AUTHOR_AUTO_POST|SOCIAL_OAUTH)_[A-Z0-9_]{1,100}$/.test(error.code)&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599
   const status=known?error.status:500
   const code=known?(error.code.startsWith('SOCIAL_OAUTH_')?'AUTHOR_AUTO_POST_'+error.code:error.code):'AUTHOR_AUTO_POST_REQUEST_FAILED'
   if(status>=500)try{onError(code)}catch{}
   return res.status(status).json({ok:false,code})
  }
 }
}
