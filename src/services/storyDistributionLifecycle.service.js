export const STORY_LIFECYCLE_POLICY = Object.freeze({
  audienceStages: Object.freeze([30, 100, 300, 1000]),
  coolingDays: Object.freeze([7, 14, 30]),
  maxPerformance: 10,
})

const DAY = 24 * 60 * 60 * 1000

export function createStoryLifecycleState() {
  return {
    status: 'testing',
    stage: 0,
    failures: 0,
    performance: 0,
    previousAudience: null,
    lastSampleId: null,
    nextTestAt: null,
    updatedAt: null,
  }
}

export function getStoryAudienceTarget(state = {}) {
  const stage = Math.max(
    0,
    Math.min(
      STORY_LIFECYCLE_POLICY.audienceStages.length - 1,
      Math.floor(Number(state.stage) || 0)
    )
  )

  return STORY_LIFECYCLE_POLICY.audienceStages[stage]
}

export function resolveStoryLifecycle(
  state = {},
  now = Date.now()
) {
  const current = {
    ...createStoryLifecycleState(),
    ...state,
  }

  if (
    current.status === 'cooling' &&
    Number(current.nextTestAt) > 0 &&
    now >= Number(current.nextTestAt)
  ) {
    return {
      ...current,
      status: 'retesting',
      stage: 0,
      nextTestAt: null,
      updatedAt: now,
    }
  }

  return current
}

export function evaluateStoryLifecycle({
  state = {},
  sample = {},
  now = Date.now(),
} = {}) {
  const current = resolveStoryLifecycle(
    state,
    now
  )

  if (current.status === 'cooling') {
    return current
  }

  // Never evaluate incomplete analytics.
  if (
    sample.complete !== true ||
    !sample.id ||
    sample.id === current.lastSampleId
  ) {
    return current
  }

  const impressions = Number(
    sample.uniqueImpressions
  )

  const clicks = Number(
    sample.uniqueClicks
  )

  const reads = Number(
    sample.uniqueQualifiedReads
  )

  if (
    !Number.isInteger(impressions) ||
    !Number.isInteger(clicks) ||
    !Number.isInteger(reads) ||
    impressions < 0 ||
    clicks < 0 ||
    reads < 0 ||
    clicks > impressions ||
    reads > clicks
  ) {
    return current
  }

  const target = getStoryAudienceTarget(current)

  if (impressions < target) {
    return current
  }

  // Outcome must come from comparable audience analysis.
  if (!['good', 'poor'].includes(sample.outcome)) {
    return current
  }

  if (!sample.audience) {
    return current
  }

  if (
    current.status === 'retesting' &&
    current.previousAudience === sample.audience
  ) {
    return current
  }

  const next = {
    ...current,
    lastSampleId: sample.id,
    updatedAt: now,
  }

  if (sample.outcome === 'good') {
    const stage = Math.min(
      STORY_LIFECYCLE_POLICY.audienceStages.length - 1,
      Math.max(0, Number(current.stage) || 0) + 1
    )

    return {
      ...next,
            status:
        impressions >=
        STORY_LIFECYCLE_POLICY.audienceStages[
          STORY_LIFECYCLE_POLICY.audienceStages.length - 1
        ]
          ? 'stable'
          : 'growing',
      stage,
      failures: 0,
      performance: Math.min(
        STORY_LIFECYCLE_POLICY.maxPerformance,
        Math.max(0, Number(current.performance) || 0) + 2
      ),
      previousAudience: null,
      nextTestAt: null,
    }
  }

  const failures =
    Math.max(0, Number(current.failures) || 0) + 1

  const performance = Math.max(
    0,
    (Number(current.performance) || 0) - 2
  )

  if (failures === 1) {
    return {
      ...next,
      status: 'retesting',
      stage: 0,
      failures,
      performance,
      previousAudience: sample.audience,
      nextTestAt: null,
    }
  }

  const coolingIndex = Math.min(
    failures - 2,
    STORY_LIFECYCLE_POLICY.coolingDays.length - 1
  )

  const coolingDays =
    STORY_LIFECYCLE_POLICY.coolingDays[coolingIndex]

  return {
    ...next,
    status: 'cooling',
    stage: 0,
    failures,
    performance,
    previousAudience: sample.audience,
    nextTestAt: now + coolingDays * DAY,
  }
}
