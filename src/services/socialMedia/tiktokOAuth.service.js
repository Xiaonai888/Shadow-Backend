import {createTikTokOAuthTransport,tiktokOAuthConfig,validTikTokOpenId,validTikTokToken,TikTokOAuthError} from './tiktokOAuthTransport.service.js'
import {normalizeTikTokGrantedScopes,requestedTikTokScopes} from './tiktokPostingScopes.service.js'
const fail=(code,status=400)=>{throw new TikTokOAuthError(code,status)}
const validState=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v)
const validDuration=v=>Number.isSafeInteger(v)&&v>0&&v<=31536000*2
function tokens(data,now){
  if(!validTikTokOpenId(data?.open_id)||!validTikTokToken(data.access_token)||!validTikTokToken(data.refresh_token)||!validDuration(data.expires_in)||!validDuration(data.refresh_expires_in)||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer')fail('SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID',502)
  let scope
  try{scope=normalizeTikTokGrantedScopes(data.scope)}catch{fail('SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID',502)}
  if(!Number.isFinite(now)||now<0||now>8e15)fail('SOCIAL_TIKTOK_CLOCK_INVALID',503)
  return {externalId:data.open_id,accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:new Date(now+data.expires_in*1000).toISOString(),refreshExpiresAt:new Date(now+data.refresh_expires_in*1000).toISOString(),scope}
}
export function createTikTokOAuth({env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
  if(typeof clock!=='function')throw new TypeError('SOCIAL_TIKTOK_CLOCK_REQUIRED')
  const transport=createTikTokOAuthTransport({fetchImpl})
  return {
    authorizationUrl(state){
      if(!validState(state))fail('SOCIAL_TIKTOK_STATE_INVALID')
      const {clientKey,redirectUri}=tiktokOAuthConfig(env),url=new URL('https://www.tiktok.com/v2/auth/authorize/')
      url.search=new URLSearchParams({client_key:clientKey,scope:requestedTikTokScopes(env),response_type:'code',redirect_uri:redirectUri,state}).toString()
      return url.href
    },
    async complete({code,state,consumeState}={}){
      if(!validState(state)||typeof consumeState!=='function')fail('SOCIAL_TIKTOK_STATE_INVALID')
      if(typeof code!=='string'||!/^[\x21-\x7e]{1,8192}$/.test(code))fail('SOCIAL_TIKTOK_CODE_INVALID')
      const {clientKey,clientSecret,redirectUri}=tiktokOAuthConfig(env)
      if(await consumeState(state)!==true)fail('SOCIAL_TIKTOK_STATE_INVALID',409)
      const result=tokens(await transport.exchange({client_key:clientKey,client_secret:clientSecret,code,grant_type:'authorization_code',redirect_uri:redirectUri}),clock())
      const profile=await transport.profile(result.accessToken)
      if(profile?.open_id!==result.externalId||typeof profile.display_name!=='string'||!profile.display_name.trim()||Array.from(profile.display_name).length>300)fail('SOCIAL_TIKTOK_ACCOUNT_MISMATCH',422)
      return {...result,platform:'tiktok',displayName:profile.display_name.trim()}
    },
    async refresh({externalId,refreshToken}={}){
      if(!validTikTokOpenId(externalId)||!validTikTokToken(refreshToken))fail('SOCIAL_TIKTOK_REFRESH_INVALID')
      const {clientKey,clientSecret}=tiktokOAuthConfig(env)
      const result=tokens(await transport.exchange({client_key:clientKey,client_secret:clientSecret,grant_type:'refresh_token',refresh_token:refreshToken}),clock())
      if(result.externalId!==externalId)fail('SOCIAL_TIKTOK_ACCOUNT_MISMATCH',422)
      return result
    }
  }
}
