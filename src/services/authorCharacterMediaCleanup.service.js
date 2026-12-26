import { supabase } from '../config/supabase.js'
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { privateCharacterMediaEnabled, deletePrivateCharacterObject } from './authorCharacterPrivateMedia.service.js'
import { cleanupRetiredCharacterRow } from './authorCharacterMediaCleanupPolicy.service.js'
let running = false
let timer = null
let client = null
async function deleteLegacyCharacterObject(key) {
  const bucket = String(process.env.R2_BUCKET_NAME || '').trim()
  const account = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  if (!bucket || bucket === process.env.CHARACTER_MEDIA_R2_BUCKET_NAME || bucket === process.env.CHARACTER_SEO_R2_BUCKET_NAME || !account || !accessKeyId || !secretAccessKey) throw new Error('Cloudflare R2 configuration missing')
  client ||= new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey}})
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}), { abortSignal: AbortSignal.timeout(15000) })
}
export async function cleanupAuthorCharacterMedia() {
  // Do not claim or retire media while private storage is not configured.
  if (running || !privateCharacterMediaEnabled()) return { skipped:true }
  const privateBucket = String(process.env.CHARACTER_MEDIA_R2_BUCKET_NAME || '').trim()
  if (!privateBucket || privateBucket === String(process.env.R2_BUCKET_NAME || '').trim() || privateBucket === String(process.env.CHARACTER_SEO_R2_BUCKET_NAME || '').trim() || !process.env.R2_ACCOUNT_ID || !process.env.CHARACTER_MEDIA_R2_ACCESS_KEY_ID || !process.env.CHARACTER_MEDIA_R2_SECRET_ACCESS_KEY) throw new Error('CHARACTER_PRIVATE_BUCKET_REQUIRED')
  running = true
 let deleted = 0, failed = 0
let expiredCharacters = 0, retiredImages = 0

try {
  const expiry = await supabase.rpc(
    'author_character_trash_expire_v1',
    { p_limit: 20 }
  )

  if (expiry.error || expiry.data?.ok !== true) {
    console.error('[character-trash-expiry]', {
      stage: 'EXPIRE_TRASH',
      code: expiry.error?.code || 'INVALID_RESPONSE'
    })

    throw new Error('CHARACTER_TRASH_EXPIRY_FAILED')
  }

  expiredCharacters = Number(expiry.data.expired_characters || 0)
  retiredImages = Number(expiry.data.retired_images || 0)

  const { data, error } = await supabase.rpc('author_character_claim_cleanup_v1',{p_limit:20})
    if (error) throw error
    for (const row of data || []) {
      try {
        await cleanupRetiredCharacterRow(row, {
          legacyBase: process.env.R2_PUBLIC_URL || '',
          deletePrivate: deletePrivateCharacterObject,
          deleteLegacy: deleteLegacyCharacterObject,
          finish: async claimed => {
            const result = await supabase.rpc('author_character_finish_cleanup_v1', {p_url:claimed.url,p_object_key:claimed.object_key,p_lease:claimed.lease})
            if (result.error) throw result.error
            return result.data
          },
        })
        deleted++
      } catch (error) { failed++; console.error('[character-media-cleanup]',error.code||error.name||'ERROR') }
    }
    return {
  deleted,
  failed,
  expiredCharacters,
  retiredImages
}
  } finally { running = false }
}
export function startAuthorCharacterMediaCleanup() {
  if (timer || !privateCharacterMediaEnabled() || process.env.AUTHOR_CHARACTER_MEDIA_CLEANUP_ENABLED !== 'true') return false
  const tick = () => cleanupAuthorCharacterMedia().catch(error=>console.error('[character-media-cleanup]',error.code||error.name||'ERROR'))
  timer = setInterval(tick,15*60*1000)
  timer.unref?.()
  void tick()
  return true
}
export function stopAuthorCharacterMediaCleanup() { if (timer) clearInterval(timer); timer=null }
