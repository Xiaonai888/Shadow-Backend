// Shared by the direct upload route and cleanup worker; never use a legacy upload.
export const CHARACTER_MEDIA_POLICIES = Object.freeze({
  author_character_profile: Object.freeze({ scope: 'author', folder: 'author-characters/profile', maxBytes: 200 * 1024, kind: 'profile' }),
  author_character_gallery: Object.freeze({ scope: 'author', folder: 'author-characters/gallery', maxBytes: 500 * 1024, kind: 'gallery' }),
})
export const MAX_STAGED_CHARACTER_IMAGES = 25
export function characterMediaPolicy(category) {
  return Object.hasOwn(CHARACTER_MEDIA_POLICIES, category) ? CHARACTER_MEDIA_POLICIES[category] : null
}
export function characterMediaError(code, message, statusCode = 400) {
  return Object.assign(new Error(message), { code, statusCode })
}
export function validateCharacterMedia({ category, mime, bytes }) {
  const policy = characterMediaPolicy(category)
  if (!policy) throw characterMediaError('CHARACTER_MEDIA_CATEGORY_INVALID', 'Invalid character image category.')
  if (mime !== 'image/webp') throw characterMediaError('CHARACTER_MEDIA_TYPE_INVALID', 'Character images must be compressed to WebP.', 415)
  if (!Number.isSafeInteger(bytes) || bytes < 16 || bytes > policy.maxBytes) throw characterMediaError('CHARACTER_MEDIA_SIZE_INVALID', 'Character image exceeds its size limit.', 413)
  return policy
}
export function validateCharacterObjectKey(key, authorId, kind) {
  const owner = String(authorId ?? '')
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(owner) || !['profile', 'gallery'].includes(kind) || typeof key !== 'string') return false
  const prefix = `author-characters/${kind}/${owner}/`
  return key.startsWith(prefix) && /^\d{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i.test(key.slice(prefix.length))
}
export function buildCharacterMediaUrl(publicBase, key) {
  const base = new URL(String(publicBase || '').replace(/\/+$/, '') + '/')
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw characterMediaError('CHARACTER_MEDIA_CONFIG_INVALID', 'Invalid Cloudflare media configuration.', 503)
  if (!/^[a-zA-Z0-9/_-]+\.webp$/.test(key)) throw characterMediaError('CHARACTER_MEDIA_KEY_INVALID', 'Invalid character image key.')
  return new URL(key, base).href
}
