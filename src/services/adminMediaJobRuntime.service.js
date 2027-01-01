// Runtime adapter. Importing does not start the worker. Mount only after
// protected enqueue/status endpoints and readiness are integrated.
import { supabase } from '../config/supabase.js'
import { getAdminMediaConfig, sendAdminMedia } from './adminMediaStorage.service.js'
import { emitAdminIncomeChange } from './adminIncomeEvents.service.js'
import { createAdminMediaJobWorker } from './adminMediaJobWorker.service.js'
import { prepareAdminMediaJobReceipt, cleanupAdminMediaJobReceipt } from './adminMediaJobReceipt.service.js'
import {
  countAdminMediaRequest, observedAdminMediaCall,
  trackAdminMediaWorkerStage, trackAdminMediaCleanupCode,
} from './adminMediaRequestDiagnostics.service.js'
async function rpc(name,args={}) {
  const {data,error}=await supabase.rpc(name,args)
  if(error)throw error
  return data
}
// These flags only distinguish a failed claim from a successful empty claim.
// The underlying worker's public true/false contract remains unchanged.
let jobClaimFailed=false,cleanupClaimFailed=false
export const adminMediaJobWorker=createAdminMediaJobWorker({
  async claim(){try{return await observedAdminMediaCall('job.claim',async()=>{
    const rows=await rpc('claim_admin_media_job_v2');if(!Array.isArray(rows))throw new Error('Invalid claim result');return rows[0]||null
  })}catch(error){jobClaimFailed=true;throw error}},
  prepare:prepareAdminMediaJobReceipt,
  async complete(job,path){
    return observedAdminMediaCall('job.settle',async()=>{
      const result=await rpc('complete_story_payout_media_v2',{p_job_id:job.id,p_lease_id:job.lease_id,p_receipt_path:path})
      // Notify only after confirmed DB commit. Do not expose payout or receipt data.
      if(result?.ok===true&&result.payout_id===job.target_id&&result.paid_at){
        try{emitAdminIncomeChange({source:'story_payout_background'})}catch{}
      }
      return result
    },result=>result?.ok===true&&result.payout_id===job.target_id&&Boolean(result.paid_at))
  },
  finish:(job,outcome,code)=>observedAdminMediaCall('job.finish',()=>rpc('finish_admin_media_job_v1',{p_job_id:job.id,p_lease_id:job.lease_id,p_outcome:outcome,p_error_code:code})),
  cleanup:cleanupAdminMediaJobReceipt,
  report:record=>{trackAdminMediaWorkerStage(record);if(record.stage!=='claim'||record.code)console.info('ADMIN_MEDIA_JOB',JSON.stringify(record))},
})

// Start from the server's existing listen callback. Existing accepted jobs
// continue to recover even when new submissions are paused at the DB gate.
import { createAdminMediaScheduler } from './adminMediaJobApi.service.js'
export const adminMediaJobScheduler=createAdminMediaScheduler({
  tick:async()=>{
    // Skipped and failed claims are not successful empty DB claims.
    // Retain the original readiness/error-retry cadence.
    try{getAdminMediaConfig()}catch{countAdminMediaRequest('job.scheduler.config_disabled');return null}
    if(String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED||'').toLowerCase()!=='true'){
      countAdminMediaRequest('job.scheduler.upload_disabled');return null
    }
    jobClaimFailed=false
    const result=await adminMediaJobWorker.tick()
    return jobClaimFailed?null:result
  },idleMs:120000,maxIdleMs:240000,backoffAfter:3,
  // Max 4-minute recovery check per instance; accepted local enqueue still wakes immediately.
  diagnostic:event=>countAdminMediaRequest(`job.scheduler.${event}`),
  report:code=>console.warn('ADMIN_MEDIA_SCHEDULER',code),
})
// Cleanup is independent of payout settlement and never blocks the next payout.
import { createAdminMediaCleanup } from './adminMediaCleanup.service.js'
const cleanupRunner=createAdminMediaCleanup({
  async claim(){try{return await observedAdminMediaCall('cleanup.claim',async()=>{
    const rows=await rpc('claim_admin_media_cleanup_v4');if(!Array.isArray(rows))throw new Error('Invalid cleanup claim');return rows[0]||null
  })}catch(error){cleanupClaimFailed=true;throw error}},
  async remove(key){return observedAdminMediaCall('cleanup.remove',async()=>{
    const c=getAdminMediaConfig();const {DeleteObjectCommand}=await import('@aws-sdk/client-s3');await sendAdminMedia(c,new DeleteObjectCommand({Bucket:c.bucket,Key:key}))
  })},
  finish:(row,ok)=>observedAdminMediaCall('cleanup.finish',()=>rpc('finish_admin_media_cleanup_v4',{p_key:row.object_key,p_lease:row.lease_id,p_ok:ok})),
  report:code=>{trackAdminMediaCleanupCode(code);console.warn(code)},
})
export const adminMediaCleanupScheduler=createAdminMediaScheduler({
  tick:async()=>{
    try{getAdminMediaConfig()}catch{countAdminMediaRequest('cleanup.scheduler.config_disabled');return null}
    cleanupClaimFailed=false
    const result=await cleanupRunner.tick()
    return cleanupClaimFailed?null:result
  },
  // Cleanup is independently bounded to 10-minute idle recovery. Claimed work
  // still drains immediately and errors retry at the original five minutes.
  idleMs:5*60*1000,maxIdleMs:10*60*1000,backoffAfter:3,
  diagnostic:event=>countAdminMediaRequest(`cleanup.scheduler.${event}`),
  report:code=>console.warn('ADMIN_MEDIA_CLEANUP_SCHEDULER',code),
})
export function startAdminMediaJobWorker(){adminMediaJobScheduler.start();adminMediaCleanupScheduler.start()}
