import { supabase } from '../config/supabase.js'
import { CHARACTER_MEDIA_POLICIES, MAX_STAGED_CHARACTER_IMAGES, validateCharacterMedia, validateCharacterObjectKey, buildCharacterMediaUrl, characterMediaError } from './authorCharacterMediaPolicy.service.js'
export { CHARACTER_MEDIA_POLICIES, characterMediaPolicy, validateCharacterMedia } from './authorCharacterMediaPolicy.service.js'

// Call at init, after existing authentication/active author resolution. Finalize repeats the cap atomically.
export async function assertCharacterMediaUploadAllowed(authorId, category, mime, bytes) {
  validateCharacterMedia({ category, mime, bytes })
  const { count, error } = await supabase.from('author_character_media').select('url', { count: 'exact', head: true }).eq('author_id', String(authorId)).eq('state', 'staged')
  if (error || count == null) throw characterMediaError('CHARACTER_MEDIA_UNAVAILABLE', 'Character media service is unavailable.', 503)
  if (count >= MAX_STAGED_CHARACTER_IMAGES) throw characterMediaError('CHARACTER_MEDIA_STAGE_FULL', 'Too many unsaved images. Save your character or retry later.', 429)
}

// Call only after a verified, ETag-bound Cloudflare copy; not with client-supplied final URL/key.
export async function registerFinalizedCharacterMedia({ authorId, category, mime, bytes, objectKey, publicUrl }) {
  const policy = validateCharacterMedia({ category, mime, bytes })
  if (!validateCharacterObjectKey(objectKey, authorId, policy.kind) || publicUrl !== buildCharacterMediaUrl(process.env.R2_PUBLIC_URL, objectKey)) throw characterMediaError('CHARACTER_INVALID_MEDIA', 'Invalid verified character media.')
  const { data, error } = await supabase.rpc('author_character_register_media_v2', { p_author_id: String(authorId), p_url: publicUrl, p_object_key: objectKey, p_kind: policy.kind, p_bytes: bytes })
  if (error || data?.ok !== true) {
    const known = { CHARACTER_MEDIA_STAGE_FULL: [429, 'Too many unsaved images. Save your character or retry later.'], CHARACTER_INVALID_MEDIA: [400, 'Invalid character image.'], CHARACTER_AUTHOR_REQUIRED: [403, 'Active author page required.'] }
    const item = known[error?.message]
    if (item) throw characterMediaError(error.message, item[1], item[0])
    // An unknown database/network failure might have committed the row already.
    // The caller must NOT delete this object blindly; reconcile it separately.
    const failure = characterMediaError('CHARACTER_MEDIA_UNAVAILABLE', 'Character image could not be confirmed. Retry later.', 503)
    failure.preserveCharacterObject = true
    throw failure
  }
  return data.url
}
