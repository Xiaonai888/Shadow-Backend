import { createHmac } from 'node:crypto'

export const COHORT_COUNT = 8
export function distributionCohort(actorKey, secret) {
  if (typeof actorKey !== 'string' || !/^(user|visitor):.{1,190}$/.test(actorKey)) return null
  if (typeof secret !== 'string' || secret.length < 32) return null
  const digest = createHmac('sha256', secret).update('distribution-cohort-v1\0').update(actorKey).digest()
  return `v1:${digest.readUInt32BE(0) % COHORT_COUNT}`
}
