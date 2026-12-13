import {createSocialOAuthAdmin} from './socialOAuthAdmin.service.js'
import {createSocialOAuthAccountStore} from './socialOAuthAccountStore.service.js'
import {createFacebookOAuth,facebookOAuthConfig,facebookOAuthDiagnostic,facebookOAuthAuthorizationDetails} from './facebookOAuth.service.js'
import {createFacebookOAuthGrants} from './facebookOAuthGrants.service.js'
import {createFacebookProfileLookup} from './facebookProfile.service.js'
import {createThreadsOAuth} from './threadsOAuth.service.js'
import {threadsGraphConfig,threadsOAuthDiagnostic} from './threadsGraphTransport.service.js'
import {SocialOAuthError} from './socialOAuthState.service.js'
import {verifiedSocialOAuthContext} from './socialOAuthAdminFlow.service.js'
const fail=(code,status=400)=>{throw new SocialOAuthError(code,status)}
const allowed=new Set(['facebook','threads'])
const statePattern=/^[A-Za-z0-9_-]{43}$/
// Writes start immediately, with at most four concurrent writes and per-stage ordering.
// All queued writes settle before the request returns; no detached worker or polling here.
async function safe(work){try{return await work()}catch{return null}}
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const startFailures=new WeakMap()
export function socialOAuthLinkStartFailure(error){return startFailures.get(error)??{}}
function recorder(diagnostics,id){
  const queue=[],active=new Map(),seen=new Set()
  let failedStage=null
  function pump(){
    while(active.size<4){
      const index=queue.findIndex(event=>!active.has(event.stage))
      if(index<0)break
      const [event]=queue.splice(index,1)
      const task=safe(()=>diagnostics.record(id,event)).finally(()=>{active.delete(event.stage);pump()})
      active.set(event.stage,task)
    }
  }
  function mark({stage,status,source='backend',durationMs,error}){
    if(status==='failed')failedStage=stage
    if(!id||!diagnostics)return
    const key=`${stage}:${status}`
    if(seen.has(key)||seen.size>=64)return
    seen.add(key)
    const metadata=source==='provider'?{...facebookOAuthDiagnostic(error),...threadsOAuthDiagnostic(error)}:{}
    queue.push({stage,status,source,durationMs,errorCode:error instanceof SocialOAuthError?error.code:undefined,httpStatus:source!=='provider'&&error instanceof SocialOAuthError?error.status:undefined,...metadata})
    pump()
  }
  async function run(stage,source,work){
    const started=performance.now()
    mark({stage,status:'processing',source})
    try{const value=await work();mark({stage,source,status:'success',durationMs:Math.round(performance.now()-started)});return value}
    catch(error){mark({stage,source,status:'failed',durationMs:Math.round(performance.now()-started),error});throw error}
  }
  async function finish(status){
    if(!id||!diagnostics)return
    while(active.size)await Promise.all([...active.values()])
    await safe(()=>diagnostics.setStatus(id,status))
  }
  return {mark,run,finish,failedStage:()=>failedStage}
}
export function socialOAuthLinkProviders(env=process.env){
  const callback=(value,path)=>{try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||u.pathname!==path||u.href!==value)throw new Error();return value}catch{fail('SOCIAL_LINK_CALLBACK_CONFIG_REQUIRED',503)}}
  const fbEnv=()=>({...env,SOCIAL_META_OAUTH_REDIRECT_URI:callback(env.SOCIAL_META_LINK_REDIRECT_URI,'/api/social-oauth/link/facebook')})
  const thEnv=()=>({...env,SOCIAL_THREADS_OAUTH_REDIRECT_URI:callback(env.SOCIAL_THREADS_LINK_REDIRECT_URI,'/api/social-oauth/link/threads')})
  return {
    facebook(){const e=fbEnv();facebookOAuthConfig(e);return {facebook:createFacebookOAuth({env:e,displayPopup:true}),grantedPermissions:createFacebookOAuthGrants({env:e}),profileLookup:createFacebookProfileLookup({getConfig:()=>facebookOAuthConfig(e)})}},
    threads(){const e=thEnv();threadsGraphConfig(e);return {threads:createThreadsOAuth({env:e})}}
  }
}
export function createSocialOAuthLinkFlow({store,providers=socialOAuthLinkProviders(),clock=Date.now,encryptToken,diagnostics=null}={}){
  if(![store?.issue,store?.claim,store?.stage,store?.fail,providers?.facebook,providers?.threads,clock].every(fn=>typeof fn==='function'))throw new TypeError('SOCIAL_LINK_FLOW_DEPENDENCIES')
  function adapter(provider){if(!allowed.has(provider))fail('SOCIAL_OAUTH_PROVIDER_INVALID');return providers[provider]()}
  return {
    async start(req,provider){
      // Only the authenticated, authorized server context may create a diagnostic attempt.
      // An identity failure is returned with its stage even when no safe report can be created.
      let context
      try{({context}=verifiedSocialOAuthContext({admin:req?.admin,headers:req?.headers,body:{}},provider))}
      catch(error){if(error instanceof SocialOAuthError)startFailures.set(error,{failedStage:error.code==='SOCIAL_ADMIN_PERMISSION_REQUIRED'?'admin_permission':error.code==='SOCIAL_OAUTH_PROVIDER_INVALID'?'provider_configuration':'admin_authentication'});throw error}
      const candidate=diagnostics?await safe(()=>diagnostics.begin({actorId:context.actorId,platform:provider})):null
      const attemptId=uuid(candidate)?candidate:null
      const log=recorder(diagnostics,attemptId)
      if(attemptId){
        log.mark({stage:'admin_authentication',status:'success',source:'admin'})
        log.mark({stage:'admin_permission',status:'success',source:'admin'})
        // Only the format check; successful encryption is a separate stage.
        if(/^[a-fA-F0-9]{64}$/.test(process.env.SOCIAL_MEDIA_TOKEN_KEY||''))log.mark({stage:'token_vault_check',status:'success'})
      }
      let attached=false
      try{
        const a=await log.run('provider_configuration','backend',()=>{const value=adapter(provider);const authorize=provider==='facebook'?value.facebook.authorizationUrl:value.threads.authorizationUrl;authorize('a'.repeat(43));return value})
        const authorize=provider==='facebook'?a.facebook.authorizationUrl:a.threads.authorizationUrl
        const {id,state}=await log.run('create_oauth_session','database',()=>store.issue(req,provider))
        if(attemptId)attached=await safe(()=>diagnostics.attachLink(attemptId,id))===true
        let authorizationUrl
        try{authorizationUrl=await log.run('generate_authorization_url','backend',()=>authorize(state))}catch(error){try{await store.cancel(req,id)}catch{}throw error}
        // A local request-build diagnostic, not proof that Meta accepted authorization.
        // Only authenticated attempts with an existing diagnostics report are logged.
        if(provider==='facebook'&&attemptId){
          try{console.info('SOCIAL_FACEBOOK_AUTHORIZATION_REQUEST',JSON.stringify({diagnosticId:attemptId,request:facebookOAuthAuthorizationDetails(authorizationUrl)}))}catch{}
        }
        log.mark({stage:'receive_callback',status:'waiting'})
        await log.finish('waiting')
        return {id,authorizationUrl,expiresInSeconds:900,...(attached?{diagnosticId:attemptId}:{})}
      }catch(error){
        await log.finish('failed')
        const failure=error instanceof SocialOAuthError?error:new SocialOAuthError('SOCIAL_OAUTH_REQUEST_FAILED',500)
        startFailures.set(failure,{...(attemptId?{diagnosticId:attemptId}:{}),...(log.failedStage()?{failedStage:log.failedStage()}: {})})
        throw failure
      }
    },
    // Only called by the authenticated HTTP status handler AFTER owner/session-bound store.status.
    async diagnosticForVerifiedLink(status){
      if(!diagnostics||!uuid(status?.id)||!allowed.has(status.provider))return null
      const attempt=await safe(()=>diagnostics.findByLink(status.id))
      return attempt?.platform===status.provider&&uuid(attempt.id)?attempt.id:null
    },
    async callback(provider,{state,code,denied=false}={}){
      if(!allowed.has(provider)||typeof state!=='string'||!statePattern.test(state))fail('SOCIAL_LINK_STATE_INVALID')
      if(denied!==true&&(typeof code!=='string'||!code||code.length>8192||/\s/.test(code)))fail('SOCIAL_OAUTH_CODE_INVALID')
      // Claim and validate before correlating with a diagnostic attempt. Never trust raw state or a browser-supplied attempt ID.
      const linkId=await store.claim(provider,state)
      const attempt=diagnostics?await safe(()=>diagnostics.findByLink(linkId)):null
      const log=recorder(diagnostics,attempt?.platform===provider?attempt.id:null)
      log.mark({stage:'receive_callback',status:denied?'failed':'success',error:denied?new SocialOAuthError('SOCIAL_LINK_CALLBACK_FAILED'):undefined})
      log.mark({stage:'validate_oauth_state',status:'success',source:'database'})
      try{
        if(denied===true){await store.fail(linkId);await log.finish('failed');return {status:'failed'}}
        const a=await log.run('provider_configuration','backend',()=>adapter(provider))
        let staged=false,stageAttempted=false
        async function stageRows(rows){
          if(staged)fail('SOCIAL_LINK_STAGE_INVALID',503)
          stageAttempted=true
          if(rows.length)log.mark({stage:'encrypt_token',status:'success'})
          await log.run('stage_connections','database',()=>store.stage(linkId,rows))
          staged=true
          return {saved:rows.length,skipped:0}
        }
        const accountStore=createSocialOAuthAccountStore({clock,encryptToken,db:{async rpc(name,args){
          if(name!=='social_oauth_import_admin_v2')fail('SOCIAL_LINK_STAGE_INVALID',503)
          return {data:await stageRows(args.p_rows)}
        }},facebookDirectory:{async importRows(profile,rows){
          // These fields originate from Meta's verified profile lookup, not the browser.
          // The existing v7 status RPC exposes only platform, external ID and display name.
          const counts=await stageRows(rows.map(row=>({...row,facebook_profile_id:profile.id,facebook_profile_name:profile.name})))
          return {...counts,pageCount:rows.filter(row=>row.platform==='facebook').length}
        }}})
        if(provider==='facebook'){
          const context={provider:'facebook',actorId:'cross-browser',sessionBinding:linkId}
          const service=createSocialOAuthAdmin({clock,facebook:a.facebook,grantedPermissions:a.grantedPermissions,profileLookup:a.profileLookup??null,accountStore,observeStage:log.mark,observeProcessing:true,stateStore:{issue:async()=>fail('SOCIAL_LINK_STAGE_INVALID',503),consume:async(c,s)=>{if(c!==context||s!==state)fail('SOCIAL_LINK_STATE_INVALID');return true}}})
          try{await service.complete(context,{state,code})}catch(error){
            if(!stageAttempted&&error?.code==='SOCIAL_OAUTH_VAULT_UNAVAILABLE')log.mark({stage:'encrypt_token',status:'failed',error})
            throw error
          }
        }else{
          const account=await a.threads.complete(code,{observeStage:log.mark,observeProcessing:true})
          if(account?.platform!=='threads')fail('SOCIAL_THREADS_ACCOUNT_MISMATCH',403)
          try{await accountStore.importAdmin([account])}catch(error){
            if(!stageAttempted&&error?.code==='SOCIAL_OAUTH_VAULT_UNAVAILABLE')log.mark({stage:'encrypt_token',status:'failed',error})
            throw error
          }
        }
        if(!staged){const error=new SocialOAuthError('SOCIAL_LINK_NO_ACCOUNTS',422);log.mark({stage:'stage_connections',status:'failed',error});throw error}
        log.mark({stage:'review_confirm',status:'waiting',source:'admin'})
        await log.finish('review')
        return {status:'review'}
      }catch(error){try{await store.fail(linkId)}catch{}await log.finish('failed');throw error}
    }
  }
}
