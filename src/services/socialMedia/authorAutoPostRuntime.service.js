import {authorAutoPostRuntimeConfig} from './authorAutoPostRuntimeConfig.service.js'

// A wake during an in-flight job is not dropped: it is serviced after the
// current job finishes. Timers are owned by a generation so stop/start cannot
// schedule an extra concurrent worker from an old timer callback.
export function createAuthorAutoPostRuntime({worker,refresh=null,env=process.env,admit,onError=()=>{},clock=Date.now,schedule=setTimeout,cancel=clearTimeout}={}){
 if(![worker?.runWorker,worker?.expireClaim,admit,onError,clock,schedule,cancel].every(fn=>typeof fn==='function')||(refresh!==null&&typeof refresh.run!=='function'))throw new TypeError('AUTHOR_AUTO_POST_RUNTIME_DEPENDENCIES')
 let started=false,active=false,timer=null,generation=0,idle=0,errors=0,lastRecovery=null,lastRefresh=null,wakePending=false
 const report=code=>{try{onError({code})}catch{}}
 function arm(delay){
  if(!started||active||timer!==null)return
  const owner=generation
  timer=schedule(()=>{
   if(owner!==generation||!started)return
   timer=null;void tick()
  },delay)
  timer?.unref?.()
 }
 async function tick(){
  if(!started||active)return
  const own=generation
  const config=authorAutoPostRuntimeConfig(env)
  if(!config.enabled){stop();if(config.code!=='AUTHOR_AUTO_POST_RUNTIME_DISABLED')report(config.code);return}
  if(config.refreshEnabled&&!refresh){stop();report('AUTHOR_AUTO_POST_REFRESH_PROVIDER_REQUIRED');return}
  active=true
  let next=60000
  const current=()=>started&&generation===own
  try{
   if(!admit()?.allowed)return
   const now=clock()
   if(!Number.isFinite(now))throw new Error()
   if(lastRecovery===null||now<lastRecovery||now-lastRecovery>=300000){await worker.expireClaim();lastRecovery=now}
   if(!current()||!admit()?.allowed)return
   if(config.refreshEnabled&&(lastRefresh===null||now<lastRefresh||now-lastRefresh>=300000)){
    const outcome=await refresh.run();lastRefresh=now
    if(outcome?.state==='error')report('AUTHOR_AUTO_POST_REFRESH_WORKER_FAILED')
    else if(outcome?.state==='refreshed'||outcome?.state==='reauth_required')lastRefresh=now-270000
   }
   if(!current()||!admit()?.allowed)return
   const outcome=await worker.runWorker()
   if(!outcome||!['idle','busy','cancelled','ok','already_finished','claim_lost'].includes(outcome.state))throw new Error()
   errors=0
   if(outcome.state==='idle'){idle=Math.min(idle+1,4);next=Math.min(60000*2**(idle-1),300000)}
   else{idle=0;next=outcome.state==='busy'?60000:10000}
  }catch{errors=Math.min(errors+1,4);next=Math.min(60000*2**(errors-1),300000);report('AUTHOR_AUTO_POST_RUNTIME_TICK_FAILED')}
  finally{
   active=false
   if(started){
    const woke=wakePending
    wakePending=false
    if(generation!==own||woke){idle=0;arm(1000)}
    else arm(next)
   }else wakePending=false
  }
 }
 function stop(){started=false;generation++;wakePending=false;if(timer!==null){cancel(timer);timer=null}}
 return {start(){
  if(started)return true
  const config=authorAutoPostRuntimeConfig(env)
  if(!config.enabled){if(config.code!=='AUTHOR_AUTO_POST_RUNTIME_DISABLED')report(config.code);return false}
  if(config.refreshEnabled&&!refresh){report('AUTHOR_AUTO_POST_REFRESH_PROVIDER_REQUIRED');return false}
  started=true;generation++;idle=0;errors=0;wakePending=false;arm(1000);return true
 },stop,isStarted:()=>started,wake(){
  if(!started)return false
  if(active){wakePending=true;return true}
  if(timer!==null){cancel(timer);timer=null}
  idle=0;arm(1000);return true
 }}
}
