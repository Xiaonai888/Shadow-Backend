import { ReferralError, requireUuid, referralCode } from './referralPolicy.service.js'
// Explicit @username avoids ambiguity with permanent referral codes. The shared
// resolver must be exact, permission scoped, and return at most one canonical ID.
export async function resolveReferralAdminSearch(value='',{context,actor,resolveUsername}={}){
 if(typeof value!=='string'||value.length>100)throw new ReferralError('REFERRAL_ADMIN_SEARCH_INVALID')
 const s=value.trim();if(!s)return {found:true,search:''}
 if(s.startsWith('@')){
  const name=s.slice(1);if(!name||name.length>99||/[\u0000-\u001f\u007f\s]/u.test(name))throw new ReferralError('REFERRAL_ADMIN_SEARCH_INVALID')
  if(typeof resolveUsername!=='function')throw new ReferralError('REFERRAL_USERNAME_SEARCH_NOT_READY',503)
  const result=await resolveUsername({context,actor,username:name})
  if(result===null)return {found:false}
  if(!result||result.exact!==true)throw new ReferralError('REFERRAL_ADMIN_SEARCH_AMBIGUOUS',409)
  return {found:true,search:requireUuid(result.userId)}
 }
 if(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s))return {found:true,search:requireUuid(s)}
 return {found:true,search:referralCode(s)}
}
