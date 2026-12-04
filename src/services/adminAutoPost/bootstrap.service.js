// Explicit startup gate. No import-time jobs and no provider calls during preflight.
// Wire the existing runtime and cleanup factories only in the final server integration.
export const READINESS_CHECKS=Object.freeze([
  'table_posts','table_targets','table_history','rpc_refresh','rpc_create','rpc_action','rpc_list',
  'rpc_claim','rpc_finish','rpc_expire','rpc_unreferenced','media_guard','media_index','history_index','due_index'
])
export function validAdminAutoPostReadiness(data){
  return Array.isArray(data)&&data.length===READINESS_CHECKS.length&&
    new Set(data.map(x=>x?.name)).size===READINESS_CHECKS.length&&
    READINESS_CHECKS.every(name=>data.some(x=>x?.name===name&&x.passed===true))
}
export function adminAutoPostMediaOrigin(value){
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/'?u.origin:null}catch{return null}
}
export function createAdminAutoPostBootstrap({db,env=process.env,createRuntime,createCleanup,onError=()=>{},timers={set:setTimeout,clear:clearTimeout}}={}){
  if(typeof db?.rpc!=='function'||typeof createRuntime!=='function'||typeof createCleanup!=='function'||typeof onError!=='function')throw new TypeError('AAP_BOOTSTRAP_DEPENDENCIES')
  let runtime=null,cleanup=null,pending=null,timer=null,revision=0,ready=false
  const enabled=()=>env.ADMIN_AUTO_POST_ENABLED==='true'
  const cleanupEnabled=()=>enabled()&&ready&&env.ADMIN_AUTO_POST_CLEANUP_ENABLED==='true'
  const report=code=>{try{onError(code)}catch{}}
  const configReady=()=>env.MEDIA_DIRECT_UPLOAD_ENABLED==='true'&&Boolean(adminAutoPostMediaOrigin(env.R2_PUBLIC_URL))&&/^[a-f0-9]{32}$/i.test(env.R2_ACCOUNT_ID||'')&&['R2_BUCKET_NAME','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','JWT_SECRET'].every(k=>Boolean(String(env[k]||'').trim()))
  function scheduleCleanup(delay,epoch){
    if(!cleanupEnabled()||epoch!==revision||!cleanup)return
    timer=timers.set(async()=>{
      timer=null;if(!cleanupEnabled()||epoch!==revision)return
      let result
      try{result=await cleanup.tick()}catch{report('AAP_CLEANUP_TICK_FAILED')}
      scheduleCleanup(result?.hasMore===true&&!result.failed?60000:3600000,epoch)
    },delay);timer?.unref?.()
  }
  function stop(){revision++;ready=false;if(timer!==null)timers.clear(timer);timer=null;cleanup=null;const current=runtime;runtime=null;try{current?.stop()}catch{report('AAP_RUNTIME_STOP_FAILED')}}
  function start(){
    if(!enabled()){stop();return Promise.resolve(false)}
    if(ready)return Promise.resolve(true)
    if(pending)return pending
    const epoch=revision
    pending=Promise.resolve().then(async()=>{
      let candidate
      try{
        if(!configReady()){report('AAP_CONFIG_NOT_READY');return false}
        let request=db.rpc('shadow_aap_readiness_v1')
        if(typeof request?.abortSignal==='function')request=request.abortSignal(AbortSignal.timeout(10000))
        const result=await request
        if(result?.error||!validAdminAutoPostReadiness(result?.data)){report('AAP_DATABASE_NOT_READY');return false}
        if(epoch!==revision||!enabled())return false
        candidate=await createRuntime({db,env,onError:report})
        if(typeof candidate?.router!=='function'||typeof candidate?.start!=='function'||typeof candidate?.stop!=='function')throw Error()
        if(epoch!==revision||!enabled()){candidate.stop();return false}
        // Construct maintenance only when explicitly enabled; never delete on startup.
        const maintenance=env.ADMIN_AUTO_POST_CLEANUP_ENABLED==='true'?await createCleanup({db,env,enabled:cleanupEnabled,onError:report}):null
        if(maintenance&&typeof maintenance.tick!=='function')throw Error()
        if(epoch!==revision||!enabled()){candidate.stop();return false}
        if(candidate.start()!==true)throw Error()
        runtime=candidate;cleanup=maintenance;ready=true
        if(cleanup)scheduleCleanup(3600000,epoch)
        return true
      }catch{try{candidate?.stop?.()}catch{};if(epoch===revision){stop();report('AAP_BOOTSTRAP_FAILED')}return false}
    }).finally(()=>{pending=null})
    return pending
  }
  const router=(req,res,next)=>{
    if(!enabled()||!ready||!runtime){res.set('Cache-Control','private, no-store');return res.status(503).json({ok:false,code:'AAP_NOT_READY'})}
    return runtime.router(req,res,next)
  }
  return Object.freeze({router,start,stop,isReady:()=>enabled()&&ready})
}
