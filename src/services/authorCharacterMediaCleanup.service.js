import { supabase } from '../config/supabase.js'
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { validCharacterObjectKey } from './authorCharacterMediaPolicy.service.js'
let running = false
let timer = null
let client = null
async function deleteCharacterObject(key) {
  const bucket = String(process.env.R2_BUCKET_NAME || '').trim()
  const account = String(process.env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  if (!bucket || !account || !accessKeyId || !secretAccessKey) throw new Error('Cloudflare R2 configuration missing')
  client ||= new S3Client({region:'auto',endpoint:`https://${account}.r2.cloudflarestorage.com`,credentials:{accessKeyId,secretAccessKey}})
  await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}))
}
export async function cleanupAuthorCharacterMedia() {
  if (running) return { skipped:true }
  running = true
  let deleted = 0, failed = 0
  try {
    const { data, error } = await supabase.rpc('author_character_retire_media_v1',{p_limit:50})
    if (error) throw error
    for (const row of data || []) {
      try {
        if (!validCharacterObjectKey(row.object_key,row.author_id,row.kind)) throw new Error('Unsafe object key')
        await deleteCharacterObject(row.object_key)
        const result = await supabase.from('author_character_media').delete().eq('url',row.url).eq('object_key',row.object_key).eq('state','retired')
        if (result.error) throw result.error
        deleted++
      } catch (error) { failed++; console.error('[character-media-cleanup]',error.code||error.name||'ERROR') }
    }
    return { deleted,failed }
  } finally { running = false }
}
export function startAuthorCharacterMediaCleanup() {
  if (timer || process.env.AUTHOR_CHARACTER_MEDIA_CLEANUP_ENABLED !== 'true') return false
  const tick = () => cleanupAuthorCharacterMedia().catch(error=>console.error('[character-media-cleanup]',error.code||error.name||'ERROR'))
  timer = setInterval(tick,15*60*1000)
  timer.unref?.()
  void tick()
  return true
}
export function stopAuthorCharacterMediaCleanup() { if (timer) clearInterval(timer); timer=null }
