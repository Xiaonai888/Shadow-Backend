// Public projections and rank-only cache. No private fields or card bodies are cached.
export const CHARACTER_TOP_LIMIT = 10
export const CHARACTER_TOP_TTL_MS = 30 * 60 * 1000
const EARLY_REFRESH_MS = 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const discoveryError = (code, message, statusCode = 503) => Object.assign(new Error(message), { code, statusCode })
const unavailable = () => discoveryError('CHARACTER_DISCOVERY_UNAVAILABLE', 'Character discovery is temporarily unavailable.')
export function discoveryId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw discoveryError('CHARACTER_INVALID_ID', 'Invalid character ID.', 400)
  return value.toLowerCase()
}
function validId(value) { return typeof value === 'string' && UUID.test(value) }
function metric(value) { return Number.isSafeInteger(value) && value >= 0 }
function validUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /\s/.test(value)) return false
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search } catch { return false }
}
function field(row, key) { return typeof row[key] === 'string' ? row[key] : '' }
export function projectCard(row) {
  if (!row || !validId(row.id) || !validUrl(row.profile_url) || !field(row, 'name').trim()) throw unavailable()
  return {
  id: row.id.toLowerCase(),
  name: row.name,
  profile_url: row.profile_url,
  author_name: field(row, 'author_name'),
  author_username: field(row, 'author_username'),

  ...(typeof row.story_title === 'string'
    ? { story_title: row.story_title }
    : {}),

  ...(metric(row.total_views)
    ? { total_views: row.total_views }
    : {})
}
}
const detailFields = ['nickname','gender','age','role','birthday','height','occupation','personality','biography','relationships']
export function projectDetail(row) {
  const card = projectCard(row)
  if (!Array.isArray(row.gallery_urls) || row.gallery_urls.length > 4 || row.gallery_urls.some(url => !validUrl(url)) || !metric(row.views_7d)) throw unavailable()
  return { ...card, ...Object.fromEntries(detailFields.map(key => [key,field(row,key)])), gallery_urls: [...row.gallery_urls], views_7d: row.views_7d, related_story_id: validId(row.related_story_id) ? row.related_story_id.toLowerCase() : null }
}
function ranks(response) {
  if (response?.ok !== true || !Array.isArray(response.items) || response.items.length > CHARACTER_TOP_LIMIT) throw unavailable()
  const ids = new Set()
  return response.items.map(row => {
    if (!row || !validId(row.id) || !metric(row.views_7d) || ids.has(row.id.toLowerCase())) throw unavailable()
    const id = row.id.toLowerCase(); ids.add(id)
    return { id, views_7d: row.views_7d }
  })
}
// Dependencies are injected so behavior can be tested without Supabase or production data.
export function createCharacterRankingCache({ loadRanks, loadCards, now = Date.now }) {
  let entry = null, inFlight = null, lastAttempt = -Infinity, revision = 0
  function invalidate() { revision++; entry = null }
  async function refresh() {
    if (inFlight) return inFlight
    const generation = revision
    lastAttempt = now()
    inFlight = (async () => {
      const items = ranks(await loadRanks())
      const next = { items, expiresAt: now()+CHARACTER_TOP_TTL_MS, generated_at: new Date(now()).toISOString() }
      if (generation === revision) entry = next
      return next
    })().finally(() => { inFlight = null })
    return inFlight
  }
  async function hydrate(snapshot) {
    if (!snapshot.items.length) return []
    const response = await loadCards(snapshot.items.map(item=>item.id))
    if (response?.ok !== true || !Array.isArray(response.items) || response.items.length > CHARACTER_TOP_LIMIT) throw unavailable()
    const allowed = new Set(snapshot.items.map(item=>item.id))
    const live = new Map()
    for (const row of response.items) {
      const card = projectCard(row)
      if (!allowed.has(card.id) || live.has(card.id)) throw unavailable()
      live.set(card.id, card)
    }
    // SQL rechecks visibility and media attachment for every returned card.
    return snapshot.items.filter(item=>live.has(item.id)).map((item,i)=>({...live.get(item.id),views_7d:item.views_7d,rank:i+1}))
  }
  async function top10() {
    let snapshot = entry && now()<entry.expiresAt ? entry : await refresh()
    let items = await hydrate(snapshot)
    // Missing cards can indicate deletion/private status. Refresh early, but cap DB work.
    if (items.length < snapshot.items.length && now()-lastAttempt >= EARLY_REFRESH_MS) {
      snapshot = await refresh(); items = await hydrate(snapshot)
    }
    return { ok:true, items, generated_at:snapshot.generated_at, window_days:7 }
  }
  return { top10, invalidate }
}
