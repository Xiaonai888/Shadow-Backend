const key='shadow_tiktok_oauth_pending_v1'
const pattern=/^[A-Za-z0-9_-]{43}$/
export const tiktokCallbackPath='/social-oauth/tiktok'
export function prepareTikTokOAuth({authorizationUrl,origin,storage,now=Date.now()}={}){
  let url
  try{url=new URL(authorizationUrl)}catch{throw Error('SOCIAL_TIKTOK_REDIRECT_INVALID')}
  const params=url.searchParams,state=params.get('state')
  if(url.origin!=='https://www.tiktok.com'||url.pathname!=='/v2/auth/authorize/'||url.username||url.password||url.hash||params.getAll('state').length!==1||!pattern.test(state||'')||params.getAll('redirect_uri').length!==1||params.get('redirect_uri')!==origin+tiktokCallbackPath||params.getAll('response_type').length!==1||params.get('response_type')!=='code'||!Number.isFinite(now))throw Error('SOCIAL_TIKTOK_REDIRECT_INVALID')
  storage.setItem(key,JSON.stringify({state,createdAt:now}))
  return url.href
}
export function consumeTikTokOAuth({search,storage,now=Date.now()}={}){
  let pending
  try{pending=JSON.parse(storage.getItem(key)||'null')}catch{pending=null}
  const params=new URLSearchParams(search),state=params.get('state'),code=params.get('code')
  if(!pending||!pattern.test(state||'')||params.getAll('state').length!==1||state!==pending.state||!Number.isFinite(now)||!Number.isFinite(pending.createdAt)||now<pending.createdAt||now-pending.createdAt>600000)throw Error('SOCIAL_TIKTOK_STATE_INVALID')
  storage.removeItem(key)
  if(params.has('error')||params.has('error_code'))throw Error('SOCIAL_OAUTH_CANCELLED')
  if(params.getAll('code').length!==1||!code||code.length>8192||/\s/.test(code))throw Error('SOCIAL_OAUTH_CODE_INVALID')
  return {state,code,connectionId:null}
}
