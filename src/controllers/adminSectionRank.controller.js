import { supabase } from '../config/supabase.js'

const SECTIONS = [
  { key: 'daily_picks', name: 'Daily Picks' },
  { key: 'trending_now', name: 'Trending Now' },
  { key: 'update_today', name: 'Update Today' },
  { key: 'weekly_update', name: 'Weekly Update' },
  { key: 'new_arrivals', name: 'New Arrivals' },
  { key: 'ranking', name: 'Ranking' },
  { key: 'you_might_like', name: 'You Might Like' },
  { key: 'short_completed', name: 'Short & Completed' },
]

const PAGE_SIZE = 1000

const SECTION_RANK_CACHE_MS = 15 * 60 * 1000

let sectionRankCache = {
  date: '',
  expiresAt: 0,
  payload: null,
}

let sectionRankPending = null

function cambodiaDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  )

  return `${values.year}-${values.month}-${values.day}`
}

async function loadTodayEvents(eventDate) {
  const rows = []
  let from = 0

  while (true) {
    const { data, error } = await supabase
      .from('story_section_rank_events')
      .select('section_key, action, actor_key')
      .eq('event_date', eventDate)
      .range(from, from + PAGE_SIZE - 1)

    if (error) throw error

    const page = Array.isArray(data) ? data : []
    rows.push(...page)

    if (page.length < PAGE_SIZE) break
    from += PAGE_SIZE
  }

  return rows
}

async function getCachedSectionRanking(eventDate, buildReport) {
  const now = Date.now()

  if (
    sectionRankCache.date === eventDate &&
    sectionRankCache.payload &&
    sectionRankCache.expiresAt > now
  ) {
    return sectionRankCache.payload
  }

  if (sectionRankPending?.date === eventDate) {
    return sectionRankPending.promise
  }

  const promise = Promise.resolve()
    .then(buildReport)
    .then((payload) => {
      if (cambodiaDate() === eventDate) {
        sectionRankCache = {
          date: eventDate,
          expiresAt: Date.now() + SECTION_RANK_CACHE_MS,
          payload,
        }
      }

      return payload
    })

  sectionRankPending = {
    date: eventDate,
    promise,
  }

  try {
    return await promise
  } finally {
    if (sectionRankPending?.promise === promise) {
      sectionRankPending = null
    }
  }
}

export async function getAdminSectionRanking(req, res) {
  try {
    const range = String(req.query?.range || 'today')
      .trim()
      .toLowerCase()

    if (range !== 'today') {
      return res.status(400).json({
        ok: false,
        message: 'Only today range is supported',
      })
    }

    const eventDate = cambodiaDate()

const payload = await getCachedSectionRanking(
  eventDate,
  async () => {

const events = await loadTodayEvents(eventDate)
const allUniqueActors = new Set()

    const totals = new Map(
      SECTIONS.map((section) => [
        section.key,
        {
          sectionKey: section.key,
          sectionName: section.name,
          qualifiedViews: 0,
          qualifiedReads: 0,
          uniqueActors: new Set(),
        },
      ])
    )

    for (const event of events) {
      const row = totals.get(event.section_key)
      if (!row) continue

      if (event.action === 'view') {
        row.qualifiedViews += 1

        if (event.actor_key) {
          row.uniqueActors.add(event.actor_key)
          allUniqueActors.add(event.actor_key)
        }
      } else if (event.action === 'read') {
        row.qualifiedReads += 1
      }
    }

    const totalTrafficViews = Array.from(totals.values()).reduce(
      (sum, row) => sum + row.qualifiedViews,
      0
    )

    const data = Array.from(totals.values())
      .map(({ uniqueActors, ...row }) => ({
        ...row,
        uniqueUsers: uniqueActors.size,
        trafficSharePercent: totalTrafficViews
          ? Number(((row.qualifiedViews / totalTrafficViews) * 100).toFixed(1))
          : 0,
      }))
      .sort(
        (first, second) =>
          second.uniqueUsers - first.uniqueUsers ||
          second.qualifiedViews - first.qualifiedViews ||
          second.qualifiedReads - first.qualifiedReads
      )

        return {
      ok: true,
      data,
      meta: {
        range: 'today',
        date: eventDate,
        totalUniqueUsers: allUniqueActors.size,
        totalTrafficViews,
        updatedAt: new Date().toISOString(),
      },
    }
  }
)

res.set('Cache-Control', 'private, no-store')

return res.status(200).json(payload)
  } catch (error) {
    console.error('ADMIN SECTION RANKING ERROR:', error)

    return res.status(500).json({
      ok: false,
      message: 'Failed to load section ranking',
    })
  }
}
