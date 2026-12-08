import { validateReportId } from './reportStorageContract.js'
import { createSecurityReportRpc, validateSecurityReportActor } from './securityReportRpc.js'
const TRANSITIONS = new Set(['investigating', 'resolved'])
const RESULTS = new Set(['updated', 'unchanged', 'not_found', 'invalid_transition'])
// actorId must originate in verified admin middleware, never in the request body.
// The SQL RPC locks parent and finding and audits the change atomically.
export function createSecurityReportResolutionRepository(db) {
  const call = createSecurityReportRpc(db)
  return Object.freeze({
    async resolve({ reportId, findingId, state, actorId } = {}, options = {}) {
      validateReportId(reportId)
      validateReportId(findingId)
      validateSecurityReportActor(actorId)
      if (!TRANSITIONS.has(state)) throw new TypeError('Invalid finding state')
      const result = await call('shadow_resolve_security_finding_v1', {
        p_report_id: reportId, p_finding_id: findingId, p_state: state, p_actor_id: actorId,
      }, options)
      if (!RESULTS.has(result)) throw new Error('Invalid resolution result')
      return { status: result }
    },
  })
}
