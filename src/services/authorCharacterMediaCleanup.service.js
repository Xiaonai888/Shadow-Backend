import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { supabase } from '../config/supabase.js'
import { validateCharacterObjectKey } from './authorCharacterMediaPolicy.service.js'

let client, timer, running = false
function getStorage() {
  const account = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  const bucket = String(process.env.R2_BUCKET_NAME || '').trim()
  if (!account || !accessKeyId || !secretAccessKey || !bucket) throw new Error('Character cleanup requires R2 configuration.')
  client ||= new S3Client({ region: 'auto', endpoint: `https://${account}.r2.cloudflarestorage.com`, credentials: { accessKeyId, secretAccessKey } })
  return { client, bucket }
}

// Each run is bounded. SQL makes objects permanently retired before issuing deletion.
// A failed deletion leaves the row for a later retry; attached media are never selected.
export async function runAuthorCharacterMediaCleanup() {
  if (running) return { skipped: true }
  running = true
  try {
    const storage = getStorage()
    const { data, error } = await supabase.rpc('author_character_claim_cleanup_v1', { p_limit: 50 })
    if (error || !Array.isArray(data)) throw new Error('Could not claim character cleanup work.')
    let deleted = 0, failed = 0
    for (const item of data) {
      try {
        if (!item.url || !item.lease || !validateCharacterObjectKey(item.object_key, item.author_id, item.kind)) throw new Error('Unsafe character media key.')
        await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: item.object_key }), { abortSignal: AbortSignal.timeout(15000) })
        const result = await supabase.rpc('author_character_finish_cleanup_v1', { p_url: item.url, p_object_key: item.object_key, p_lease: item.lease })
        if (result.error || result.data !== true) throw new Error('Could not acknowledge cleanup.')
        deleted++
      } catch { failed++ }
    }
    return { claimed: data.length, deleted, failed }
  } finally { running = false }
}
export function startAuthorCharacterMediaCleanup() {
  if (timer || process.env.AUTHOR_CHARACTER_MEDIA_CLEANUP_ENABLED !== 'true') return false
  const tick = () => void runAuthorCharacterMediaCleanup().then(result => {
    if (result.failed) console.warn('[author-character-media-cleanup] retry pending:', result.failed)
  }).catch(() => console.error('[author-character-media-cleanup] run failed'))
  timer = setInterval(tick, 15 * 60 * 1000)
  timer.unref?.()
  tick()
  return true
}
export function stopAuthorCharacterMediaCleanup() {
  if (timer) clearInterval(timer)
  timer = undefined
}
