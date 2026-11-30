import {createHmac} from 'node:crypto'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'

const external=/^\d{1,40}$/
const tasks=new Set(['CREATE_CONTENT','MANAGE','PROFILE_PLUS_CREATE_CONTENT','PROFILE_PLUS_FULL_CONTROL','PROFILE_PLUS_MANAGE'])
const validToken=v=>typeof v==='string'&&v.length>0&&v.length<=16384&&!/\s/.test(v)
const validGrant=x=>validToken(x?.token)&&Number.isSafeInteger(x.expiresIn)&&x.expiresIn>0&&x.expiresIn<=31536000
const fail=(code,status=400)=>Object.assign(new Error(code),{code,status})
export function authorFacebookEnvironment(env=process.env){
 const redirect=env.SOCIAL_META_AUTHOR_OAUTH_REDIRECT_URI||'https://shadowerabook.site/author/auto-post/facebook/callback'
 const config=env.SOCIAL_META_AUTHOR_LOGIN_CONFIG_ID||env.SOCIAL_META_LOGIN_CONFIG_ID

 if(!config||redirect===env.SOCIAL_META_OAUTH_REDIRECT_URI){
  throw fail('AUTHOR_AUTO_POST_FACEBOOK_CONFIG_REQUIRED',503)
 }

 return {
  ...env,
  SOCIAL_META_OAUTH_REDIRECT_URI:redirect,
  SOCIAL_META_LOGIN_CONFIG_ID:config
 }
}
export function createAuthorFacebookIdentity({env,fetchImpl=globalThis.fetch}={}){
 const version=env?.SOCIAL_META_GRAPH_VERSION,secret=env?.SOCIAL_META_APP_SECRET
 if(!/^v[1-9]\d*\.\d+$/.test(version||'')||typeof secret!=='string'||!secret||typeof fetchImpl!=='function')throw fail('AUTHOR_AUTO_POST_FACEBOOK_CONFIG_REQUIRED',503)
 return async token=>{
  if(!validToken(token))throw fail('AUTHOR_AUTO_POST_FACEBOOK_TOKEN_INVALID')
  const url=new URL(`https://graph.facebook.com/${version}/me`)
  url.search=new URLSearchParams({fields:'id',appsecret_proof:createHmac('sha256',secret).update(token).digest('hex')}).toString()
  let response,data
  try{response=await fetchImpl(url,{headers:{Authorization:`Bearer ${token}`,Accept:'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});data=await response.json()}catch{throw fail('AUTHOR_AUTO_POST_FACEBOOK_IDENTITY_FAILED',502)}
  if(!response.ok||data?.error||typeof data?.id!=='string'||!external.test(data.id))throw fail('AUTHOR_AUTO_POST_FACEBOOK_IDENTITY_FAILED',502)
  return data.id
 }
}
export function createAuthorAutoPostFacebookOAuth({stateStore,facebook,grantedPermissions,identifyAccount,connections,encryptToken}={}){
 if(![stateStore?.issue,stateStore?.consume,facebook?.authorizationUrl,facebook?.exchangeCode,facebook?.extendUserToken,facebook?.accountPage,grantedPermissions,identifyAccount,connections?.stage,encryptToken].every(x=>typeof x==='function'))throw new TypeError('AUTHOR_AUTO_POST_FACEBOOK_DEPENDENCIES')
 function context(input){const c=authorConnectionContext(input);return {c,stateContext:{actorId:`author:${c.authorId}`,sessionBinding:c.sessionHash,provider:'facebook'}}}
 return {
  async start(input){const {stateContext}=context(input);return {authorizationUrl:facebook.authorizationUrl(await stateStore.issue(stateContext))}},
  async complete(input,{state,code}={}){
   const {c,stateContext}=context(input)
   if(typeof code!=='string'||!code||code.length>8192||/\s/.test(code))throw fail('AUTHOR_AUTO_POST_FACEBOOK_CODE_INVALID')
   await stateStore.consume(stateContext,state)
   const initial=await facebook.exchangeCode(code)
   if(!validGrant(initial))throw fail('AUTHOR_AUTO_POST_FACEBOOK_TOKEN_INVALID',502)
   const grant=await facebook.extendUserToken(initial.token)
   if(!validGrant(grant))throw fail('AUTHOR_AUTO_POST_FACEBOOK_TOKEN_INVALID',502)
   if((await grantedPermissions(grant.token))?.facebook!==true)throw fail('AUTHOR_AUTO_POST_FACEBOOK_PERMISSION_REQUIRED',403)
   const accountId=await identifyAccount(grant.token)
   if(typeof accountId!=='string'||!external.test(accountId))throw fail('AUTHOR_AUTO_POST_FACEBOOK_IDENTITY_FAILED',502)
   const candidates=[],seen=new Set(),cursors=new Set()
   let after=null
   for(let i=0;i<4;i++){
    const page=await facebook.accountPage(grant.token,after)
    if(!Array.isArray(page?.pages)||page.pages.length>25||(page.after!==null&&(typeof page.after!=='string'||!page.after||cursors.has(page.after))))throw fail('AUTHOR_AUTO_POST_FACEBOOK_RESPONSE_INVALID',502)
    for(const p of page.pages){
     if(typeof p?.pageId!=='string'||!external.test(p.pageId)||seen.has(p.pageId)||typeof p.displayName!=='string'||!p.displayName.trim()||p.displayName.length>300||!validToken(p.pageToken)||!Array.isArray(p.tasks))throw fail('AUTHOR_AUTO_POST_FACEBOOK_RESPONSE_INVALID',502)
     seen.add(p.pageId)
     if(!p.tasks.some(t=>tasks.has(t)))continue
     const encrypted=encryptToken(p.pageToken,{ownerType:'author',ownerId:c.authorId,platform:'facebook',externalId:p.pageId})
     if(typeof encrypted!=='string'||encrypted===p.pageToken||!/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(encrypted))throw fail('AUTHOR_AUTO_POST_FACEBOOK_VAULT_FAILED',503)
     candidates.push({external_id:p.pageId,display_name:p.displayName,token_ciphertext:encrypted})
    }
    after=page.after
    if(after===null)break
    cursors.add(after)
   }
   if(after!==null)throw fail('AUTHOR_AUTO_POST_FACEBOOK_PAGE_LIMIT',422)
   return connections.stage(c,accountId,candidates)
  }
 }
}
