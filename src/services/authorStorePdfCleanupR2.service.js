import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { assertCleanupJob } from './authorStorePdfCleanupWorker.service.js'

// Deliberately separate from ordinary deletePrivatePdfFromR2, which refuses
// all referenced keys. This adapter is used only by the verified cleanup worker.
export function createPdfCleanupStorage(env = process.env) {
  const account = String(env.R2_ACCOUNT_ID || '').trim()
  const bucket = String(env.R2_PRIVATE_BUCKET_NAME || '').trim()
  const publicBucket = String(env.R2_BUCKET_NAME || '').trim()
  const accessKeyId = String(env.R2_PRIVATE_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim()
  if (!/^[a-z0-9-]+$/i.test(account) || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(bucket) ||
      !publicBucket || bucket === publicBucket || !accessKeyId || !secretAccessKey) {
    throw new Error('PDF_CLEANUP_PRIVATE_BUCKET_NOT_CONFIGURED')
  }
  const client = new S3Client({ region: 'auto', endpoint: `https://${account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey }, maxAttempts: 2 })
  return {
    bucket,
    async deleteObject(job) {
      assertCleanupJob(job, bucket)
      // R2 DeleteObject is idempotent for an absent object. Retry is safe if
      // deletion succeeded previously but the completion RPC did not.
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: job.storage_key }), {
        abortSignal: AbortSignal.timeout(30000),
      })
    },
    close() { client.destroy() },
  }
}
