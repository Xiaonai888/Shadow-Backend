import {
  assessAudience,
} from './storyDistributionAudiencePolicy.service.js'

import {
  evaluateStoryLifecycle,
} from './storyDistributionLifecycle.service.js'

const MAX_STORIES = 100

export function analyzeDistributionSamples({
  samples = [],
  baselines = {},
  states = {},
  now = Date.now(),
} = {}) {
  if (!Array.isArray(samples)) {
    return []
  }

  const updates = []
  const processed = new Set()

  for (const sample of samples.slice(0, MAX_STORIES)) {
    const storyId = String(sample?.storyId || '')

    if (!storyId || processed.has(storyId)) {
      continue
    }

    if (
      sample.complete !== true ||
      !sample.id ||
      !sample.audience
    ) {
      continue
    }

    const state = states[storyId] || {}

    if (state.lastSampleId === sample.id) {
      continue
    }

    const baseline = baselines[sample.audience]

    const outcome = assessAudience(
      sample,
      baseline
    )

    if (!outcome) {
      continue
    }

    const next = evaluateStoryLifecycle({
      state,
      sample: {
        ...sample,
        outcome,
      },
      now,
    })

    if (next.lastSampleId !== sample.id) {
      continue
    }

    processed.add(storyId)

    updates.push({
      story_id: storyId,
      state: next,
      updated_at: new Date(now).toISOString(),
    })
  }

  return updates
}
