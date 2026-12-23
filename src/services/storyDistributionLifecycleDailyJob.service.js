import { supabase } from '../config/supabase.js'
import { distributionAnalyticsDay } from './storyDistributionAnalyticsPolicy.service.js'
import { runVerifiedStoryLifecycle } from './storyDistributionVerifiedRead.service.js'

const LIMIT = 10
const DAY = 86400000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

let pending = null
let completedDay = null

async function execute(day) {
  const { data, error } = await supabase
    .from('story_distribution_daily_snapshots')
    .select('report')
    .eq('event_date', day)
    .maybeSingle()

  if (error) throw error

  if (!data || !Array.isArray(data.report)) {
    return {
      ok: false,
      reason: 'SNAPSHOT_NOT_READY',
      saved: 0,
    }
  }

  const ids = [...new Set(
    data.report
      .slice(0, LIMIT)
      .map(row => String(row.story_id || ''))
      .filter(id => UUID.test(id))
  )]

  const result = {
    ok: true,
    day,
    scanned: 0,
    evaluated: 0,
    proposed: 0,
    saved: 0,
    failed: 0,
  }

  for (const storyId of ids) {
    try {
      const row = await runVerifiedStoryLifecycle({
        day,
        storyId,
      })

      result.scanned++

      if (row.busy || row.disabled) {
        result.failed++
        continue
      }

      result.evaluated += row.evaluated || 0
      result.proposed += row.proposed || 0
      result.saved += row.saved || 0
    } catch {
      result.failed++
    }
  }

  result.ok = result.failed === 0

  if (result.ok) {
    completedDay = day
  }

  return result
}

export async function runDistributionLifecycleDailyJob() {
  if (
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true'
  ) {
    return {
      ok: true,
      disabled: true,
      saved: 0,
    }
  }

  const day = distributionAnalyticsDay(
    new Date(Date.now() - DAY)
  )

  if (completedDay === day) {
    return {
      ok: true,
      alreadyCompleted: true,
      day,
      saved: 0,
    }
  }

  if (pending) return pending

  pending = execute(day)

  try {
    return await pending
  } finally {
    pending = null
  }
}
