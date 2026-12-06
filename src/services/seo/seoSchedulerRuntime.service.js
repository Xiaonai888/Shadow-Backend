import { createSeoScheduler } from './seoScheduler.service.js'
import { SEO_SCHEDULER } from './seoSchedulerPolicy.service.js'
// No automatic start on import. Existing manual job runner is reused. Start only
// after SQL installation, initial reconciliation, verified full publish and owner approval.
// Recovery polling is not instant invalidation. A later mutation hook must call wake.
export function createSeoSchedulerRuntime({env=process.env,load=async()=>{
 const [{supabase},{runStorySeoJob}]=await Promise.all([import('../../config/supabase.js'),import('../../../scripts/story-seo-job.mjs')])
 return {rpc:async(name,args)=>{
  const {data,error}=await supabase.rpc(name,args).abortSignal(AbortSignal.timeout(SEO_SCHEDULER.rpcTimeoutMs))
  if(error)throw Error('SEO_SCHEDULER_RPC_FAILED')
  return data
 },runJob:mode=>runStorySeoJob(mode,env)}
},setTimer=setTimeout,clearTimer=clearTimeout,now=Date.now,log=console.warn}={}){
 let started=false,running=false,pending=false,timer=null,due=Infinity,scheduler=null
 const enabled=()=>['SHADOW_SEO_SCHEDULER_ENABLED','SHADOW_SEO_JOB_ENABLED','SHADOW_SEO_MAINTENANCE_ENABLED','SHADOW_STORY_SEO_PUBLISHER_ENABLED'].every(k=>env[k]==='true')
 function schedule(ms){
  if(!started||!enabled())return
  const at=now()+ms
  if(timer!==null&&due<=at)return
  if(timer!==null)clearTimer(timer)
  due=at;timer=setTimer(()=>{timer=null;due=Infinity;void tick()},ms);timer?.unref?.()
 }
 async function tick(){
  if(!started||!enabled())return
  if(running){pending=true;return}
  running=true
  let delay=SEO_SCHEDULER.recoveryMs
  try{
   scheduler ||= createSeoScheduler(await load())
   const result=await scheduler.tick()
   if(['continue','full_required'].includes(result.status))delay=SEO_SCHEDULER.continueMs
   if(['failed','lease_lost'].includes(result.status))log('[story-seo-scheduler]',result.status)
  }catch{log('[story-seo-scheduler]','failed')}
  finally{running=false;if(pending){pending=false;delay=Math.min(delay,SEO_SCHEDULER.continueMs)}schedule(delay)}
 }
 return Object.freeze({start(){if(started||!enabled())return false;started=true;schedule(SEO_SCHEDULER.wakeMs);return true},wake(){if(!started||!enabled())return false;if(running)pending=true;else schedule(SEO_SCHEDULER.wakeMs);return true},stop(){started=false;pending=false;if(timer!==null)clearTimer(timer);timer=null;due=Infinity}})
}
const runtime=createSeoSchedulerRuntime()
export const startStorySeoScheduler=()=>runtime.start()
export const wakeStorySeoScheduler=()=>runtime.wake()
export const stopStorySeoScheduler=()=>runtime.stop()
