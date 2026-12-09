// Mount only behind requireAdmin and requireStoryPayoutPageV2.
import { supabase } from '../config/supabase.js'
import { getAdminMediaConfig } from '../services/adminMediaStorage.service.js'
import { verifyPayoutReceiptUploadForJob } from '../services/adminStoryPayoutReceiptDirect.service.js'
import { adminMediaJobScheduler } from '../services/adminMediaJobRuntime.service.js'
import { payoutJobId,checkedPayoutJob,checkedQueuePage,buildEnqueueArgs } from '../services/adminMediaJobApi.service.js'
const fail=(statusCode,code)=>Object.assign(new Error(code),{statusCode,code})
async function rpc(name,args){const {data,error}=await supabase.rpc(name,args);if(error)throw error;return data}
function context(req,res){
  res.set('Cache-Control','private, no-store')
  const adminId=String(req.storyPayoutPageAccess?.owner||'')
  if(String(req.admin?.role||'').toLowerCase()!=='owner'||!adminId||adminId!==String(req.admin?.admin_id||''))throw fail(403,'ADMIN_MEDIA_OWNER_REQUIRED')
  return {id:payoutJobId(req.params.id),adminId}
}
function runtimeReady(){try{getAdminMediaConfig();return adminMediaJobScheduler.started&&String(process.env.MEDIA_DIRECT_UPLOAD_ENABLED||'').toLowerCase()==='true'}catch{return false}}
function respondError(res,error){
  const known=String(error?.code||'')
  const db=String(error?.message||'')
  const paused=db==='ADMIN_MEDIA_BACKGROUND_PAUSED'||known==='ADMIN_MEDIA_BACKGROUND_PAUSED'
  const conflict=['ADMIN_MEDIA_TRANSFER_MISMATCH','ADMIN_MEDIA_PAYOUT_NOT_READY','ADMIN_MEDIA_JOB_CONFLICT','ADMIN_MEDIA_EXISTING_RECEIPT_REVIEW','ADMIN_MEDIA_NEW_RECEIPT_REQUIRED'].includes(db)
  const status=paused?503:conflict?409:[400,403,404,409,415,503].includes(error?.statusCode)?error.statusCode:503
  const code=paused?'ADMIN_MEDIA_BACKGROUND_PAUSED':conflict?db:/^ADMIN_MEDIA_[A-Z0-9_]{1,64}$/.test(known)?known:'ADMIN_MEDIA_REQUEST_UNCERTAIN'
  if(status>=500)console.warn('ADMIN_MEDIA_API',code)
  return res.status(status).json({ok:false,code,message:'Unable to complete receipt request. Check payout status; do not transfer money again.'})
}
// Called by the existing queue controller once per page, never per payout.
// On DB failure throw rather than hiding existing jobs and allowing a second workflow.
export async function getAdminPayoutBackgroundPage(ids){
  const result=checkedQueuePage(await rpc('get_story_payout_media_queue_v3',{p_target_ids:ids}),ids)
  return {backgroundReady:result.enabled&&runtimeReady(),jobs:result.jobs}
}
export async function enqueueAdminPayoutBackground(req,res){
  try{
    const {id,adminId}=context(req,res)
    if(!req.is('application/json'))throw fail(415,'ADMIN_MEDIA_JSON_REQUIRED')
    if(!runtimeReady())throw fail(503,'ADMIN_MEDIA_BACKGROUND_PAUSED')
    const args=buildEnqueueArgs({id,adminId,body:req.body,verifyUpload:verifyPayoutReceiptUploadForJob})
    const retryId=req.body?.retry_id==null?null:payoutJobId(req.body.retry_id)
    const job=checkedPayoutJob(await rpc('enqueue_story_payout_media_v4',{...args,p_retry_id:retryId}),id)
    // Wake only after durable acceptance; database leases handle multi-instance concurrency.
    if(job.status==='queued'||job.status==='processing')adminMediaJobScheduler.wake()
    return res.status(job.status==='queued'||job.status==='processing'?202:200).json({ok:true,job})
  }catch(error){return respondError(res,error)}
}
export async function getAdminPayoutBackgroundStatus(req,res){
  try{const {id}=context(req,res);const job=await rpc('get_admin_media_job_status_v1',{p_target_id:id});return res.json({ok:true,job:job==null?null:checkedPayoutJob(job,id)})}
  catch(error){return respondError(res,error)}
}
// Existing synchronous receipt endpoints must not compete with a durable job.
// This is a UX/concurrency guard, not the financial atomicity boundary: the
// existing settlement RPC and the fenced worker RPC remain authoritative.
export async function rejectPayoutWithBackgroundJob(req,res,next){
  try{
    const {id}=context(req,res),job=await rpc('get_admin_media_job_status_v1',{p_target_id:id})
    if(job!=null){
      const checked=checkedPayoutJob(job,id)
      // Only receipt/init may issue a fresh signed upload for an explicitly failed job.
      // Finalize/confirm remain blocked; SQL v4 is the retry authority.
      if(checked.status==='failed'&&req.route?.path==='/payouts/:id/receipt/init'&&req.body?.retry_failed===true){
        const page=await getAdminPayoutBackgroundPage([id])
        if(page.backgroundReady&&page.jobs.get(id)?.status==='failed')return next()
      }
      return res.status(409).json({ok:false,code:'ADMIN_MEDIA_JOB_EXISTS',message:'A background job already exists. Check its status; do not transfer money again.'})}
    return next()
  }catch(error){return respondError(res,error)}
}
