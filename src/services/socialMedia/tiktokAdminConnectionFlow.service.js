import {createHash} from 'node:crypto'
import {TikTokOAuthError,tiktokOAuthDiagnostic} from './tiktokOAuthTransport.service.js'
import {encryptTikTokTokens} from './tiktokTokenVault.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=(code,status=400)=>{throw new TikTokOAuthError(code,status)}
export function verifiedTikTokAdminContext(req){
  if(req?.admin?.has_all_permissions!==true)fail('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
  const actorId=req.admin.admin_id,sessionId=req.admin.session?.id,deviceId=req.admin.device?.id,bearer=req.headers?.authorization
  if(typeof actorId!=='string'||!actorId||actorId.length>128||typeof sessionId!=='string'||!uuid.test(sessionId)||typeof deviceId!=='string'||!uuid.test(deviceId)||typeof bearer!=='string'||bearer.length>16400||!/^Bearer [^\s]+$/.test(bearer))fail('SOCIAL_TIKTOK_SESSION_INVALID',401)
  return {actorId,sessionHash:createHash('sha256').update(JSON.stringify([sessionId.toLowerCase(),deviceId.toLowerCase()])).digest('hex')}
}
function body(req,keys){const b=req.body;if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k)))fail('SOCIAL_TIKTOK_INPUT_INVALID');return b}
// Domain-separated, session-bound, non-reversible correlation identifier. Not a raw
// state, not the existing state-table hash, and never used as authorization evidence.
function diagnosticLink(ctx,state){
  const hash=createHash('sha256').update(JSON.stringify(['shadow-tiktok-diagnostic-v1',ctx.actorId,ctx.sessionHash,state])).digest('hex')
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`
}
async function safe(work){try{return await work()}catch{return null}}
function diagnosticRecorder(diagnostics,ctx){
  let id=null
  const events=[]
  function mark({stage,source='backend',status,durationMs,error}){
    if(!diagnostics)return
    const code=error instanceof TikTokOAuthError?error.code:['SOCIAL_MEDIA_KEY_INVALID','SOCIAL_TIKTOK_VAULT_CONTEXT_INVALID','SOCIAL_TIKTOK_VAULT_TOKEN_INVALID'].includes(error?.message)?error.message:undefined
    events.push({stage,source,status,durationMs,errorCode:code,httpStatus:error instanceof TikTokOAuthError?error.status:undefined,...(source==='provider'?tiktokOAuthDiagnostic(error):{})})
  }
  async function run(stage,source,work){
    const started=performance.now()
    try{const value=await work();mark({stage,source,status:'success',durationMs:Math.round(performance.now()-started)});return value}
    catch(error){mark({stage,source,status:'failed',durationMs:Math.round(performance.now()-started),error});throw error}
  }
  async function begin(){if(diagnostics&&!id)id=await safe(()=>diagnostics.begin({actorId:ctx.actorId,platform:'tiktok'}));return id}
  async function attach(state){if(id)await safe(()=>diagnostics.attachLink(id,diagnosticLink(ctx,state)))}
  async function claim(state){
    if(!diagnostics)return
    const attempt=await safe(()=>diagnostics.findByLink(diagnosticLink(ctx,state)))
    if(attempt?.platform==='tiktok')id=attempt.id
  }
  async function finish(status){
    if(!diagnostics||!id)return
    for(let i=0;i<events.length;i+=4)await Promise.all(events.slice(i,i+4).map(event=>safe(()=>diagnostics.record(id,event))))
    await safe(()=>diagnostics.setStatus(id,status))
  }
  return {mark,run,begin,attach,claim,finish,hasFailure:()=>events.some(event=>event.status==='failed')}
}
export function createTikTokAdminConnectionFlow({store,oauth,encrypt=encryptTikTokTokens,diagnostics=null,preflight=null}={}){
  if(![store?.issue,store?.consume,store?.save,store?.list,store?.setLanguage,store?.remove,oauth?.authorizationUrl,oauth?.complete,encrypt].every(f=>typeof f==='function'))throw new TypeError('SOCIAL_TIKTOK_FLOW_DEPENDENCIES')
  return {
    async start(req){
      const ctx=verifiedTikTokAdminContext(req);body(req,[])
      if(!diagnostics){const state=await store.issue(ctx);return {state,url:oauth.authorizationUrl(state),expiresIn:600}}
      const log=diagnosticRecorder(diagnostics,ctx)
      await log.begin()
      log.mark({stage:'admin_authentication',source:'admin',status:'success'})
      log.mark({stage:'admin_permission',source:'admin',status:'success'})
      // Format check only; actual vault encryption is separately recorded on completion.
      if(/^[a-fA-F0-9]{64}$/.test(process.env.SOCIAL_MEDIA_TOKEN_KEY||''))log.mark({stage:'token_vault_check',status:'success'})
      else log.mark({stage:'token_vault_check',status:'failed',error:new Error('SOCIAL_MEDIA_KEY_INVALID')})
      try{
        if(typeof preflight==='function')await log.run('provider_configuration','backend',preflight)
        const state=await log.run('create_oauth_session','database',()=>store.issue(ctx))
        await log.attach(state)
        const url=await log.run('generate_authorization_url','backend',()=>oauth.authorizationUrl(state))
        log.mark({stage:'receive_callback',status:'waiting'})
        await log.finish('waiting')
        return {state,url,expiresIn:600}
      }catch(error){await log.finish('failed');throw error}
    },
    async complete(req){
      const ctx=verifiedTikTokAdminContext(req),{code,state}=body(req,['code','state'])
      if(!diagnostics){const account=await oauth.complete({code,state,consumeState:value=>store.consume(ctx,value)});const cipher=encrypt(account.externalId,account);return {account:await store.save(account,cipher),autoPostAvailable:false}}
      const log=diagnosticRecorder(diagnostics,ctx)
      // This endpoint receives the Admin client completion request, not a direct provider callback.
      let consumed=false
      try{
        const account=await oauth.complete({code,state,consumeState:async value=>{
          const ok=await store.consume(ctx,value)
          // Never correlate a rejected, expired, foreign or replayed state with a real attempt.
          if(ok===true){consumed=true;await log.claim(value)}
          return ok
        },observeStage:log.mark})
        const cipher=await log.run('encrypt_token','backend',()=>encrypt(account.externalId,account))
        const saved=await log.run('save_connections','database',()=>store.save(account,cipher))
        // Successful save is authoritative. Do not claim automatic posting or UI refresh.
        await log.begin();await log.finish('success')
        return {account:saved,autoPostAvailable:false}
      }catch(error){
        // Invalid input before the observer can run is a separate authenticated request report,
        // not a failure of the original pending attempt. No raw state/authorization code is stored.
        if(!log.hasFailure()&&!consumed)log.mark({stage:'receive_callback',source:'admin',status:'failed',error})
        await log.begin();await log.finish('failed');throw error
      }
    },
    async list(req){verifiedTikTokAdminContext(req);const q=req.query||{};if(Object.keys(q).some(k=>!['language','page'].includes(k))||(q.page!==undefined&&(typeof q.page!=='string'||!/^\d{1,4}$/.test(q.page))))fail('SOCIAL_TIKTOK_LIST_INVALID');return store.list({language:q.language??'all',page:q.page===undefined?1:Number(q.page)})},
    async setLanguage(req){verifiedTikTokAdminContext(req);const {language,revision}=body(req,['language','revision']);return store.setLanguage(req.params.id,language,revision)},
    async remove(req){verifiedTikTokAdminContext(req);const {revision}=body(req,['revision']);return store.remove(req.params.id,revision)}
  }
}
export function wrapTikTokAdminOperation(fn,{onError=()=>{}}={}){
  return async(req,res)=>{try{return res.json({ok:true,...await fn(req)})}catch(error){const known=error instanceof TikTokOAuthError&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(error.code||'')&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599;const code=known?error.code:'SOCIAL_TIKTOK_REQUEST_FAILED',status=known?error.status:500;if(status>=500)try{onError(code)}catch{};return res.status(status).json({ok:false,code,message:code})}}
}
