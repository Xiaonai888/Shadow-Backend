import { supabase } from '../config/supabase.js'
import { distributionAnalyticsDay } from './storyDistributionAnalyticsPolicy.service.js'

const DAY = 86400000
const MAX_STORIES = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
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

// A page is NOT a complete audience cohort. Never use a partial page as a
// denominator/baseline for automatic cooling or promotion.
async function executeDailyAnalysis({ day, after }) {
  const { data, error } = await supabase.rpc('shadow_distribution_audience_samples', {
    p_day: day,
    p_after: after,
  })
  if (error) throw error
  if (!Array.isArray(data) || data.length > MAX_STORIES) throw new Error('INVALID_AUDIENCE_PAGE')
  const samples = data.map(row => normalizeSample(row, day))
  const nextCursor = samples.length === MAX_STORIES ? samples.at(-1).storyId : null
  const complete = samples.filter(item => item.complete === true)

  // Until complete, independent baseline data is provided, analysis is report-only.
  // The SQL currently returns complete=false intentionally.
  return {
    ok: true,
    day,
    scanned: samples.length,
    completeSamples: complete.length,
    evaluated: 0,
    proposed: 0,
    saved: 0,
    nextCursor,
    mode: 'report_only',
    reason: complete.length ? 'INDEPENDENT_BASELINE_NOT_VERIFIED' : 'INSUFFICIENT_VERIFIED_DATA',
  }
}

export async function runDistributionDailyAnalysis({
  day = distributionAnalyticsDay(new Date(Date.now() - DAY)),
  after = null,
} = {}) {
  const today = distributionAnalyticsDay()
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day >= today || day < distributionAnalyticsDay(new Date(Date.now() - 30 * DAY))) {
    throw new Error('INVALID_ANALYSIS_DAY')
  }
  if (after !== null && (typeof after !== 'string' || !UUID.test(after))) {
    throw new Error('INVALID_ANALYSIS_CURSOR')
  }
  if (pending) return { ok: false, busy: true, saved: 0 }
  pending = executeDailyAnalysis({ day, after })
  try { return await pending }
  finally { pending = null }
}
