// Runtime adapter. Importing does not start the worker. Mount only after
// protected enqueue/status endpoints and readiness are integrated.
import { supabase } from '../config/supabase.js'
import { getAdminMediaConfig, sendAdminMedia } from './adminMediaStorage.service.js'
import { emitAdminIncomeChange } from './adminIncomeEvents.service.js'
import { createAdminMediaJobWorker } from './adminMediaJobWorker.service.js'
import { prepareAdminMediaJobReceipt, cleanupAdminMediaJobReceipt } from './adminMediaJobReceipt.service.js'
async function rpc(name,args={}) {
  const {data,error}=await supabase.rpc(name,args)
  if(error)throw error
  return data
}
export const adminMediaJobWorker=createAdminMediaJobWorker({
  async claim(){const rows=await rpc('claim_admin_media_job_v2');if(!Array.isArray(rows))throw new Error('Invalid claim result');return rows[0]||null},
  prepare:prepareAdminMediaJobReceipt,
  async complete(job,path){
    const result=await rpc('complete_story_payout_media_v2',{p_job_id:job.id,p_lease_id:job.lease_id,p_receipt_path:path})
    // Notify only after confirmed DB commit. Do not expose payout or receipt data.
    if(result?.ok===true&&result.payout_id===job.target_id&&result.paid_at){
      try{emitAdminIncomeChange({source:'story_payout_background'})}catch{}
    }
    return result
  },
  finish:(job,outcome,code)=>rpc('finish_admin_media_job_v1',{p_job_id:job.id,p_lease_id:job.lease_id,p_outcome:outcome,p_error_code:code}),
  cleanup:cleanupAdminMediaJobReceipt,
  report:record=>{if(record.stage!=='claim'||record.code)console.info('ADMIN_MEDIA_JOB',JSON.stringify(record))},
})

// Start from the server's existing listen callback. Existing accepted jobs
// continue to recover even when new submissions are paused at the DB gate.
import { createAdminMediaScheduler } from './adminMediaJobApi.service.js'
export const adminMediaJobScheduler=createAdminMediaScheduler({
  tick:()=>{
    // Do not consume job attempts while credentials or direct upload are disabled.
    try{getAdminMediaConfig()}catch{return false}
    if(String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED||'').toLowerCase()!=='true')return false
    return adminMediaJobWorker.tick()
  },idleMs:60000,
  report:code=>console.warn('ADMIN_MEDIA_SCHEDULER',code),
})
// Cleanup is independent of payout settlement and never blocks the next payout.
import { createAdminMediaCleanup } from './adminMediaCleanup.service.js'
const cleanupRunner=createAdminMediaCleanup({
  async claim(){const rows=await rpc('claim_admin_media_cleanup_v4');if(!Array.isArray(rows))throw new Error('Invalid cleanup claim');return rows[0]||null},
  async remove(key){const c=getAdminMediaConfig();const {DeleteObjectCommand}=await import('@aws-sdk/client-s3');await sendAdminMedia(c,new DeleteObjectCommand({Bucket:c.bucket,Key:key}))},
  finish:(row,ok)=>rpc('finish_admin_media_cleanup_v4',{p_key:row.object_key,p_lease:row.lease_id,p_ok:ok}),
  report:code=>console.warn(code),
})
export const adminMediaCleanupScheduler=createAdminMediaScheduler({
  tick:()=>{try{getAdminMediaConfig()}catch{return false}return cleanupRunner.tick()},
  // Back off only after an empty/failed cleanup tick. Successful claims still
  // drain immediately; payout processing retains its original idle interval.
  idleMs:5*60*1000,
  report:code=>console.warn('ADMIN_MEDIA_CLEANUP_SCHEDULER',code),
})
export function startAdminMediaJobWorker(){adminMediaJobScheduler.start();adminMediaCleanupScheduler.start()}

