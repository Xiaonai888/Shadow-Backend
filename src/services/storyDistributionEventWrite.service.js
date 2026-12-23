import { supabase } from '../config/supabase.js'
import {
  distributionCohort,
} from './storyDistributionCohort.service.js'

export async function writeDistributionBatch({
  actorKey,
  day,
  events,
}) {
  if (!Array.isArray(events) || !events.length) {
    return 0
  }

  const storyIds = [
    ...new Set(events.map(event => event.story_id)),
  ]

  const { data, error: validationError } = await supabase
    .from('shadow_reader_visible_stories_v1')
    .select('id')
    .in('id', storyIds)
    .eq('status', 'published')
    .is('deleted_at', null)
    .or(
      'is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false'
    )
    .or(
      'ranking_visibility_status.is.null,ranking_visibility_status.eq.visible'
    )
    .gte('total_episodes', 5)
    .limit(storyIds.length)

  if (validationError) {
    throw validationError
  }

  const validIds = new Set(
    (data || []).map(row => String(row.id))
  )

  const cohort = distributionCohort(
    actorKey,
    process.env.SHADOW_DISTRIBUTION_COHORT_SECRET
  )

  const rows = events
    .filter(event => validIds.has(event.story_id))
    .map(event => ({
      ...event,
      actor_key: actorKey,
      event_date: day,
      audience_cohort: cohort,
    }))

  if (!rows.length) {
    return 0
  }

  const { error } = await supabase
    .from('story_distribution_exposure_events')
    .upsert(rows, {
      onConflict:
        'event_date,actor_key,story_id,action',
      ignoreDuplicates: true,
    })

  if (error) {
    throw error
  }

  return rows.length
}
