import { supabase } from '../config/supabase.js'
import { assertCharacterMediaInput, validCharacterObjectKey, CHARACTER_STAGED_LIMIT, buildCharacterMediaUrl } from './authorCharacterMediaPolicy.service.js'
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })
export async function assertCharacterStagingAvailable(authorId) {
  const { count, error } = await supabase.from('author_character_media').select('url', { count:'exact',head:true }).eq('author_id',String(authorId)).eq('state','staged')
  if (error) throw fail(503,'CHARACTER_MEDIA_UNAVAILABLE','Character media is temporarily unavailable.')
  if (count >= CHARACTER_STAGED_LIMIT) throw fail(429,'CHARACTER_STAGED_LIMIT','Too many unsaved images. Save your character or retry after cleanup.')
}
// Call only from media-direct finalize, after verified R2 copy. Never accept these values from a client body.
export async function finalizeCharacterMedia({ authorId, category, mime, bytes, objectKey, url }) {
  const kind = assertCharacterMediaInput(category,mime,bytes)
  const base = String(process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, '')
  let expectedUrl
  try { expectedUrl = buildCharacterMediaUrl(base, objectKey) } catch { throw fail(503,'CHARACTER_MEDIA_UNAVAILABLE','Invalid Cloudflare public URL configuration.') }
  if (!kind || !validCharacterObjectKey(objectKey,authorId,kind) || url !== expectedUrl) throw fail(400,'CHARACTER_INVALID_MEDIA','Invalid character image destination.')
  const {data,error} = await supabase.rpc('author_character_register_media_v2',{p_author_id:String(authorId),p_url:url,p_object_key:objectKey,p_kind:kind,p_bytes:bytes})
  if (!error && data?.ok === true && data.url === url) return
  if (error?.message === 'CHARACTER_MEDIA_STAGE_FULL') throw fail(429,'CHARACTER_STAGED_LIMIT','Too many unsaved character images.')
  if (error?.message === 'CHARACTER_AUTHOR_REQUIRED') throw fail(403,'CHARACTER_AUTHOR_REQUIRED','An active author page is required.')
  if (error?.message === 'CHARACTER_INVALID_MEDIA') throw fail(400,'CHARACTER_INVALID_MEDIA','Invalid character image.')
  // A transport failure may occur after the database committed. Reconcile before allowing object rollback.
  const check = await supabase.from('author_character_media').select('object_key,author_id,kind,bytes,state').eq('url',url).maybeSingle()
  if (!check.error && check.data?.object_key===objectKey && check.data.author_id===String(authorId) && check.data.kind===kind && check.data.bytes===bytes && check.data.state!=='retired') return
  const err = fail(503,'CHARACTER_MEDIA_UNAVAILABLE','Could not register the image. Please retry.')
  if (check.error || check.data) err.preserveCharacterMedia = true
  throw err
}
