// Protect Task Center overview from returning a success-shaped zero balance
// when a required Supabase read failed. No I/O, cache changes or retry.
const REQUIRED = Object.freeze([
  'user', 'wallet', 'check_in', 'chest', 'reading_reward', 'daily_vote_claim',
])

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

  const { user, wallet, chest, reading_reward: reward, daily_vote_claim: claim } = reads
  if (!user.value || typeof user.value !== 'object' || !user.value.id) {
    throw new TaskOverviewIntegrityError('user')
  }
  if (!wallet.value || typeof wallet.value !== 'object') {
    throw new TaskOverviewIntegrityError('wallet')
  }
  if (!chest.value || typeof chest.value !== 'object') {
    throw new TaskOverviewIntegrityError('chest')
  }
  // A successful read with no daily reward row is a valid zero-progress state.
  // Rejected reads, undefined values and malformed rows still fail closed.
  if (reward.value !== null && (!reward.value || typeof reward.value !== 'object' || Array.isArray(reward.value))) {
    throw new TaskOverviewIntegrityError('reading_reward')
  }
  if (!claim.value || typeof claim.value !== 'object' || claim.value.error) {
    throw new TaskOverviewIntegrityError('daily_vote_claim')
  }
  return true
}
