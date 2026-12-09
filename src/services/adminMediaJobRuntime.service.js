// Runtime adapter. Importing does not start the worker. Mount only after
// protected enqueue/status endpoints and readiness are integrated.
import { supabase } from '../config/supabase.js'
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
  complete:(job,path)=>rpc('complete_story_payout_media_v2',{p_job_id:job.id,p_lease_id:job.lease_id,p_receipt_path:path}),
  finish:(job,outcome,code)=>rpc('finish_admin_media_job_v1',{p_job_id:job.id,p_lease_id:job.lease_id,p_outcome:outcome,p_error_code:code}),
  cleanup:cleanupAdminMediaJobReceipt,
  report:record=>{if(record.stage!=='claim'||record.code)console.info('ADMIN_MEDIA_JOB',JSON.stringify(record))},
})

// Start from the server's existing listen callback. Existing accepted jobs
// continue to recover even when new submissions are paused at the DB gate.
import { createAdminMediaScheduler } from './adminMediaJobApi.service.js'
export const adminMediaJobScheduler=createAdminMediaScheduler({
  tick:()=>adminMediaJobWorker.tick(),idleMs:30000,
  report:code=>console.warn('ADMIN_MEDIA_SCHEDULER',code),
})
export function startAdminMediaJobWorker(){adminMediaJobScheduler.start()}
