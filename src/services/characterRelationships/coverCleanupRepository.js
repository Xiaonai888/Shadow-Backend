import { supabase } from '../../config/supabase.js'
import { CLEANUP_LIMIT, OBSERVE_LIMIT, CLEANUP_RPC_TIMEOUT_MS, cleanupError, cleanupId, claimedCoverIds } from './coverCleanupPolicy.js'

// Fixed service-role RPC names. No user-facing endpoint for claiming or finishing.
export function createCoverCleanupRepository(rpc) {
  async function call(name, args) {
    let result
    try { result = await rpc(name, args) } catch { throw cleanupError('CR_CLEANUP_RPC_FAILED') }
    if (result?.error || result?.data?.ok !== true) throw cleanupError('CR_CLEANUP_RPC_FAILED')
    return result.data
  }
  return {
    async observe() {
      const data = await call('cr_cover_cleanup_observe_v1', { p_limit: OBSERVE_LIMIT })
      if (!Number.isInteger(data.observed) || data.observed < 0 || data.observed > OBSERVE_LIMIT) throw cleanupError('CR_CLEANUP_INVALID_OBSERVATION')
      return data.observed
    },
    async claim(lease) {
      const id = cleanupId(lease)
      return claimedCoverIds(await call('cr_cover_cleanup_claim_v1', { p_lease_id: id, p_limit: CLEANUP_LIMIT }), id)
    },
    async finish(id, lease, success) {
      if (typeof success !== 'boolean') throw cleanupError('CR_CLEANUP_INVALID_RESULT')
      const data = await call('cr_cover_cleanup_finish_v1', { p_cover_id: cleanupId(id), p_lease_id: cleanupId(lease), p_success: success })
      if (typeof data.done !== 'boolean') throw cleanupError('CR_CLEANUP_INVALID_RESULT')
      return { done: data.done, stale: data.stale_lease === true, replayed: data.replayed === true }
    },
  }
}
export const coverCleanupRepository = createCoverCleanupRepository((name, args) =>
  supabase.rpc(name, args).abortSignal(AbortSignal.timeout(CLEANUP_RPC_TIMEOUT_MS)))
