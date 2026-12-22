import { supabase } from '../config/supabase.js'
import { createDistributionAnalyticsAggregator } from './storyDistributionAnalyticsAggregate.service.js'
import { DISTRIBUTION_ANALYTICS_POLICY as POLICY } from './storyDistributionAnalyticsPolicy.service.js'

// Bounded scan: at most five 1,000-row pages and one 1-row overflow probe.
// A large day's results are explicitly marked partial, never silently reported as full.
export async function readDistributionAnalyticsSnapshot(day) {
  const aggregator = createDistributionAnalyticsAggregator()
  let processed = 0
  let partial = false

  while (processed < POLICY.maxEvents) {
    const count = Math.min(POLICY.pageSize, POLICY.maxEvents - processed)
    const { data, error } = await supabase
      .from('story_section_rank_events')
      .select('section_key,action,actor_key,story_id')
      .eq('event_date', day)
      .order('section_key', { ascending: true })
      .order('story_id', { ascending: true })
      .order('actor_key', { ascending: true })
      .order('action', { ascending: true })
      .range(processed, processed + count - 1)

    if (error) throw error
    const rows = Array.isArray(data) ? data : []
    aggregator.add(rows)
    processed += rows.length
    if (rows.length < count) break
  }

  if (processed >= POLICY.maxEvents) {
    const { data, error } = await supabase
      .from('story_section_rank_events')
      .select('story_id')
      .eq('event_date', day)
      .range(POLICY.maxEvents, POLICY.maxEvents)
    if (error) throw error
    partial = Array.isArray(data) && data.length > 0
  }

  return aggregator.summarize({ date: day, partial })
}
