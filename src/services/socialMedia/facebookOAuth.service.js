import {createHmac} from 'node:crypto'
import {SocialOAuthError} from './socialOAuthState.service.js'

// Internal-only metadata; never serialize provider response bodies or credentials.
const diagnosticMetadata=new WeakMap()
export function facebookOAuthDiagnostic(error){return diagnosticMetadata.get(error)??{}}
function rejected(response,data){
  const error=new SocialOAuthError('SOCIAL_OAUTH_META_REJECTED',422), meta={}
  if(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599)meta.httpStatus=response.status
  const e=data?.error
  if(Number.isInteger(e?.code)&&e.code>=0&&e.code<=2147483647)meta.providerErrorCode=e.code
  if(Number.isInteger(e?.error_subcode)&&e.error_subcode>=0&&e.error_subcode<=2147483647)meta.providerErrorSubcode=e.error_subcode
  if(typeof e?.fbtrace_id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(e.fbtrace_id))meta.providerTraceId=e.fbtrace_id
  diagnosticMetadata.set(error,Object.freeze(meta))
  return error
}
const idPattern=/^\d{1,40}$/
const statePattern=/^[A-Za-z0-9_-]{43}$/
const tokenValid=v=>typeof v==='string'&&v.length>0&&v.length<=16384&&!/\s/.test(v)
const idValid=v=>typeof v==='string'&&idPattern.test(v)
export function facebookOAuthConfig(env=process.env){
  const appId=env.SOCIAL_META_APP_ID,secret=env.SOCIAL_META_APP_SECRET,version=env.SOCIAL_META_GRAPH_VERSION,configId=env.SOCIAL_META_LOGIN_CONFIG_ID,redirectUri=env.SOCIAL_META_OAUTH_REDIRECT_URI
  try{
    if(!idValid(appId)||!idValid(configId)||typeof secret!=='string'||!secret.trim()||secret.length>1024||!/^v[1-9]\d*\.\d+$/.test(version||''))throw new Error()
    const url=new URL(redirectUri)
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||url.pathname==='/'||url.href!==redirectUri)throw new Error()
  }catch{throw new SocialOAuthError('SOCIAL_OAUTH_META_CONFIG_REQUIRED',503)}
  return {appId,secret,version,configId,redirectUri}
}
// Only safe, bounded request metadata; never return the URL, state, token, code or secret.
export function facebookOAuthAuthorizationDetails(value){
  try{
    const u=new URL(value),p=u.searchParams
    const match=/^\/(v[1-9]\d*\.\d+)\/dialog\/oauth$/.exec(u.pathname)
    if(u.origin!=='https://www.facebook.com'||u.username||u.password||!match)return null
    let redirectOrigin=null,redirectPath=null
    try{
      const r=new URL(p.get('redirect_uri'))
      if(r.protocol==='https:'&&!r.username&&!r.password&&!r.search&&!r.hash&&!r.port&&r.pathname==='/api/social-oauth/link/facebook'){
        redirectOrigin=r.origin;redirectPath=r.pathname
      }
    }catch{}
    return {graphVersion:match[1],display:p.get('display')==='popup'?'popup':p.has('display')?'other':'default',responseType:p.get('response_type')==='code'?'code':p.get('response_type')==='token'?'token':'other',overrideDefaultResponseType:p.get('override_default_response_type')==='true',hasAppId:idValid(p.get('client_id')),hasConfigurationId:idValid(p.get('config_id')),hasState:statePattern.test(p.get('state')||''),redirectOrigin,redirectPath}
  }catch{return null}
}
export function createFacebookOAuth({env=process.env,fetchImpl=globalThis.fetch,displayPopup=false}={}){
  if(typeof fetchImpl!=='function')throw new TypeError('SOCIAL_OAUTH_FETCH_REQUIRED')
  async function get(path,params,token){
    const c=facebookOAuthConfig(env)
    const url=new URL(`https://graph.facebook.com/${c.version}/${path}`)
    const headers={Accept:'application/json'}
    if(token){
      if(!tokenValid(token))throw new SocialOAuthError('SOCIAL_OAUTH_TOKEN_INVALID')
      headers.Authorization=`Bearer ${token}`
      params={...params,appsecret_proof:createHmac('sha256',c.secret).update(token).digest('hex')}
    }
    url.search=new URLSearchParams(params).toString()
    let response,data
    try{response=await fetchImpl(url,{method:'GET',headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});data=await response.json()}catch{throw new SocialOAuthError('SOCIAL_OAUTH_META_UNAVAILABLE',502)}
    if(!response.ok||!data||data.error)throw rejected(response,data)
    return data
  }
  function seconds(value){
    if(typeof value==='string'&&/^[0-9]{1,15}$/.test(value))value=Number(value)
    return Number.isSafeInteger(value)&&value>=0?value:null
  }
  // Report only fixed categories. Never copy raw fields, timestamps or identity data.
  function expiryKind(obj,key){
    if(!Object.hasOwn(obj,key))return 'MISSING'
    const value=obj[key]
    if(value===null)return 'NULL'
    if(value==='')return 'EMPTY'
    if(typeof value!=='string'&&typeof value!=='number')return 'TYPE'
    if(typeof value==='number'&&value<0)return 'NEGATIVE'
    const n=seconds(value)
    if(n===null)return typeof value==='string'?'BADTEXT':'BADNUMBER'
    if(n===0)return typeof value==='string'?'TEXTZERO':'ZERO'
    return n<=Math.floor(Date.now()/1000)?'PAST':'FUTURE'
  }
  async function tokenResult(stage,data){
    const token=data?.access_token
    // Only fixed codes reach the Admin report and logs, never the response or a credential.
    function fail(code,cause,exchangeInfo){
      const error=new SocialOAuthError(code,502)
      // The existing recorder merges this metadata when writing a failed provider event.
      // Preserve the original exception code for OAuth handlers and every other stage.
      if(
  (stage==='exchange_token'||stage==='extend_token') &&
  code==='SOCIAL_FB_EXPIRY_UNCONFIRMED' &&
  exchangeInfo
){
        try{
          const input=expiryKind(data,'expires_in')
          const expiry=expiryKind(exchangeInfo,'expires_at')
          const access=expiryKind(exchangeInfo,'data_access_expires_at')
          const errorCode=`SOCIAL_FB_EX_IN_${input}_AT_${expiry}_DATA_${access}`
          diagnosticMetadata.set(error,Object.freeze({errorCode}))
        }catch{/* Diagnostic failure must not influence authorization. */}
      }
      if(cause)diagnosticMetadata.set(error,Object.freeze({...facebookOAuthDiagnostic(cause)}))
      try{console.warn('SOCIAL_FACEBOOK_TOKEN_CHECK',JSON.stringify({stage,code}))}catch{}
      throw error
    }
    if(token==null||token==='')fail('SOCIAL_FB_ACCESS_TOKEN_MISSING')
    if(!tokenValid(token))fail('SOCIAL_FB_ACCESS_TOKEN_MALFORMED')
    let expiresIn=seconds(data.expires_in)
    if(data.expires_in==null||expiresIn===0){
      // Check this exact token with the same app. Never retry the single-use login code.
      const c=facebookOAuthConfig(env)
      let info
      try{
        const result=await get('debug_token',{input_token:token},c.appId+'|'+c.secret)
        info=result?.data
      }catch(error){
        if(error?.code==='SOCIAL_OAUTH_META_REJECTED')fail('SOCIAL_FB_DEBUG_REJECTED',error)
        fail('SOCIAL_FB_DEBUG_UNAVAILABLE',error)
      }
      if(!info||info.error||info.is_valid!==true)fail('SOCIAL_FB_DEBUG_INVALID')
      if(info.app_id!==c.appId)fail('SOCIAL_FB_APP_MISMATCH')
      if(info.type!=='USER'||!idValid(info.user_id))fail('SOCIAL_FB_USER_TOKEN_REQUIRED')
      const expiry=seconds(info.expires_at)

if(
  expiry === 0 &&
  (stage === 'exchange_token' || stage === 'extend_token')
){
  const accessExpiry=seconds(info.data_access_expires_at)

  if(
    accessExpiry===null ||
    accessExpiry<=Math.ceil(Date.now()/1000)
  ){
    fail('SOCIAL_FB_EXPIRY_UNCONFIRMED',null,info)
  }

  console.warn('SOCIAL_FACEBOOK_TOKEN_CHECK',JSON.stringify({
    stage,
    status:'warning',
    code:'SOCIAL_FB_ZERO_EXPIRY_VERIFIED'
  }))

  return {
    token,
    expiresIn:null,
    expiryStatus:'verified_zero'
  }
}

if(!expiry)fail('SOCIAL_FB_EXPIRY_UNCONFIRMED',null,info)
      let deadline=expiry
      if(info.data_access_expires_at!=null){
        const limit=seconds(info.data_access_expires_at)
        if(limit===null)fail('SOCIAL_FB_EXPIRY_INVALID')
        if(limit>0)deadline=Math.min(expiry,limit)
      }
      expiresIn=deadline-Math.ceil(Date.now()/1000)
      if(expiresIn<=0)fail('SOCIAL_FB_TOKEN_EXPIRED')
    }
    if(expiresIn===null||expiresIn<1)fail('SOCIAL_FB_EXPIRY_INVALID')
    if(expiresIn>31536000)fail('SOCIAL_FB_EXPIRY_OUT_OF_RANGE')
    return {token,expiresIn}
  }
  return {
    authorizationUrl(state){
      if(typeof state!=='string'||!statePattern.test(state))throw new SocialOAuthError('SOCIAL_OAUTH_STATE_INVALID')
      const c=facebookOAuthConfig(env),url=new URL(`https://www.facebook.com/${c.version}/dialog/oauth`)
      url.search=new URLSearchParams({client_id:c.appId,redirect_uri:c.redirectUri,config_id:c.configId,state,response_type:'code',override_default_response_type:'true'}).toString()
      if(displayPopup===true)url.searchParams.set('display','popup')
      return url.href
    },
    async exchangeCode(code){
      if(typeof code!=='string'||!code||code.length>8192||/\s/.test(code))throw new SocialOAuthError('SOCIAL_OAUTH_CODE_INVALID')
      const c=facebookOAuthConfig(env)
      return tokenResult('exchange_token',await get('oauth/access_token',{client_id:c.appId,client_secret:c.secret,redirect_uri:c.redirectUri,code}))
    },
    async extendUserToken(token){
      if(!tokenValid(token))throw new SocialOAuthError('SOCIAL_OAUTH_TOKEN_INVALID')
      const c=facebookOAuthConfig(env)
      return tokenResult('extend_token',await get('oauth/access_token',{grant_type:'fb_exchange_token',client_id:c.appId,client_secret:c.secret,fb_exchange_token:token}))
    },
    async accountPage(token,after=null){
      if(!tokenValid(token)||after!==null&&(typeof after!=='string'||!after||after.length>4096||/\s/.test(after)))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_QUERY_INVALID')
      const params={fields:'id,name,access_token,tasks,instagram_business_account{id,username}',limit:'25',...(after?{after}:{})}
      const data=await get('me/accounts',params,token)
      if(!Array.isArray(data?.data)||data.data.length>25)throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_RESPONSE_INVALID',502)
      const pages=data.data.map(row=>{
        if(!idValid(row?.id)||typeof row.name!=='string'||!row.name.trim()||row.name.length>300||!tokenValid(row.access_token)||!Array.isArray(row.tasks)||row.tasks.some(x=>typeof x!=='string'))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_RESPONSE_INVALID',502)
        const ig=row.instagram_business_account
        if(ig!=null&&(!idValid(ig.id)||typeof ig.username!=='string'||!ig.username.trim()||ig.username.length>300))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_RESPONSE_INVALID',502)
        return {pageId:row.id,displayName:row.name,pageToken:row.access_token,tasks:row.tasks,instagram:ig?{id:ig.id,username:ig.username}:null}
      })
      const next=data.paging?.next?data.paging?.cursors?.after:null
      if(next!==null&&(typeof next!=='string'||!next||next.length>4096||/\s/.test(next)||next===after))throw new SocialOAuthError('SOCIAL_OAUTH_ACCOUNT_CURSOR_INVALID',502)
      return {pages,after:next}
    }
  }
}
