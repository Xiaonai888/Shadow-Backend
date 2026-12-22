import { getDistributionAnalyticsSnapshot } from '../services/storyDistributionAnalyticsCache.service.js'
import { distributionAnalyticsDay, DISTRIBUTION_ANALYTICS_POLICY as POLICY } from '../services/storyDistributionAnalyticsPolicy.service.js'

export async function getAdminDistributionAnalytics(req, res) {
  res.set('Cache-Control', 'private, no-store')
  if (req.query?.range !== undefined && req.query.range !== 'today') {
    return res.status(400).json({ ok: false, code: 'INVALID_DISTRIBUTION_RANGE' })
  }
  try {
    // Never bypass the shared cache from an HTTP request.
    const snapshot = await getDistributionAnalyticsSnapshot(distributionAnalyticsDay())
    return res.json({ ok: true, ...snapshot,
      topStories: snapshot.meta.partial ? [] : snapshot.topStories,
      meta: { ...snapshot.meta, topStoriesAvailable: !snapshot.meta.partial,
        cacheTtlSeconds: POLICY.ttlMs / 1000,
        impressionsAvailable: false, clicksAvailable: false },
    })
  } catch (error) {
    console.error('[ADMIN_DISTRIBUTION_ANALYTICS]', error?.code || 'LOAD_FAILED')
    return res.status(503).json({ ok: false, code: 'DISTRIBUTION_ANALYTICS_UNAVAILABLE' })
  }
}
