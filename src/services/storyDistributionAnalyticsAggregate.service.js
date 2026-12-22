import {
  DISTRIBUTION_ANALYTICS_POLICY as POLICY,
  DISTRIBUTION_ANALYTICS_SECTIONS as SECTIONS,
} from './storyDistributionAnalyticsPolicy.service.js'

// Count only events already accepted and deduplicated by the existing endpoint.
// A "view" means a qualified story-detail view, NOT a card impression.
export function createDistributionAnalyticsAggregator() {
  const sectionMap = new Map(SECTIONS.map(({ key, name }) => [key, {
    sectionKey: key,
    sectionName: name,
    qualifiedViews: 0,
    qualifiedReads: 0,
    uniqueActors: new Set(),
  }]))
  const storyMap = new Map()
  const allUniqueActors = new Set()
  let scanned = 0

  function add(rows) {
    if (!Array.isArray(rows)) return
    for (const event of rows) {
      const section = sectionMap.get(event?.section_key)
      if (!section) continue
      const actor = String(event?.actor_key || '').trim()
      const storyId = String(event?.story_id || '').trim()
      const action = event?.action
      if (action !== 'view' && action !== 'read') continue
      scanned += 1
      if (action === 'view') {
        section.qualifiedViews += 1
        if (actor) {
          section.uniqueActors.add(actor)
          allUniqueActors.add(actor)
        }
      } else {
        section.qualifiedReads += 1
      }
      if (!storyId) continue
      let item = storyMap.get(storyId)
      if (!item) {
        item = { storyId, qualifiedViews: 0, qualifiedReads: 0, uniqueActors: new Set() }
        storyMap.set(storyId, item)
      }
      if (action === 'view') {
        item.qualifiedViews += 1
        if (actor) item.uniqueActors.add(actor)
      } else {
        item.qualifiedReads += 1
      }
    }
  }

  function summarize({ date, partial = false } = {}) {
    const values = [...sectionMap.values()]
    const totalTrafficViews = values.reduce((sum, row) => sum + row.qualifiedViews, 0)
    const data = values.map(({ uniqueActors, ...row }) => ({
      ...row,
      uniqueUsers: uniqueActors.size,
      trafficSharePercent: totalTrafficViews
        ? Number((row.qualifiedViews / totalTrafficViews * 100).toFixed(1)) : 0,
    })).sort((a, b) => b.uniqueUsers - a.uniqueUsers ||
      b.qualifiedViews - a.qualifiedViews || b.qualifiedReads - a.qualifiedReads)

    const topStories = [...storyMap.values()]
      .filter(row => row.qualifiedViews >= POLICY.minTopStoryViews)
      .sort((a, b) => b.qualifiedViews - a.qualifiedViews ||
        b.uniqueActors.size - a.uniqueActors.size || a.storyId.localeCompare(b.storyId))
      .slice(0, POLICY.topStories)
      .map(({ uniqueActors, ...row }) => ({ ...row, uniqueUsers: uniqueActors.size }))

    return {
      data,
      topStories,
      meta: {
        range: 'today', date,
        totalUniqueUsers: allUniqueActors.size,
        totalTrafficViews,
        scannedEvents: scanned,
        partial,
        topStoriesMinViews: POLICY.minTopStoryViews,
        dataSource: 'story_section_rank_events',
        metric: 'qualified_story_detail_events',
      },
    }
  }

  return { add, summarize }
}
