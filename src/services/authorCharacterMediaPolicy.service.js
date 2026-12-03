export const CHARACTER_MEDIA_POLICIES = Object.freeze({
  author_character_profile: Object.freeze({ scope: 'author', folder: 'author-characters/profile', maxBytes: 200 * 1024, characterMedia: true }),
  author_character_gallery: Object.freeze({ scope: 'author', folder: 'author-characters/gallery', maxBytes: 500 * 1024, characterMedia: true }),
})
export const CHARACTER_STAGED_LIMIT = 25
export function characterMediaKind(category) {
  if (!Object.hasOwn(CHARACTER_MEDIA_POLICIES, category)) return null
  return category === 'author_character_profile' ? 'profile' : 'gallery'
}
export function validCharacterObjectKey(key, authorId, kind) {
  if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(String(authorId)) || !['profile','gallery'].includes(kind)) return false
  const prefix = `author-characters/${kind}/${authorId}/`
  return key.startsWith(prefix) && /^[0-9]{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/.test(key.slice(prefix.length))
}
export function assertCharacterMediaInput(category, mime, bytes) {
  const kind = characterMediaKind(category)
  if (!kind) return null
  if (mime !== 'image/webp') throw Object.assign(new Error('Character images must be WebP.'), { statusCode: 415, code: 'CHARACTER_MEDIA_TYPE' })
  if (!Number.isSafeInteger(bytes) || bytes < 16 || bytes > CHARACTER_MEDIA_POLICIES[category].maxBytes) throw Object.assign(new Error('Character image exceeds its size limit.'), { statusCode: 413, code: 'CHARACTER_MEDIA_SIZE' })
  return kind
}

export function buildCharacterMediaUrl(base, key) {
  if (typeof base !== 'string' || typeof key !== 'string' || !key || /[?#\\\s]/.test(key)) throw new Error('Invalid character image destination.')
  const url = new URL(base.trim())
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /[?#]/.test(base)) throw new Error('Invalid character image destination.')
  return `${url.href.replace(/\/+$/, '')}/${key}`
}
