export class TikTokOAuthError extends Error {
  constructor(code,status=400){super(code);this.code=code;this.status=status}
}
const fail=(code,status)=>{throw new TikTokOAuthError(code,status)}
// Provider metadata is internal only. Never retain error_description, message, or raw body.
const metadata=new WeakMap()
const providerCodes=new Set(['access_denied','invalid_request','invalid_client','invalid_grant','invalid_scope','unauthorized_client','unsupported_grant_type','server_error','temporarily_unavailable','rate_limit_exceeded','access_token_invalid','scope_not_authorized','invalid_params','internal_error','user_not_found','client_key_invalid','client_secret_invalid','redirect_uri_invalid','code_expired','token_expired','refresh_token_invalid','scope_permission_missed','permission_denied'])
export function tiktokOAuthDiagnostic(error){return metadata.get(error)??{}}
function rejectProvider(code,status,httpStatus,data){
  const error=new TikTokOAuthError(code,status),safe={}
  if(Number.isInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599)safe.httpStatus=httpStatus
  const e=data?.error,providerCode=typeof e==='string'?e:e?.code
  if(providerCodes.has(providerCode))safe.providerErrorCode=providerCode
  const trace=typeof e==='object'&&e!==null?e.log_id??data?.log_id:data?.log_id
  if(typeof trace==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(trace))safe.providerTraceId=trace
  metadata.set(error,Object.freeze(safe))
  throw error
}
export const validTikTokOpenId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
export const validTikTokToken=v=>typeof v==='string'&&/^[\x21-\x7e]{1,8192}$/.test(v)
export function tiktokOAuthConfig(env=process.env){
  if(env.SOCIAL_TIKTOK_OAUTH_ENABLED!=='true')fail('SOCIAL_TIKTOK_OAUTH_DISABLED',503)
  const clientKey=env.SOCIAL_TIKTOK_CLIENT_KEY,clientSecret=env.SOCIAL_TIKTOK_CLIENT_SECRET,redirectUri=env.SOCIAL_TIKTOK_OAUTH_REDIRECT_URI
  if(typeof clientKey!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(clientKey)||!validTikTokToken(clientSecret)||typeof redirectUri!=='string'||redirectUri.length>=512)fail('SOCIAL_TIKTOK_CONFIG_INVALID',503)
  try{const u=new URL(redirectUri);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.href!==redirectUri)throw new Error()}catch{fail('SOCIAL_TIKTOK_CONFIG_INVALID',503)}
  return {clientKey,clientSecret,redirectUri}
}
async function readResponse(response){
  if(!response?.body?.getReader)fail('SOCIAL_TIKTOK_RESPONSE_INVALID',502)
  const reader=response.body.getReader(),chunks=[]
  let total=0
  try{
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>65536){await reader.cancel();fail('SOCIAL_TIKTOK_RESPONSE_INVALID',502)}chunks.push(Buffer.from(value))}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }catch{fail('SOCIAL_TIKTOK_RESPONSE_INVALID',502)}finally{reader.releaseLock()}
}
export function createTikTokOAuthTransport({fetchImpl=globalThis.fetch}={}){
  if(typeof fetchImpl!=='function')throw new TypeError('SOCIAL_TIKTOK_FETCH_REQUIRED')
  async function request(url,options){
    let response
    try{response=await fetchImpl(url,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)})}catch{fail('SOCIAL_TIKTOK_PROVIDER_UNAVAILABLE',502)}
    if(!response.ok){
      // Bounded body read using the existing 64 KiB cap and request timeout.
      // Malformed/oversized error bodies must not change the original HTTP error contract.
      let detail
      try{detail=await readResponse(response)}catch{}
      rejectProvider('SOCIAL_TIKTOK_PROVIDER_REJECTED',response.status===429?429:response.status>=500?502:422,response.status,detail)
    }
    const data=await readResponse(response)
    if(!data||typeof data!=='object'||Array.isArray(data))fail('SOCIAL_TIKTOK_RESPONSE_INVALID',502)
    return {data,httpStatus:response.status}
  }
  return {
    async exchange(params){
      const {data,httpStatus}=await request('https://open.tiktokapis.com/v2/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:new URLSearchParams(params).toString()})
      if(data.error)rejectProvider('SOCIAL_TIKTOK_TOKEN_REJECTED',422,httpStatus,data)
      return data
    },
    async profile(token){
      if(!validTikTokToken(token))fail('SOCIAL_TIKTOK_TOKEN_INVALID')
      const {data,httpStatus}=await request('https://open.tiktokapis.com/v2/user/info/?fields=open_id%2Cdisplay_name',{method:'GET',headers:{Authorization:`Bearer ${token}`,Accept:'application/json'}})
      if(data.error?.code!=='ok')rejectProvider('SOCIAL_TIKTOK_PROFILE_REJECTED',422,httpStatus,data)
      return data.data?.user
    }
  }
}
