import {autoPostError} from './authorAutoPostRpc.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
const validToken=v=>typeof v==='string'&&v.length>0&&v.length<=16384&&!/\s/.test(v)
const tasks=new Set(['CREATE_CONTENT','MANAGE','PROFILE_PLUS_CREATE_CONTENT','PROFILE_PLUS_FULL_CONTROL','PROFILE_PLUS_MANAGE'])
export function authorInstagramEnvironment(env=process.env){
 const redirect=env.SOCIAL_META_AUTHOR_INSTAGRAM_OAUTH_REDIRECT_URI||'https://shadowerabook.site/author/auto-post/instagram/callback'

const config=env.SOCIAL_META_AUTHOR_INSTAGRAM_LOGIN_CONFIG_ID||env.SOCIAL_META_AUTHOR_LOGIN_CONFIG_ID||env.SOCIAL_META_LOGIN_CONFIG_ID
 // Compare complete callback URLs, not URL substrings; keep Instagram's callback separate.
 try{const u=new URL(redirect);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname==='/'||u.href!==redirect||redirect===env.SOCIAL_META_OAUTH_REDIRECT_URI||redirect===env.SOCIAL_META_AUTHOR_OAUTH_REDIRECT_URI||!/^\d{1,40}$/.test(config||''))throw new Error()}catch{throw autoPostError('IG_CONFIG_REQUIRED',503)}
 return {...env,SOCIAL_META_OAUTH_REDIRECT_URI:redirect,SOCIAL_META_LOGIN_CONFIG_ID:config}
}
export function createAuthorAutoPostInstagramOAuth({connections,selection,stateStore,facebook,grantedPermissions,clock=Date.now}={}){
 if(![connections?.access,selection?.stage,selection?.select,stateStore?.issue,stateStore?.consume,facebook?.authorizationUrl,facebook?.exchangeCode,facebook?.extendUserToken,facebook?.accountPage,grantedPermissions,clock].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_IG_DEPENDENCIES')
 async function context(actor){const c=authorConnectionContext(await connections.access(actor,'instagram'));return {c,stateContext:{actorId:`author-ig:${c.authorId}`,sessionBinding:c.sessionHash,provider:'facebook'}}}
 return {async start(actor){const {stateContext}=await context(actor);return {authorizationUrl:facebook.authorizationUrl(await stateStore.issue(stateContext))}},async complete(actor,{code,state}={}){
  if(typeof code!=='string'||!code||code.length>8192||/\s/.test(code)||typeof state!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(state))throw autoPostError('IG_CODE_INVALID')
  const {c,stateContext}=await context(actor)
  await stateStore.consume(stateContext,state)
  const initial=await facebook.exchangeCode(code)
  if(!validToken(initial?.token))throw autoPostError('IG_TOKEN_INVALID',502)
  const grant=await facebook.extendUserToken(initial.token)
  const now=clock()
  if(!validToken(grant?.token)||!Number.isSafeInteger(grant.expiresIn)||grant.expiresIn<=600||grant.expiresIn>31536000||!Number.isFinite(now))throw autoPostError('IG_TOKEN_INVALID',502)
  if((await grantedPermissions(grant.token))?.instagram!==true)throw autoPostError('IG_PERMISSION_REQUIRED',403)
  const accounts=new Map(),cursors=new Set();let after=null
  for(let i=0;i<4;i++){
   const result=await facebook.accountPage(grant.token,after)
   if(!Array.isArray(result?.pages)||result.pages.length>25||result.after!==null&&(typeof result.after!=='string'||!result.after||cursors.has(result.after)))throw autoPostError('IG_ACCOUNT_RESPONSE_INVALID',502)
   for(const page of result.pages){
    if(!Array.isArray(page?.tasks))throw autoPostError('IG_ACCOUNT_RESPONSE_INVALID',502)
    if(!page.instagram||!page.tasks.some(t=>tasks.has(t)))continue
    const {id,username}=page.instagram
    if(!authorExternalId('instagram',id)||typeof username!=='string'||!username.trim()||username.length>300)throw autoPostError('IG_ACCOUNT_RESPONSE_INVALID',502)
    accounts.set(id,{externalId:id,displayName:username.trim()})
   }
   after=result.after;if(after===null)break;cursors.add(after)
  }
  if(after!==null)throw autoPostError('IG_ACCOUNT_LIMIT',422)
  if(!accounts.size)throw autoPostError('IG_ACCOUNT_NOT_FOUND',404)
  return selection.stage(c,[...accounts.values()],grant.token,new Date(now+grant.expiresIn*1000).toISOString())
 },async select(actor,input){const {c}=await context(actor);return selection.select(c,input)}}
}
