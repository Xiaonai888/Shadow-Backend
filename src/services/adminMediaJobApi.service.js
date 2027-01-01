// Pure API contract and bounded, single-flight worker scheduling.
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const ADMIN=/^[a-zA-Z0-9_-]{4,128}$/
const STATES=new Set(['queued','processing','done','failed','paid'])
const fail=(statusCode,code)=>Object.assign(new Error(code),{statusCode,code})
export function payoutJobId(value){
  const id=typeof value==='string'?value.toLowerCase():''
  if(!UUID.test(id))throw fail(400,'ADMIN_MEDIA_INVALID_PAYOUT')
  return id
}
export function checkedPayoutJob(job,id){
  if(!job||job.payout_id!==id||!STATES.has(job.status)||
      (job.status!=='paid'&&!UUID.test(job.job_id||'')))throw fail(503,'ADMIN_MEDIA_JOB_UNCERTAIN')
  return {job_id:job.job_id||null,payout_id:id,status:job.status,
    lease_expired:job.lease_expired===true,error_code:typeof job.error_code==='string'&&/^[A-Z0-9_]{1,80}$/.test(job.error_code)?job.error_code:null}
}
export function buildEnqueueArgs({id,adminId,body,verifyUpload}){
  const payoutId=payoutJobId(id)
  if(!ADMIN.test(adminId||''))throw fail(403,'ADMIN_MEDIA_OWNER_REQUIRED')
  if(!body||body.transfer_confirmed!==true||typeof body.transfer_reference!=='string'||
    (body.admin_note!==undefined&&typeof body.admin_note!=='string'))throw fail(400,'ADMIN_MEDIA_INVALID_REQUEST')
  const ref=body.transfer_reference.trim(), note=(body.admin_note||'').trim()
  if(ref.length<4||ref.length>120||note.length>500)throw fail(400,'ADMIN_MEDIA_INVALID_REQUEST')
  const token=body.upload_token
  if(token!=null&&(typeof token!=='string'||!token||token.length>4096))throw fail(400,'ADMIN_MEDIA_INVALID_UPLOAD')
  // A path from the browser is never used. The existing signed upload verifier
  // provides only authenticated claims; SQL decides whether an old path exists.
  const claim=token==null?null:verifyUpload({adminId,payoutId,uploadToken:token})
  return {p_payout_id:payoutId,p_admin_id:adminId,p_reference:ref,p_note:note,
    p_temp_key:claim?.key??null,p_mime:claim?.mime??null,p_size:claim?.size??null}
}
export function checkedQueuePage(result,ids){
  if(!result||typeof result.background_enabled!=='boolean'||!Array.isArray(result.jobs))throw fail(503,'ADMIN_MEDIA_QUEUE_UNAVAILABLE')
  const allowed=new Set(ids), jobs=new Map()
  for(const job of result.jobs){
    if(!allowed.has(job?.payout_id)||jobs.has(job.payout_id))throw fail(503,'ADMIN_MEDIA_QUEUE_UNAVAILABLE')
    jobs.set(job.payout_id,checkedPayoutJob(job,job.payout_id))
  }
  return {enabled:result.background_enabled,jobs}
}
// Opt-in bounded idle backoff. DEFAULT remains the legacy fixed cadence.
// A successful claim drains immediately, wake runs immediately, and failures
// retain the original retry interval. Multi-instance lease recovery still polls.
// A tick returning null/undefined is skipped/unavailable, NOT a confirmed empty claim.
export function createAdminMediaScheduler({
  tick,idleMs=30000,maxIdleMs=idleMs,backoffAfter=3,
  schedule=setTimeout,cancel=clearTimeout,report=()=>{},diagnostic=()=>{},
}){
  if(typeof tick!=='function'||!Number.isFinite(idleMs)||idleMs<1000||
    !Number.isFinite(maxIdleMs)||maxIdleMs<idleMs||maxIdleMs>60*60*1000||
    !Number.isSafeInteger(backoffAfter)||backoffAfter<2||
    typeof schedule!=='function'||typeof cancel!=='function')throw new TypeError('Invalid worker scheduler')
  let started=false,running=false,pending=false,timer=null,consecutiveEmpty=0
  const observe=event=>{try{diagnostic(event)}catch{}}
  function arm(delay){if(!started)return;if(timer!==null)cancel(timer);timer=schedule(run,delay);timer?.unref?.()}
  async function run(){
    timer=null;if(!started||running)return
    running=true;pending=false;let worked=false,skipped=false,failed=false
    observe('tick')
    try{
      const outcome=await tick()
      worked=outcome===true
      skipped=outcome!==true&&outcome!==false
      if(worked||skipped)consecutiveEmpty=0
      else consecutiveEmpty=Math.min(Number.MAX_SAFE_INTEGER,consecutiveEmpty+1)
      observe(worked?'worked':'idle')
    }catch{failed=true;consecutiveEmpty=0;observe('error');try{report('ADMIN_MEDIA_TICK_FAILED')}catch{}}
    finally{
      running=false
      if(started){
        const backoff=!worked&&!pending&&!failed&&!skipped&&
          maxIdleMs>idleMs&&consecutiveEmpty>=backoffAfter
        if(backoff)observe('backoff')
        arm(worked||pending?0:backoff?maxIdleMs:idleMs)
      }
    }
  }
  return Object.freeze({get started(){return started},
    start(){if(started)return;started=true;consecutiveEmpty=0;observe('start');arm(0)},
    wake(){if(!started)return;consecutiveEmpty=0;observe('wake');if(running)pending=true;else arm(0)},
    stop(){if(started)observe('stop');started=false;pending=false;consecutiveEmpty=0;if(timer!==null)cancel(timer);timer=null},
  })
}
