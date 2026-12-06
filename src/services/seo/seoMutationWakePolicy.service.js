// Wake hints are not authoritative change events: the existing SQL capture and
// durable queue decide whether any SEO work is due. Match the inspected routes
// at the app root, never derive scope from forwarded headers or user-agent.
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const story = new RegExp(`^/api/stories/${ID}/?$`, 'i')
const episode = new RegExp(`^/api/stories/${ID}/episodes/${ID}/?$`, 'i')
const episodeStatus = new RegExp(`^/api/stories/${ID}/(?:chat/)?episodes/${ID}/status/?$`, 'i')
const adminVisibility = new RegExp(`^/api/admin/stories/${ID}/visibility/?$`, 'i')
const adminAuthor = new RegExp(`^/api/admin/stories/authors/${ID}/status/?$`, 'i')

export function seoMutationWakeEnabled(env = process.env) {
  return env.SHADOW_SEO_MUTATION_WAKE_ENABLED === 'true' &&
    env.SHADOW_SEO_SCHEDULER_ENABLED === 'true'
}

export function isSeoMutationWakeRequest(req) {
  const {method, path} = req || {}
  if (typeof path !== 'string' || path.length > 256) return false
  if (method === 'DELETE') return story.test(path) || episode.test(path)
  if (method === 'PUT') {
    // updateStory can change the adult flag even when the flag is omitted.
    // Wake a cheap scheduler check; SQL skips unchanged/title-only work until due.
    if (story.test(path)) return true
    // updateEpisode preserves status if absent. Avoid ordinary content edits.
    if (episode.test(path)) return typeof req.body?.status === 'string' &&
      req.body.status.trim() !== 'published'
    return false
  }
  if (method === 'PATCH') {
    if (adminVisibility.test(path) || adminAuthor.test(path)) return true
    // A normal publication is handled at the regular sync interval.
    return episodeStatus.test(path) && typeof req.body?.status === 'string' &&
      req.body.status.trim() !== 'published'
  }
  return false
}
