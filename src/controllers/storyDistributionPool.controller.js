import { getReaderAgeAccess } from '../services/storyAgeAccess.service.js'
import { normalizeStoryLanguage } from '../services/ads/storyLanguageFilter.service.js'
import { DISTRIBUTION_TYPES, DISTRIBUTION_POLICY } from '../services/storyDistributionPoolCore.service.js'
import { readStoryDistributionPool } from '../services/storyDistributionPool.service.js'

const LANGUAGE_LABELS = Object.freeze({
  km: 'Khmer', en: 'English', zh: 'Chinese', ko: 'Korean', ja: 'Japanese',
})

export async function getStoryDistributionPool(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const query = req.query || {}
  const language = LANGUAGE_LABELS[normalizeStoryLanguage(query.language ?? 'Khmer')]
  const type = query.story_type ?? ''
  const storyType = type === 'all' ? '' : type
  const limit = query.limit == null ? DISTRIBUTION_POLICY.defaultResponse : Number(query.limit)
  if (!language || (storyType !== '' && !DISTRIBUTION_TYPES.includes(storyType)) ||
      (query.limit != null && typeof query.limit !== 'string') ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > DISTRIBUTION_POLICY.maxResponse) {
    return res.status(400).json({ ok: false, code: 'INVALID_DISTRIBUTION_SCOPE' })
  }
  try {
    const access = await getReaderAgeAccess(req)
    const stories = await readStoryDistributionPool({
      language, storyType, limit, restricted: !access?.can_view_adult_stories,
    })
    return res.json({ ok: true, stories, limit, language, story_type: storyType || 'all',
      metadata_ttl_seconds: DISTRIBUTION_POLICY.metadataMs / 1000 })
  } catch {
    res.setHeader('Retry-After', '15')
    return res.status(503).json({ ok: false, code: 'DISTRIBUTION_POOL_UNAVAILABLE' })
  }
}
