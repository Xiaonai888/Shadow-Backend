import {createTikTokOAuthTransport,tiktokOAuthConfig,validTikTokOpenId,validTikTokToken,TikTokOAuthError} from './tiktokOAuthTransport.service.js'
import {normalizeTikTokGrantedScopes,requestedTikTokScopes} from './tiktokPostingScopes.service.js'
const fail=(code,status=400)=>{throw new TikTokOAuthError(code,status)}
const validState=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v)
const validDuration=v=>Number.isSafeInteger(v)&&v>0&&v<=31536000*2
function validateTokenFields(data){
  if(!validTikTokOpenId(data?.open_id)||!validTikTokToken(data.access_token)||!validTikTokToken(data.refresh_token)||!validDuration(data.expires_in)||!validDuration(data.refresh_expires_in)||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer')fail('SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID',502)
}
function readScope(data){
  try{return normalizeTikTokGrantedScopes(data.scope)}catch{fail('SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID',502)}
}
function validateClock(now){
  if(!Number.isFinite(now)||now<0||now>8e15)fail('SOCIAL_TIKTOK_CLOCK_INVALID',503)
}
function makeTokens(data,now,scope){
  return {externalId:data.open_id,accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:new Date(now+data.expires_in*1000).toISOString(),refreshExpiresAt:new Date(now+data.refresh_expires_in*1000).toISOString(),scope}
}
function tokens(data,now){
  validateTokenFields(data)
  const scope=readScope(data)
  validateClock(now)
  return makeTokens(data,now,scope)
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
    async complete({code,state,consumeState,observeStage=null}={}){
      // Observer is request-scoped; never emit token, code, state, profile or raw response.
      async function run(stage,source,work){
        const started=performance.now()
        const emit=(status,error)=>{try{observeStage?.({stage,source,status,error,durationMs:Math.round(performance.now()-started)})}catch{}}
        try{const value=await work();emit('success');return value}catch(error){emit('failed',error);throw error}
      }
      await run('receive_callback','admin',()=>{
        if(!validState(state)||typeof consumeState!=='function')fail('SOCIAL_TIKTOK_STATE_INVALID')
        if(typeof code!=='string'||!/^[\x21-\x7e]{1,8192}$/.test(code))fail('SOCIAL_TIKTOK_CODE_INVALID')
      })
      const {clientKey,clientSecret,redirectUri}=await run('provider_configuration','backend',()=>tiktokOAuthConfig(env))
      await run('validate_oauth_state','database',async()=>{if(await consumeState(state)!==true)fail('SOCIAL_TIKTOK_STATE_INVALID',409)})
      const {data,now}=await run('exchange_token','provider',async()=>{
        const data=await transport.exchange({client_key:clientKey,client_secret:clientSecret,code,grant_type:'authorization_code',redirect_uri:redirectUri})
        const now=clock()
        validateTokenFields(data);validateClock(now)
        return {data,now}
      })
      // A valid returned basic scope is not a posting approval.
      const scope=await run('verify_permissions','provider',()=>readScope(data))
      const result=makeTokens(data,now,scope)
      const profile=await run('fetch_accounts','provider',async()=>{
        const value=await transport.profile(result.accessToken)
        if(value?.open_id!==result.externalId||typeof value.display_name!=='string'||!value.display_name.trim()||Array.from(value.display_name).length>300)fail('SOCIAL_TIKTOK_ACCOUNT_MISMATCH',422)
        return value
      })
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
