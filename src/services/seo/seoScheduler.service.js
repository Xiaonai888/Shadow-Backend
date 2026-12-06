import { randomUUID } from 'node:crypto'
import { validateSchedulerClaim,schedulerOutcome } from './seoSchedulerPolicy.service.js'
// One bounded job per tick. DB lease spans the full job (including R2); R2 CAS
// still protects publication if a lease expires. No timer or external route here.
export function createSeoScheduler({rpc,runJob,makeToken=randomUUID}={}) {
 if(typeof rpc!=='function'||typeof runJob!=='function'||typeof makeToken!=='function')throw Error('SEO_SCHEDULER_DEPENDENCIES')
 let running=false
 return Object.freeze({async tick(){
  if(running)return {status:'busy'}
  running=true
  let token,claimed=false,finished=false
  try{
   token=makeToken()
   const claim=validateSchedulerClaim(await rpc('shadow_seo_scheduler_claim_v1',{p_token:token}))
   if(claim.status!=='claimed')return claim
   claimed=true
   const result=schedulerOutcome(claim.mode,await runJob(claim.mode))
   const ok=await rpc('shadow_seo_scheduler_finish_v1',{p_token:token,p_outcome:result.outcome,p_ack:result.ack})
   // An unconfirmed finish must never acknowledge success locally.
   finished=true
   if(ok!==true)return {status:'lease_lost'}
   return {status:result.outcome,mode:claim.mode}
  }catch{
   if(claimed&&!finished){try{await rpc('shadow_seo_scheduler_finish_v1',{p_token:token,p_outcome:'failed',p_ack:null})}catch{/* lease expiry is the recovery path */}}
   return {status:'failed'}
  }finally{running=false}
 }})
}
