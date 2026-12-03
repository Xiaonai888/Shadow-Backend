export const CHARACTER_MEDIA_POLICIES = Object.freeze({
  author_character_profile: Object.freeze({ scope: 'author', folder: 'author-characters/profile', maxBytes: 200 * 1024, characterMedia: true }),
  author_character_gallery: Object.freeze({ scope: 'author', folder: 'author-characters/gallery', maxBytes: 500 * 1024, characterMedia: true }),
})
export const CHARACTER_STAGED_LIMIT = 20
export function characterMediaKind(category) {
  if (!Object.hasOwn(CHARACTER_MEDIA_POLICIES, category)) return null
  return category === 'author_character_profile' ? 'profile' : 'gallery'
}
export function validCharacterObjectKey(key, authorId, kind) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(String(authorId)) || !['profile','gallery'].includes(kind)) return false
  const prefix = `author-characters/${kind}/${authorId}/`
  return key.startsWith(prefix) && /^[0-9]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(key.slice(prefix.length))
}
export function assertCharacterMediaInput(category, mime, bytes) {
  const kind = characterMediaKind(category)
  if (!kind) return null
  if (mime !== 'image/webp') throw Object.assign(new Error('Character images must be WebP.'), { statusCode: 415, code: 'CHARACTER_MEDIA_TYPE' })
  if (!Number.isSafeInteger(bytes) || bytes < 16 || bytes > CHARACTER_MEDIA_POLICIES[category].maxBytes) throw Object.assign(new Error('Character image exceeds its size limit.'), { statusCode: 413, code: 'CHARACTER_MEDIA_SIZE' })
  return kind
}
