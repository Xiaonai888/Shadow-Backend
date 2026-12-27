// Fail closed when Task Center required reads are unavailable or malformed.
// Null is allowed for optional check-in and an unstarted daily reading reward.
// No I/O, cache changes, retries or reward mutations are performed here.
const REQUIRED = Object.freeze([
  'user', 'wallet', 'check_in', 'chest', 'reading_reward', 'daily_vote_claim',
])

function isRecord(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
}

export class TaskOverviewIntegrityError extends Error {
  constructor(stage) {
    super('Task overview required data is unavailable')
    this.name = 'TaskOverviewIntegrityError'
    this.code = 'TASK_OVERVIEW_REQUIRED_READ_FAILED'
    this.stage = stage
  }
}

export function assertTaskOverviewCriticalReads(reads) {
  for (const key of REQUIRED) {
    if (reads?.[key]?.status !== 'fulfilled') {
      throw new TaskOverviewIntegrityError(key)
    }
  }

  const {
    user,
    wallet,
    check_in: checkIn,
    chest,
    reading_reward: reward,
    daily_vote_claim: claim,
  } = reads

  if (!isRecord(user.value) || !user.value.id) {
    throw new TaskOverviewIntegrityError('user')
  }
  if (!isRecord(wallet.value)) {
    throw new TaskOverviewIntegrityError('wallet')
  }
  if (checkIn.value !== null && !isRecord(checkIn.value)) {
    throw new TaskOverviewIntegrityError('check_in')
  }
  if (!isRecord(chest.value)) {
    throw new TaskOverviewIntegrityError('chest')
  }
  if (reward.value !== null && !isRecord(reward.value)) {
    throw new TaskOverviewIntegrityError('reading_reward')
  }
  // The claim read wraps the PostgREST response ({ data, error }).
  // A missing `data` property is not an unclaimed day; data:null is.
  if (!isRecord(claim.value) ||
      !Object.hasOwn(claim.value, 'data') ||
      !Object.hasOwn(claim.value, 'error') ||
      claim.value.error !== null ||
      (claim.value.data !== null && !isRecord(claim.value.data))) {
    throw new TaskOverviewIntegrityError('daily_vote_claim')
  }
  return true
}
