import { supabase } from '../config/supabase.js'
import { assertCharacterMediaInput, validCharacterObjectKey, CHARACTER_STAGED_LIMIT } from './authorCharacterMediaPolicy.service.js'
import { objectRef } from '../../cloudflare/character-media/policy.mjs'

const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code })

export async function assertCharacterStagingAvailable(authorId) {
  const { count, error } = await supabase.from('author_character_media').select('url', { count:'exact',head:true }).eq('author_id',String(authorId)).eq('state','staged')
  if (error) throw fail(503,'CHARACTER_MEDIA_STAGING_CHECK_FAILED','Character media is temporarily unavailable.')
  if (count >= CHARACTER_STAGED_LIMIT) throw fail(429,'CHARACTER_STAGED_LIMIT','Too many unsaved images. Save your character or retry after cleanup.')
}

// Shared finalize calls this after a verified copy into the PRIVATE character bucket.
// Stable references, not signed read URLs, are stored in the database.
export async function finalizeCharacterMedia({ authorId, category, mime, bytes, objectKey, url }) {
  const kind = assertCharacterMediaInput(category, mime, bytes)
  if (!kind || !validCharacterObjectKey(objectKey, authorId, kind) || url !== objectRef(objectKey)) {
    throw fail(400,'CHARACTER_INVALID_MEDIA','Invalid character image destination.')
  }
  let response
  try {
    response = await supabase.rpc('author_character_register_media_v2', {
      p_author_id: String(authorId), p_url: url, p_object_key: objectKey, p_kind: kind, p_bytes: bytes,
    })
  } catch (error) { response = { error } }
  if (!response.error && response.data?.ok === true && response.data.url === url) return

  // Reconcile an ambiguous RPC response before allowing rollback of the R2 object.
  let check
  try {
    check = await supabase.from('author_character_media').select('url,object_key,author_id,kind,bytes,state').eq('object_key',objectKey).maybeSingle()
  } catch (error) { check = { error } }
  const row = check.data
  if (!check.error && row?.url === url && row.object_key === objectKey && String(row.author_id) === String(authorId) && row.kind === kind && row.bytes === bytes && ['staged','attached'].includes(row.state)) return

  const known = response.error?.message
  const errors = {
    CHARACTER_MEDIA_STAGE_FULL: [429,'CHARACTER_STAGED_LIMIT','Too many unsaved character images.'],
    CHARACTER_AUTHOR_REQUIRED: [403,'CHARACTER_AUTHOR_REQUIRED','An active author page is required.'],
    CHARACTER_INVALID_MEDIA: [400,'CHARACTER_INVALID_MEDIA','Invalid character image.'],
  }
  const definite = Object.hasOwn(errors, known)
  const err = definite ? fail(...errors[known]) : fail(503,'CHARACTER_MEDIA_REGISTER_FAILED','Could not register the image. Please retry.')
  // Only a definite rejection with a confirmed absent row permits deletion.
  err.preserveCharacterMedia = Boolean(check.error || row || !definite)
  throw err
}
