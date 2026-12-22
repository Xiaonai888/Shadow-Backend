// Admin-only analytics. Existing story_section_rank_events is the sole data source.
// This module does not track visits or increment story views.
export const DISTRIBUTION_ANALYTICS_POLICY = Object.freeze({
  ttlMs: 15 * 60 * 1000,
  pageSize: 1000,
  maxEvents: 5000,
  maxCachedDays: 2,
  topStories: 10,
  minTopStoryViews: 500,
})

export const DISTRIBUTION_ANALYTICS_SECTIONS = Object.freeze([
  { key: 'daily_picks', name: 'Daily Picks' },
  { key: 'trending_now', name: 'Trending Now' },
  { key: 'update_today', name: 'Update Today' },
  { key: 'weekly_update', name: 'Weekly Update' },
  { key: 'new_arrivals', name: 'New Arrivals' },
  { key: 'ranking', name: 'Ranking' },
  { key: 'you_might_like', name: 'You Might Like' },
  { key: 'short_completed', name: 'Short & Completed' },
])

const khmerCalendar = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Phnom_Penh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function distributionAnalyticsDay(date = new Date()) {
  const parts = Object.fromEntries(
    khmerCalendar.formatToParts(date).map(({ type, value }) => [type, value])
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}
