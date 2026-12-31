// Durable job orchestration; no timer, network, payout or environment side effects on import.
// One job at a time per process. DB leases fence concurrent instances.
import { observeWorkerRuntime as observe } from './workerRuntimeObservations.service.js'
const measure = signal => { observe('admin_media_jobs', signal) }
const definitiveCodes = new Set([
  'ADMIN_MEDIA_TRANSFER_MISMATCH','ADMIN_MEDIA_RECEIPT_CONFLICT',
  'ADMIN_MEDIA_PAYOUT_NOT_FOUND','ADMIN_MEDIA_JOB_NOT_FOUND',
  'INVALID_PRIVATE_RECEIPT_PATH','INVALID_PAYOUT_CONFIRMATION_INPUT',
  'PAYOUT_NOT_FOUND','PAYOUT_NOT_ELIGIBLE','PAYOUT_MONTH_NOT_COMPLETED',
  'PAYOUT_EARNINGS_BALANCE_MISMATCH','PAYOUT_ALREADY_PAID_DIFFERENT_CONFIRMATION',
  'PAYOUT_STATE_CHANGED','RECORDED_TRANSFER_MISMATCH',
])
export function classifyAdminMediaJobError(error) {
  const code = String(error?.code || '')
  const message = String(error?.message || '')
  if (code === 'ADMIN_MEDIA_STALE_LEASE' || message === 'ADMIN_MEDIA_STALE_LEASE') return {outcome:'stale',code:'STALE_LEASE'}
  if (definitiveCodes.has(code) || definitiveCodes.has(message)) return {outcome:'failed',code:definitiveCodes.has(code)?code:message}
  const status = Number(error?.statusCode || error?.$metadata?.httpStatusCode || 0)
  if ([400,403,404,409,413,415,422].includes(status)) return {outcome:'failed',code:'RECEIPT_OR_PERMISSION_REVIEW'}
  // The settlement RPC commits the job and payment together. A lost response
  // can safely be reconciled by the fenced finish/claim operations.
  return {outcome:'retry',code:'TRANSIENT_OR_UNCERTAIN'}
}
export function createAdminMediaJobWorker({claim,prepare,complete,finish,cleanup,report=()=>{}}) {
  if (![claim,prepare,complete,finish,cleanup,report].every(f=>typeof f==='function')) throw new TypeError('Invalid Admin Media Worker dependencies')
  let busy=false
  function emit(stage,elapsed,code) {try{report({stage,elapsed_ms:Math.max(0,Math.round(elapsed)),...(code?{code}:{})})}catch{}}
  async function timed(stage,fn) {const start=performance.now();try{return await fn()}finally{emit(stage,performance.now()-start)}}
  return Object.freeze({get busy(){return busy},async tick(){
    measure('tick')
    if(busy){measure('busy');return false}
    busy=true
    try{
      measure('claim_attempt')
      const job=await timed('claim',claim)
      if(!job){measure('claim_empty');return false}
      measure('claim_job')
      let path
      try{
        path=await timed('verify_promote',()=>prepare(job))
        const result=await timed('settle_atomic',()=>complete(job,path))
        if(result?.ok!==true||result.payout_id!==job.target_id||!result.paid_at) throw Object.assign(new Error('Settlement response uncertain'),{code:'ADMIN_MEDIA_UNCERTAIN'})
        measure('settled')
      }catch(error){
        measure('job_error')
        const {outcome,code}=classifyAdminMediaJobError(error)
        emit('job_error',0,code)
        if(outcome!=='stale'){
          try{await timed('finish_failure',()=>finish(job,outcome,code))}catch{emit('finish_error',0,'FINISH_UNCERTAIN')}
        }
        // Do not delete any receipt after an uncertain or failed commit.
        return true
      }
      try{await timed('cleanup',()=>cleanup(job))}catch{measure('cleanup_error');emit('cleanup_error',0,'TEMP_CLEANUP_FAILED')}
      return true
    }catch{measure('claim_error');emit('claim_error',0,'CLAIM_FAILED');return false}finally{busy=false}
  }})
}
