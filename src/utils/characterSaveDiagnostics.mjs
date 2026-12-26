// Diagnostic metadata only: never persist messages, URLs, tokens, names, or file contents.
const stages = new Set([
  'QUEUE_START','QUEUE_CLAIM','QUEUE_CHECKPOINT','QUEUE_COMPLETE','QUEUE_RETRY','LOCAL_DRAFTS',
  'PREPARE_IMAGE','UPLOAD_INIT','VALIDATE_URL','UPLOAD_PUT','UPLOAD_FINALIZE','VERIFY_RESULT',
  'SAVE_CHARACTER','VALIDATE_DRAFT','SESSION_CHECK',
])
const backendStages = new Set([
  'INIT_AUTHOR','INIT_SIGN','FINALIZE_STORAGE','FINALIZE_VERIFY','FINALIZE_AUTHOR',
  'FINALIZE_COPY','FINALIZE_SIGN_READ','FINALIZE_DATABASE',
])
const safeStage = value => stages.has(value) ? value : 'QUEUE_CHECKPOINT'
const safePhoto = value => /^(CHARACTER|PROFILE|GALLERY_[1-4])$/.test(String(value || '')) ? value : 'CHARACTER'
const safeCode = value => typeof value === 'string' && /^(?:(?:CHARACTER|DIRECT_UPLOAD|R2|PROFILE_RELATIONSHIP|WEB_UPLOAD|LOGIN|AUTH|MEDIA)_)[A-Z0-9_]{1,60}$/.test(value) ? value : ''
const safeStatus = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : 0
const safeNumber = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const date = value => Number.isFinite(value) && value > 0 && value <= 8640000000000000 ? new Date(value).toISOString() : 'NONE'
export function characterSaveFailure(error, stage, photo = 'CHARACTER', now = Date.now()) {
  const errorName = error?.name
  const fallback = errorName === 'AbortError' ? 'CANCELED'
    : errorName === 'TypeError' ? 'TYPE_ERROR'
    : ['QuotaExceededError','InvalidStateError','TransactionInactiveError','UnknownError','DataCloneError','ConstraintError','SecurityError','AbortError'].includes(errorName)
      ? 'LOCAL_STORAGE_ERROR' : 'UNCLASSIFIED_ERROR'
  return {
    stage: safeStage(stage),
    photo: safePhoto(photo),
    backendStage: backendStages.has(error?.stage) ? error.stage : '',
    code: safeCode(error?.code) || fallback,
    status: safeStatus(Number(error?.status || error?.statusCode || 0)),
    at: safeNumber(now),
  }
}
const fallbackCodes = new Set(['CANCELED','TYPE_ERROR','LOCAL_STORAGE_ERROR','UNCLASSIFIED_ERROR'])
function failureLines(f, prefix) {
  if (!f) return [prefix + ': NONE']
  return [
    prefix + ' stage: ' + safeStage(f.stage),
    prefix + ' image: ' + safePhoto(f.photo),
    prefix + ' backend stage: ' + (backendStages.has(f.backendStage) ? f.backendStage : 'NONE'),
    prefix + ' code: ' + (safeCode(f.code) || (fallbackCodes.has(f.code) ? f.code : 'UNCLASSIFIED_ERROR')),
    prefix + ' HTTP: ' + (safeStatus(f.status) || 'NONE'),
    prefix + ' time: ' + date(f.at),
  ]
}
export function characterQueueReport(job, runtime = {}, now = Date.now()) {
  const status = ['queued','saving','failed'].includes(job?.status) ? job.status : 'unknown'
  const leaseUntil = safeNumber(job?.leaseUntil)
  const retryAt = safeNumber(job?.retryAt)
  const state = status === 'failed' ? 'FAILED'
    : runtime.online === false ? 'DEVICE_OFFLINE'
    : runtime.fault ? 'QUEUE_ERROR'
    : runtime.activeJob ? 'PROCESSING'
    : leaseUntil > now ? 'LEASE_WAIT'
    : !runtime.started ? 'QUEUE_NOT_RUNNING'
    : retryAt > now ? 'RETRY_BACKOFF' : 'WAITING_FOR_QUEUE'
  const images = Array.isArray(job?.images) ? job.images.slice(0,5) : []
  return [
    'SHADOW Character Save Report v1',
    'Report time: ' + date(now),
    'Local draft: SAVED',
    'Status: ' + status.toUpperCase(),
    'Queue: ' + state,
    'Device online: ' + (runtime.online === false ? 'NO' : 'YES (browser signal)'),
    'Attempts: ' + safeNumber(job?.attempts),
    'Next retry: ' + date(retryAt),
    'Lease expiry: ' + date(leaseUntil),
    'Images ready: ' + images.filter(i => i?.uploadedRef || (!i?.file && i?.url)).length + '/' + images.length,
    'Save intent recorded: ' + (job?.saveAttempted ? 'YES' : 'NO'),
    'Last observed stage: ' + (runtime.stage ? safeStage(runtime.stage) : 'NONE'),
    'Last observed image: ' + (runtime.stage ? safePhoto(runtime.photo) : 'NONE'),
    ...failureLines(job?.lastFailure, 'Last failure'),
    ...failureLines(runtime.fault, 'Queue fault'),
  ].join('\n')
}
