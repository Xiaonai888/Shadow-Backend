import { runLeasedDistributionJob } from './storyDistributionJobLease.service.js'

let timer = null
let started = false

const DAY = 86400000
const OFFSET = 7 * 3600000
const RUN_AT = 4 * 3600000

function schedule() {
  if (!started) return

  const now = Date.now()
  const local = now + OFFSET
  const midnight = Math.floor(local / DAY) * DAY

  let next = midnight + RUN_AT - OFFSET

  if (next <= now) next += DAY

  timer = setTimeout(async () => {
    timer = null

    try {
      await runLeasedDistributionJob()
    } catch (error) {
      console.error(
        '[DistributionLifecycle]',
        error?.code || 'DAILY_JOB_FAILED'
      )
    } finally {
      schedule()
    }
  }, next - now)

  timer.unref?.()
}

export function startDistributionLifecycleScheduler() {
  if (
    started ||
    process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED !== 'true'
  ) {
    return false
  }

  started = true
  schedule()
  return true
}

export function stopDistributionLifecycleScheduler() {
  started = false

  if (timer) clearTimeout(timer)

  timer = null
}
