import { supabase } from '../config/supabase.js'
import { distributionAnalyticsDay } from './storyDistributionAnalyticsPolicy.service.js'
import { analyzeDistributionSamples } from './storyDistributionDailyAnalysis.service.js'
import { readLifecycleStates } from './storyDistributionLifecycleRead.service.js'
import { saveLifecycleUpdates } from './storyDistributionLifecycleWrite.service.js'

const DAY = 86400000
const MAX_STORIES = 100

let pending = null

function normalizeSample(row, day) {
  return {
    id: `${day}:${row.story_id}`,
    storyId: String(row.story_id),
    audience: String(row.audience || ''),
    uniqueImpressions: Number(row.unique_impressions),
    uniqueClicks: Number(row.unique_clicks),
    uniqueQualifiedReads: Number(row.unique_qualified_reads),
    complete: row.complete === true,
  }
}

function buildBaselines(samples, excludedStoryId) {
  const baselines = Object.create(null)

  for (const sample of samples) {
    if (
      sample.complete !== true ||
      !sample.audience ||
      sample.storyId === excludedStoryId ||
      sample.uniqueImpressions < 30
    ) {
      continue
    }

    const current = baselines[sample.audience] || {
      audience: sample.audience,
      complete: true,
      uniqueImpressions: 0,
      uniqueQualifiedReads: 0,
    }

    current.uniqueImpressions += sample.uniqueImpressions
    current.uniqueQualifiedReads += sample.uniqueQualifiedReads

    baselines[sample.audience] = current
  }

  return baselines
}

async function executeDailyAnalysis({ day, after }) {
  const { data, error } = await supabase.rpc(
    'shadow_distribution_audience_samples',
    {
      p_day: day,
      p_after: after,
    }
  )

  if (error) throw error

  const samples = (Array.isArray(data) ? data : [])
    .slice(0, MAX_STORIES)
    .map(row => normalizeSample(row, day))

  const eligible = samples.filter(
    sample =>
      sample.complete === true &&
      sample.uniqueImpressions >= 30
  )

  const nextCursor = samples.length === MAX_STORIES
    ? samples[samples.length - 1].storyId
    : null

  if (!eligible.length) {
    return {
      ok: true,
      day,
      scanned: samples.length,
      evaluated: 0,
      saved: 0,
      nextCursor,
      reason: 'INSUFFICIENT_VERIFIED_DATA',
    }
  }

  const states = await readLifecycleStates(
    eligible.map(sample => sample.storyId)
  )

  const now = Date.now()
  const updates = []

  for (const sample of eligible) {
    const baselines = buildBaselines(
      eligible,
      sample.storyId
    )

    const result = analyzeDistributionSamples({
      samples: [sample],
      baselines,
      states,
      now,
    })

    updates.push(...result)
  }

  const result = await saveLifecycleUpdates(updates)

  return {
    ok: true,
    day,
    scanned: samples.length,
    evaluated: eligible.length,
    proposed: updates.length,
    saved: result.saved,
    nextCursor,
  }
}

export async function runDistributionDailyAnalysis({
  day = distributionAnalyticsDay(
    new Date(Date.now() - DAY)
  ),
  after = null,
} = {}) {
  if (
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true'
  ) {
    return {
      ok: true,
      disabled: true,
      saved: 0,
    }
  }

  const today = distributionAnalyticsDay()

  if (
    typeof day !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    day >= today
  ) {
    throw new Error('INVALID_ANALYSIS_DAY')
  }

  if (
    after !== null &&
    (
      typeof after !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after)
    )
  ) {
    throw new Error('INVALID_ANALYSIS_CURSOR')
  }

  if (pending) {
    return {
      ok: false,
      busy: true,
      saved: 0,
    }
  }

  pending = executeDailyAnalysis({
    day,
    after,
  })

  try {
    return await pending
  } finally {
    pending = null
  }
}
