import {createHmac} from 'node:crypto'
import {SocialOAuthError} from './socialOAuthState.service.js'
import {verifiedFacebookProfile} from './facebookAccountDirectory.service.js'

export function createFacebookProfileLookup({getConfig,fetchImpl=globalThis.fetch}={}){
  if(typeof getConfig!=='function'||typeof fetchImpl!=='function')throw new TypeError('SOCIAL_FACEBOOK_PROFILE_DEPENDENCIES')
  return async function profile(token){
    if(typeof token!=='string'||!token||token.length>16384||/\s/.test(token))throw new SocialOAuthError('SOCIAL_OAUTH_TOKEN_INVALID')
    const {version,secret}=getConfig()
    if(!/^v[1-9]\d*\.\d+$/.test(version||'')||typeof secret!=='string'||!secret.trim())throw new SocialOAuthError('SOCIAL_OAUTH_META_CONFIG_REQUIRED',503)
    const url=new URL(`https://graph.facebook.com/${version}/me`)
    url.search=new URLSearchParams({fields:'id,name',appsecret_proof:createHmac('sha256',secret).update(token).digest('hex')}).toString()
    let response,data
    try{
      response=await fetchImpl(url,{method:'GET',headers:{Accept:'application/json',Authorization:`Bearer ${token}`},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
      data=await response.json()
    }catch{throw new SocialOAuthError('SOCIAL_FACEBOOK_PROFILE_UNAVAILABLE',502)}
    if(!response.ok||!data||data.error)throw new SocialOAuthError('SOCIAL_FACEBOOK_PROFILE_REJECTED',422)
    return verifiedFacebookProfile(data)
  }
}
