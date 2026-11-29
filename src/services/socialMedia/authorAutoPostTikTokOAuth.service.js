import {createHash,randomBytes} from 'node:crypto'
import {autoPostError} from './authorAutoPostRpc.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
import {createTikTokOAuthTransport,tiktokOAuthConfig,validTikTokOpenId,validTikTokToken} from './tiktokOAuthTransport.service.js'
const stateValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v)
const hash=v=>createHash('sha256').update(v).digest('hex')
const scope='user.info.basic,video.upload'
export function authorTikTokEnvironment(env=process.env){
 const redirect=env.SOCIAL_TIKTOK_AUTHOR_OAUTH_REDIRECT_URI
 if(env.SOCIAL_TIKTOK_AUTHOR_OAUTH_ENABLED!=='true')throw autoPostError('TIKTOK_OAUTH_DISABLED',503)
 if(typeof redirect!=='string'||redirect===env.SOCIAL_TIKTOK_OAUTH_REDIRECT_URI)throw autoPostError('TIKTOK_CONFIG_REQUIRED',503)
 const mapped={...env,SOCIAL_TIKTOK_OAUTH_ENABLED:'true',SOCIAL_TIKTOK_OAUTH_REDIRECT_URI:redirect}
 tiktokOAuthConfig(mapped)
 return mapped
}
export function createAuthorTikTokStateStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_DB_REQUIRED')
 async function call(name,context,state){
  const c=authorConnectionContext(context)
  let result
  try{result=await db.rpc(name,{p_state_hash:hash(state),p_actor_id:`author-tiktok:${c.authorId}`,p_session_hash:hash(c.sessionHash),p_provider:'tiktok'})}catch{throw autoPostError('DATABASE_ERROR',503)}
  if(result?.error||typeof result?.data!=='boolean')throw autoPostError('DATABASE_ERROR',503)
  return result.data
 }
 return {async issue(c){const state=randomBytes(32).toString('base64url');if(!await call('social_oauth_state_issue_v1',c,state))throw autoPostError('TIKTOK_STATE_LIMIT',429);return state},async consume(c,state){if(!stateValid(state)||!await call('social_oauth_state_consume_v1',c,state))throw autoPostError('TIKTOK_STATE_INVALID',409);return true}}
}
function parseGrant(data,now){
 if(!validTikTokOpenId(data?.open_id)||!validTikTokToken(data.access_token)||!validTikTokToken(data.refresh_token)||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer'||![data.expires_in,data.refresh_expires_in].every(v=>Number.isSafeInteger(v)&&v>0&&v<=63072000)||!Number.isFinite(now)||now<0||now>8e15||typeof data.scope!=='string'||data.scope.length>1024)throw autoPostError('TIKTOK_TOKEN_INVALID',502)
 const granted=new Set(data.scope.split(',').map(s=>s.trim()))
 if(!scope.split(',').every(v=>granted.has(v)))throw autoPostError('TIKTOK_PERMISSION_REQUIRED',403)
 return {externalId:data.open_id,accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:new Date(now+data.expires_in*1000).toISOString(),refreshExpiresAt:new Date(now+data.refresh_expires_in*1000).toISOString(),scope:data.scope}
}
export function createAuthorAutoPostTikTokOAuth({connections,store,stateStore,env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(![connections?.access,store?.save,stateStore?.issue,stateStore?.consume,clock].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_DEPENDENCIES')
 const transport=createTikTokOAuthTransport({fetchImpl})
 const config=()=>tiktokOAuthConfig(authorTikTokEnvironment(env))
 return {async start(actor){
  const {clientKey,redirectUri}=config(),c=await connections.access(actor,'tiktok'),state=await stateStore.issue(c)
  const url=new URL('https://www.tiktok.com/v2/auth/authorize/')
  url.search=new URLSearchParams({client_key:clientKey,scope,response_type:'code',redirect_uri:redirectUri,state}).toString()
  return {authorizationUrl:url.href}
 },async complete(actor,{code,state}={}){
  if(!stateValid(state)||typeof code!=='string'||!/^[\x21-\x7e]{1,8192}$/.test(code))throw autoPostError('TIKTOK_CODE_INVALID')
  const {clientKey,clientSecret,redirectUri}=config(),c=await connections.access(actor,'tiktok')
  if(await stateStore.consume(c,state)!==true)throw autoPostError('TIKTOK_STATE_INVALID',409)
  const result=parseGrant(await transport.exchange({client_key:clientKey,client_secret:clientSecret,code,grant_type:'authorization_code',redirect_uri:redirectUri}),clock())
  const profile=await transport.profile(result.accessToken)
  if(profile?.open_id!==result.externalId||typeof profile.display_name!=='string'||!profile.display_name.trim()||profile.display_name.length>300)throw autoPostError('TIKTOK_ACCOUNT_MISMATCH',422)
  return store.save(c,{...result,platform:'tiktok',displayName:profile.display_name.trim()})
 },async refresh({externalId,refreshToken}={}){
  if(!validTikTokOpenId(externalId)||!validTikTokToken(refreshToken))throw autoPostError('TIKTOK_REFRESH_INVALID')
  const {clientKey,clientSecret}=config()
  const result=parseGrant(await transport.exchange({client_key:clientKey,client_secret:clientSecret,grant_type:'refresh_token',refresh_token:refreshToken}),clock())
  if(result.externalId!==externalId)throw autoPostError('TIKTOK_ACCOUNT_MISMATCH',422)
  return result
 }}
}
