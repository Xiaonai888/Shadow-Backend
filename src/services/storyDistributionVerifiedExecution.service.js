import { analyzeDistributionSamples } from './storyDistributionDailyAnalysis.service.js'
import { readLifecycleStates } from './storyDistributionLifecycleRead.service.js'
import { saveLifecycleUpdates } from './storyDistributionLifecycleWrite.service.js'

let pending = false

export async function executeVerifiedLifecycle({
  samples = [],
  baselines = {},
} = {}) {
  const result = {
    evaluated: 0,
    proposed: 0,
    saved: 0,
  }

  if (
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true'
  ) {
    return { ...result, disabled: true }
  }

  if (pending) {
    return { ...result, busy: true }
  }

  if (!Array.isArray(samples) || samples.length > 100) {
    throw new Error('INVALID_VERIFIED_SAMPLES')
  }

  const verified = samples.filter(sample =>
    sample?.complete === true &&
    baselines[sample.audience]?.complete === true
  )

  if (!verified.length) {
    return {
      ...result,
      reason: 'INSUFFICIENT_VERIFIED_DATA',
    }
  }

  pending = true

  try {
    const ids = [...new Set(
      verified.map(sample => sample.storyId)
    )]

    const states = await readLifecycleStates(ids)

    const updates = analyzeDistributionSamples({
      samples: verified,
      baselines,
      states,
      now: Date.now(),
    })

    const write = await saveLifecycleUpdates(updates)

    return {
      evaluated: verified.length,
      proposed: updates.length,
      saved: write.saved,
    }
  } finally {
    pending = false
  }
}
