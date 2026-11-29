import {autoPostError,autoPostId,createAuthorAutoPostRpc} from './authorAutoPostRpc.service.js'
const platforms=new Set(['telegram','facebook','instagram','tiktok','threads'])
const bounds={weekly_free_posts:[0,10000],package_credits:[1,100000],package_diamonds:[1,100000],premium_diamonds:[1,100000],premium_days:[1,365],premium_facebook_limit:[1,5]}
function actor(context){
 if(typeof context?.adminId!=='string'||!context.adminId.trim()||context.adminId.length>128)throw autoPostError('ADMIN_UNAUTHORIZED',401)
 if(context.hasAllPermissions!==true)throw autoPostError('ADMIN_PERMISSION_REQUIRED',403)
 return context.adminId
}
function settingsValid(s){
 return s&&typeof s.enabled==='boolean'&&Array.isArray(s.enabled_platforms)&&s.enabled_platforms.length<=5&&new Set(s.enabled_platforms).size===s.enabled_platforms.length&&s.enabled_platforms.every(x=>platforms.has(x))&&Object.entries(bounds).every(([k,[min,max]])=>Number.isSafeInteger(s[k])&&s[k]>=min&&s[k]<=max)
}
function revisionValid(v){return typeof v==='string'&&v.length<=50&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))}
function result(data){
 if(!settingsValid(data?.settings)||!revisionValid(data.settings.updated_at))throw autoPostError('RESPONSE_INVALID',503)
 const s=data.settings
 return {state:'ok',settings:{enabled:s.enabled,enabled_platforms:s.enabled_platforms,...Object.fromEntries(Object.keys(bounds).map(k=>[k,s[k]])),updated_at:s.updated_at},...(typeof data.duplicate==='boolean'?{duplicate:data.duplicate}:{})}
}
export function createAuthorAutoPostGlobalSettings({db}={}){
 const rpc=createAuthorAutoPostRpc(db)
 return {
  async read(context){actor(context);return result(await rpc.call('author_auto_post_global_settings_v1',{}))},
  async save(context,body={}){
   const adminId=actor(context)
   if(!settingsValid(body)||!revisionValid(body.revision)||typeof body.reason!=='string'||!body.reason.trim()||body.reason.trim().length>500)throw autoPostError('INVALID_SETTINGS')
   const requestId=autoPostId(body.requestId)
   return result(await rpc.call('author_auto_post_global_settings_save_v1',{p_admin:adminId,p_request:requestId,p_revision:body.revision,p_reason:body.reason.trim(),p_enabled:body.enabled,p_platforms:[...body.enabled_platforms].sort(),p_weekly:body.weekly_free_posts,p_credits:body.package_credits,p_credit_price:body.package_diamonds,p_premium_price:body.premium_diamonds,p_premium_days:body.premium_days,p_facebook_limit:body.premium_facebook_limit}))
  }
 }
}
