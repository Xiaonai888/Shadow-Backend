import {authorAutoPostRuntimeConfig} from './authorAutoPostRuntimeConfig.service.js'

function report(code,detail){
 console.error('AUTHOR_AUTO_POST_STARTUP_ERROR',code,...(detail?[detail]:[]))
}

export function createAuthorAutoPostBootstrap({env=process.env,initialize,onError=report}={}){
 if(typeof initialize!=='function'||typeof onError!=='function')throw new TypeError('AUTHOR_AUTO_POST_BOOTSTRAP_DEPENDENCIES')
 let runtime=null,pending=null,generation=0
 function start(){
  const config=authorAutoPostRuntimeConfig(env)
  if(!config.enabled){if(config.code!=='AUTHOR_AUTO_POST_RUNTIME_DISABLED')onError(config.code);return Promise.resolve(false)}
  if(env.AUTHOR_AUTO_POST_API_ENABLED!=='true'){onError('AUTHOR_AUTO_POST_API_REQUIRED');return Promise.resolve(false)}
  if(runtime?.isStarted())return Promise.resolve(true)
  if(pending)return pending
  const current=generation
  pending=Promise.resolve().then(async()=>{
   let candidate
   try{
    candidate=await initialize()
    if(current!==generation||!authorAutoPostRuntimeConfig(env).enabled||env.AUTHOR_AUTO_POST_API_ENABLED!=='true'){candidate.stop();return false}
    if(candidate.start()!==true){candidate.stop();onError('AUTHOR_AUTO_POST_RUNTIME_START_REJECTED');return false}
    runtime=candidate
    return true
   }catch(error){
    try{candidate?.stop()}catch{}
    const detail=typeof error?.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(error.code)?error.code:undefined
    onError('AUTHOR_AUTO_POST_RUNTIME_INIT_FAILED',detail)
    return false
   }
  }).finally(()=>{pending=null})
  return pending
 }
 function stop(){generation++;const old=runtime;runtime=null;old?.stop()}
 return {start,stop,isStarted:()=>runtime?.isStarted()===true}
}

async function initialize(){
 const [dbModule,assembly,extractor,memory,fb,fbPromotion,ig,threads,threadsGraph,media,r2,connection,threadsOAuth,threadsEnv]=await Promise.all([
  import('../../config/supabase.js'),
  import('./authorAutoPostRuntimeAssembly.service.js'),
  import('../telegramPromotion/extractor.service.js'),
  import('../memoryGuard.service.js'),
  import('./facebookGraph.service.js'),
  import('./facebookPromotionPublisher.service.js'),
  import('./instagramPromotionPublisher.service.js'),
  import('./threadsPromotionPublisher.service.js'),
  import('./threadsGraphTransport.service.js'),
  import('./socialPromotionMedia.service.js'),
  import('../r2Storage.service.js'),
  import('./authorAutoPostConnectionAssembly.service.js'),
  import('./threadsOAuth.service.js'),
  import('./authorAutoPostThreadsOAuth.service.js')
 ])
 const db=dbModule.supabase,env=process.env
 const {data,error}=await db.rpc('author_auto_post_global_settings_v1',{})
 if(error||data?.state!=='ok'||typeof data.settings?.enabled!=='boolean'||!Array.isArray(data.settings.enabled_platforms))throw Object.assign(new Error('AUTHOR_AUTO_POST_DATABASE_NOT_READY'),{code:'AUTHOR_AUTO_POST_DATABASE_NOT_READY'})
 const admit=()=>{
  const result=memory.evaluateHeavyJobAdmission({jobType:'r2_image',estimatedJobMb:140})
  return {...result,allowed:result?.allowed===true&&!result.active_manga_upload}
 }
 const prepareMedia=media.createSocialPromotionMedia({publicUrl:env.R2_PUBLIC_URL,uploadFile:r2.uploadFileToR2,deleteFile:r2.deleteR2ObjectByUrl,admit,lifecycleReady:()=>env.SOCIAL_PROMOTION_R2_LIFECYCLE_READY==='true'})
 const providers={facebook:{publishPage:fb.publishFacebookPagePost,publishPromotion:fbPromotion.publishFacebookPromotion},instagram:{prepareMedia,prepare:ig.prepareInstagramPromotion,carousel:ig.createInstagramCarousel,publish:ig.publishInstagramContainer},telegram:true}
 if(env.SOCIAL_THREADS_APP_ID&&env.SOCIAL_THREADS_APP_SECRET&&env.SOCIAL_THREADS_AUTHOR_OAUTH_REDIRECT_URI){
  const threadConfig=threadsEnv.authorThreadsEnvironment(env)
  providers.threads={prepareMedia,publisher:threads.createThreadsPromotionPublisher({env:threadConfig}),request:threadsGraph.createThreadsGraph({env:threadConfig})}
 }
 const connections=connection.createAuthorAutoPostConnectionAssembly({db,env})
 const refreshProviders={threads:{refreshUserToken:token=>threadsOAuth.createThreadsOAuth({env:threadsEnv.authorThreadsEnvironment(env)}).refreshUserToken(token),verifyAccount:(token,id)=>threadsOAuth.createThreadsOAuth({env:threadsEnv.authorThreadsEnvironment(env)}).verifyAccount(token,id)},tiktok:{refresh:input=>connections.get('tiktok').refresh(input)}}
 return assembly.createAuthorAutoPostRuntimeAssembly({db,plainText:extractor.promotionPlainText,providers,refreshProviders,admit,env,onError:({code})=>report(code)})
}

const bootstrap=createAuthorAutoPostBootstrap({initialize})
export const startAuthorAutoPostScheduler=()=>bootstrap.start()
export const stopAuthorAutoPostScheduler=()=>bootstrap.stop()
