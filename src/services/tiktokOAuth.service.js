import {SocialOAuthError} from './socialOAuthState.service.js'

const fail=(code,status=400)=>new SocialOAuthError(code,status)
const opaque=(v,max=256)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/\s/.test(v)
const lifetime=v=>Number.isSafeInteger(v)&&v>0&&v<=63072000
export function tiktokOAuthConfig(env=process.env){
  const clientKey=env.SOCIAL_TIKTOK_CLIENT_KEY,clientSecret=env.SOCIAL_TIKTOK_CLIENT_SECRET,redirectUri=env.SOCIAL_TIKTOK_OAUTH_REDIRECT_URI
  try{
    const u=new URL(redirectUri)
    if(!opaque(clientKey)||!opaque(clientSecret,1024)||redirectUri.length>512||u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname==='/'||u.href!==redirectUri)throw Error()
  }catch{throw fail('SOCIAL_TIKTOK_CONFIG_REQUIRED',503)}
  return {clientKey,clientSecret,redirectUri}
}
export function createTikTokOAuth({env=process.env,fetchImpl=globalThis.fetch,clock=Date.now}={}){
  async function request(url,init){
    let r,d
    try{r=await fetchImpl(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});d=await r.json()}catch{throw fail('SOCIAL_TIKTOK_API_UNAVAILABLE',502)}
    if(!r.ok||!d||typeof d!=='object'||Array.isArray(d))throw fail('SOCIAL_TIKTOK_API_REJECTED',422)
    return d
  }
  return Object.freeze({
    authorizationUrl(state){
      if(typeof state!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(state))throw fail('SOCIAL_OAUTH_STATE_INVALID')
      const c=tiktokOAuthConfig(env),u=new URL('https://www.tiktok.com/v2/auth/authorize/')
      u.search=new URLSearchParams({client_key:c.clientKey,scope:'user.info.basic',response_type:'code',redirect_uri:c.redirectUri,state}).toString()
      return u.href
    },
    async complete(code){
      if(!opaque(code,8192))throw fail('SOCIAL_OAUTH_CODE_INVALID')
      const c=tiktokOAuthConfig(env)
      const d=await request('https://open.tiktokapis.com/v2/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({client_key:c.clientKey,client_secret:c.clientSecret,code,grant_type:'authorization_code',redirect_uri:c.redirectUri})})
      if(d.error||!opaque(d.open_id)||!opaque(d.access_token,16384)||!opaque(d.refresh_token,16384)||!lifetime(d.expires_in)||!lifetime(d.refresh_expires_in)||typeof d.scope!=='string'||d.scope.length>1024||!d.scope.split(',').map(s=>s.trim()).includes('user.info.basic'))throw fail('SOCIAL_TIKTOK_TOKEN_RESPONSE_INVALID',422)
      const now=clock()
      if(!Number.isFinite(now))throw fail('SOCIAL_TIKTOK_CLOCK_INVALID',503)
      const user=await request('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name',{method:'GET',headers:{Authorization:`Bearer ${d.access_token}`,Accept:'application/json'}})
      const p=user.data?.user
      if(user.error?.code!=='ok'||p?.open_id!==d.open_id||typeof p.display_name!=='string'||!p.display_name.trim()||[...p.display_name].length>300)throw fail('SOCIAL_TIKTOK_PROFILE_INVALID',422)
      return {appKey:c.clientKey,externalId:d.open_id,displayName:p.display_name.trim(),scope:d.scope,accessToken:d.access_token,refreshToken:d.refresh_token,expiresAt:new Date(now+d.expires_in*1000).toISOString(),refreshExpiresAt:new Date(now+d.refresh_expires_in*1000).toISOString()}
    }
  })
}
