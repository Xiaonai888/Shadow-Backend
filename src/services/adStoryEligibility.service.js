import { supabase } from '../config/supabase.js'

const BASE_URL = 'https://www.shadowerabook.site'

const ALLOWED_HOSTS = new Set([
  'www.shadowerabook.site',
  'shadowerabook.site',
])

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function getStoryTarget(link) {
  try {
    const url = new URL(
      String(link || '').trim(),
      BASE_URL
    )

    if (!ALLOWED_HOSTS.has(url.hostname)) {
      return null
    }

    const parts = url.pathname
      .split('/')
      .filter(Boolean)

    if (parts[0] !== 'story') {
      return null
    }

    return {
      storyId: UUID.test(parts[1] || '')
        ? parts[1].toLowerCase()
        : null,
    }
  } catch {
    return null
  }
}

export async function filterEligibleStoryAds(
  items = [],
  { db = supabase } = {}
) {
  const entries = items.map((item) => ({
    item,
    target: getStoryTarget(item.link_url),
  }))

  const ids = [...new Set(
    entries
      .map(({ target }) => target?.storyId)
      .filter(Boolean)
  )]

  const eligible = new Set()

  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await db
      .from('stories')
      .select('id')
      .in('id', ids.slice(offset, offset + 100))
      .eq('status', 'published')
      .is('deleted_at', null)
      .or(
        'admin_visibility_status.is.null,admin_visibility_status.eq.active'
      )

    if (error) throw error

    for (const story of data || []) {
      eligible.add(String(story.id).toLowerCase())
    }
  }

  return entries
    .filter(({ target }) => {
      if (!target) return true

      return Boolean(
        target.storyId &&
        eligible.has(target.storyId)
      )
    })
    .map(({ item }) => item)
}

export async function selectEligibleStoryAd({
  placement,
  settings,
  db = supabase,
}) {
  if (
    !settings?.enabled ||
    settings.mode === 'auto_system'
  ) {
    return null
  }

  const baseQuery = () => db
    .from('shadow_advertisement_items')
    .select('*')
    .eq('placement', placement)
    .eq('enabled', true)
    .eq('is_archived', false)

  if (settings.mode === 'manual') {
    if (!settings.manual_ad_id) return null

    const { data, error } = await baseQuery()
      .eq('id', settings.manual_ad_id)
      .maybeSingle()

    if (error) throw error
    if (!data) return null

    const eligible = await filterEligibleStoryAds(
      [data],
      { db }
    )

    return eligible[0] || null
  }

  const maxAds = Math.max(
    1,
    Math.floor(Number(settings.max_ads) || 1)
  )

  const items = []
  const pageSize = 100

  for (
    let offset = 0;
    items.length < maxAds;
    offset += pageSize
  ) {
    const { data, error } = await baseQuery()
      .eq('in_loop', true)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)

    if (error) throw error

    const rows = data || []

    if (!rows.length) break

    const eligible = await filterEligibleStoryAds(
      rows,
      { db }
    )

    items.push(
      ...eligible.slice(0, maxAds - items.length)
    )

    if (rows.length < pageSize) break
  }

  if (!items.length) return null

  const parsedStart = Date.parse(
    settings.rotation_started_at || ''
  )

  const startedAt = Number.isFinite(parsedStart)
    ? parsedStart
    : Date.now()

  const elapsedMs = Math.max(
    0,
    Date.now() - startedAt
  )

  const stepMs = Math.max(
    1,
    Math.floor(
      Number(settings.rotate_every_seconds) || 3600
    )
  ) * 1000

  const index =
    Math.floor(elapsedMs / stepMs) % items.length

  return items[index] || items[0]
}
