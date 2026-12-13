import { isAuthorPrivatePdfKey } from './authorStorePdfProtectionStorageGuard.service.js'

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
const validId = value => typeof value === 'string' && UUID.test(value)

export function assertCleanupJob(job, bucket) {
  if (!validId(job?.product_id) || !validId(job?.asset_id) ||
      !isAuthorPrivatePdfKey(job?.storage_key) || !Number.isSafeInteger(job?.attempt) || job.attempt < 1 ||
      typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket) ||
      job.public_url !== `r2-private://${bucket}/${job.storage_key}`) {
    throw new Error('PDF_CLEANUP_JOB_INVALID')
  }
  return job
}

async function rpc(db, name, args = {}) {
  const { data, error } = await db.rpc(name, args)
  if (error) throw new Error(`PDF_CLEANUP_RPC_FAILED:${name}`)
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.ok !== 'boolean') {
    throw new Error('PDF_CLEANUP_RPC_INVALID')
  }
  return data
}

// Only a verified, reserved cleanup job may use the dedicated R2 adapter.
// Never delete product/order rows; failures retain the reservation for retry.
export async function runExpiredPdfCleanup({ db, bucket, deleteObject, logger = console }) {
  if (!db || typeof deleteObject !== 'function' || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket || '')) {
    throw new Error('PDF_CLEANUP_CONFIGURATION_INVALID')
  }
  const result = await rpc(db, 'claim_daily_pdf_cleanup_v1')
  if (!result.ok || !Array.isArray(result.jobs) || result.jobs.length > 20 ||
      ((result.busy || result.already_ran) && result.jobs.length)) throw new Error('PDF_CLEANUP_CLAIM_INVALID')
  const summary = { claimed: result.jobs.length, completed: 0, failed: 0,
    skipped: result.busy === true || result.already_ran === true }
  const seen = new Set()
  for (const job of result.jobs) {
    let phase = 'validate'
    try {
      assertCleanupJob(job, bucket)
      if (seen.has(job.storage_key)) throw new Error('PDF_CLEANUP_DUPLICATE')
      seen.add(job.storage_key)
      phase = 'verify'
      const verified = await rpc(db, 'verify_claimed_pdf_cleanup_v1', {
        p_product_id: job.product_id, p_asset_id: job.asset_id,
        p_storage_key: job.storage_key, p_attempt: job.attempt, p_public_url: job.public_url,
      })
      if (!verified.ok) throw new Error('PDF_CLEANUP_REFERENCE_CHANGED')
      phase = 'r2_delete'
      await deleteObject(job)
      phase = 'complete'
      const completed = await rpc(db, 'complete_pdf_cleanup_v1', {
        p_product_id: job.product_id, p_attempt: job.attempt,
      })
      if (!completed.ok || !(completed.completed === true || completed.already_completed === true)) {
        throw new Error('PDF_CLEANUP_COMPLETE_FAILED')
      }
      summary.completed += 1
    } catch {
      summary.failed += 1
      // Never log the private key, URL, credentials, or raw provider exception.
      logger.warn('PDF_CLEANUP_JOB_FAILED', { productId: validId(job?.product_id) ? job.product_id : null, phase })
    }
  }
  return summary
}
