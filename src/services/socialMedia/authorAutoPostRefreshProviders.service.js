import {autoPostError} from './authorAutoPostRpc.service.js'
const valid=v=>typeof v==='string'&&v.length>0&&v.length<=8192&&!/\s/.test(v)
export function createAuthorAutoPostRefreshProviders({vault,threads,tiktok,clock=Date.now}={}){
 if(![vault?.decrypt,vault?.encrypt,clock].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_REFRESH_DEPENDENCIES')
 return async function refresh(row){
  const context={ownerType:'author',ownerId:row.author_id,platform:row.platform,externalId:row.external_id}
  const now=clock()
  if(!Number.isFinite(now))throw autoPostError('REFRESH_CLOCK_INVALID',503)
  if(row.platform==='threads'){
   if(typeof threads?.refreshUserToken!=='function'||typeof threads?.verifyAccount!=='function')throw autoPostError('REFRESH_PROVIDER_UNAVAILABLE',503)
   const token=vault.decrypt(row.token_ciphertext,context),next=await threads.refreshUserToken(token)
   if(!valid(next?.token)||!Number.isSafeInteger(next.expiresIn)||next.expiresIn<=432000||next.expiresIn>31536000)throw autoPostError('REFRESH_RESPONSE_INVALID',503)
   const identity=await threads.verifyAccount(next.token,row.external_id)
   if(identity?.externalId!==row.external_id)throw autoPostError('REFRESH_ACCOUNT_MISMATCH',503)
   return {cipher:vault.encrypt(next.token,context),expiresAt:new Date(now+next.expiresIn*1000).toISOString()}
  }
  if(row.platform==='tiktok'){
   if(typeof tiktok?.refresh!=='function')throw autoPostError('REFRESH_PROVIDER_UNAVAILABLE',503)
   const raw=vault.decrypt(row.refresh_ciphertext,context)
   if(typeof raw!=='string'||!raw.startsWith('refresh:')||!valid(raw.slice(8)))throw autoPostError('REFRESH_TOKEN_INVALID',503)
   const next=await tiktok.refresh({externalId:row.external_id,refreshToken:raw.slice(8)})
   if(next?.externalId!==row.external_id||!valid(next.accessToken)||!valid(next.refreshToken)||!(Date.parse(next.expiresAt)>now+1200000)||!(Date.parse(next.refreshExpiresAt)>now))throw autoPostError('REFRESH_RESPONSE_INVALID',503)
   return {cipher:vault.encrypt(next.accessToken,context),expiresAt:next.expiresAt,refreshCipher:vault.encrypt('refresh:'+next.refreshToken,context),refreshExpiresAt:next.refreshExpiresAt}
  }
  throw autoPostError('REFRESH_PROVIDER_UNAVAILABLE',503)
 }
}
