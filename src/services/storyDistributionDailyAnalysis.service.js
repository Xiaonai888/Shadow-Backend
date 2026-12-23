import { assessAudience } from './storyDistributionAudiencePolicy.service.js'
import { evaluateStoryLifecycle } from './storyDistributionLifecycle.service.js'

const MAX_STORIES = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Pure analysis: this function does not read or write Supabase.
export function analyzeDistributionSamples({
  samples = [],
  baselines = {},
  states = {},
  now = Date.now(),
} = {}) {
  if (!Array.isArray(samples)) return []
  const updates = []
  const processed = new Set()

  for (const sample of samples.slice(0, MAX_STORIES)) {
    const storyId = String(sample?.storyId ?? '').toLowerCase()
    if (!UUID.test(storyId) || processed.has(storyId)) continue
    processed.add(storyId)
    if (sample.complete !== true || !sample.id || !sample.audience) continue

    const previous = states[storyId] ?? {}
    if (previous.lastSampleId === sample.id) continue

    const outcome = assessAudience(sample, baselines[sample.audience])
    if (outcome !== 'good' && outcome !== 'poor') continue

    const next = evaluateStoryLifecycle({
      state: previous,
      sample: { ...sample, outcome },
      now,
    })
    if (next.lastSampleId !== sample.id) continue

    updates.push({
      story_id: storyId,
      expected_sample_id: previous.lastSampleId ?? null,
      state: next,
      updated_at: new Date(now).toISOString(),
    })
  }
  return updates
}
