const ID_RE = /^[A-Za-z0-9_-]{11}$/
const TTL_MS = 6 * 60 * 60 * 1000
const MAX_CACHE_ENTRIES = 2000
const MAX_PENDING = 32
const cache = new Map()
const pending = new Map()

function parseYoutubeDuration(value) {
  if (typeof value !== 'string') return null
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value)
  if (!match) return null
  const days = Number(match[1] || 0)
  const hours = Number(match[2] || 0)
  const minutes = Number(match[3] || 0)
  const seconds = Number(match[4] || 0)
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds
  return Number.isSafeInteger(total) && total > 0 && total <= 604800 ? total : null
}

async function loadDuration(videoId, key) {
  try {
    const params = new URLSearchParams({ part: 'contentDetails', id: videoId, key })
    const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`, {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    const payload = await response.json()
    const duration = parseYoutubeDuration(payload?.items?.[0]?.contentDetails?.duration)
    if (duration !== null) {
      cache.set(videoId, { duration, expiresAt: Date.now() + TTL_MS })
      while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value)
    }
    return duration
  } catch {
    return null
  }
}

export async function getYoutubeReelDuration(videoId) {
  if (!ID_RE.test(String(videoId || ''))) return null
  const id = String(videoId)
  const cached = cache.get(id)
  if (cached && cached.expiresAt > Date.now()) {
    cache.delete(id)
    cache.set(id, cached)
    return cached.duration
  }
  if (cached) cache.delete(id)
  if (pending.has(id)) return pending.get(id)

  const key = process.env.YOUTUBE_DATA_API_KEY || process.env.YOUTUBE_API_KEY || ''
  if (!key || pending.size >= MAX_PENDING) return null

  const request = loadDuration(id, key).finally(() => {
    if (pending.get(id) === request) pending.delete(id)
  })
  pending.set(id, request)
  return request
}
