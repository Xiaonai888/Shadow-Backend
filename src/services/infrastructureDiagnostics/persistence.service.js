import { createIncidentHistory } from './incidentHistory.js'
import { createConfigurationHistory } from './configurationHistory.js'

export const INFRA_CHECKPOINT_TABLE = 'shadow_infrastructure_diagnostics_checkpoint'
const MAX_BYTES = 512 * 1024
const TIMEOUT_MS = 8000
const validRevision = n => Number.isSafeInteger(n) && n >= 0
const unavailable = code => ({status:'UNKNOWN',code})

// Validate and canonicalize only the two server-owned histories, never entire probe reports.
function normalize(payload, now) {
  if (!payload || typeof payload !== 'object' || payload.version !== 1 || !payload.incidents || !payload.configuration) throw new Error('INVALID_HISTORY_CHECKPOINT')
  const incidents = createIncidentHistory({checkpoint:payload.incidents}).exportCheckpoint(now)
  const configuration = createConfigurationHistory({checkpoint:payload.configuration}).exportCheckpoint(now)
  const result = {version:1,incidents,configuration}
  if (Buffer.byteLength(JSON.stringify(result),'utf8') > MAX_BYTES) throw new Error('HISTORY_CHECKPOINT_TOO_LARGE')
  return result
}

// Unchanged healthy observations and unchanged provider hashes do not cause writes.
// Preserve pending confirmation timestamps; stable streaks need no new write.
function semantic(payload) {
  if (!payload) return ''
  return JSON.stringify({
    states:payload.incidents.states.map(({check_id,state})=>({check_id,open:state.open,streak:state.streak,lastStatus:state.lastStatus,firstFailure:state.firstFailure,openedAt:state.openedAt,
      pending_time: state.streak === 1 && ((state.open && state.lastStatus === 'HEALTHY') || (!state.open && state.lastStatus === 'FAILED')) ? state.lastCounted : null})),
    incidents:payload.incidents.events,
    baseline:payload.configuration.baseline.map(({scope,hash})=>({scope,hash})),
    changes:payload.configuration.events,
  })
}

// Supabase client is injected by the later integration. No network calls at import.
// Intended for one monitor owner. Revision checks prevent stale overwrites.
export function createInfrastructurePersistence({client, now=Date.now, timeoutMs=TIMEOUT_MS}={}) {
  async function execute(query) {
    // Supabase PostgREST supports AbortSignal; never retry in a tight loop.
    if (typeof query.abortSignal !== 'function') throw new Error('CHECKPOINT_ABORT_UNSUPPORTED')
    return await query.abortSignal(AbortSignal.timeout(timeoutMs))
  }
  async function load() {
    if (!client) return unavailable('CHECKPOINT_NOT_CONFIGURED')
    try {
      const {data,error} = await execute(client.from(INFRA_CHECKPOINT_TABLE).select('revision,payload,updated_at').eq('singleton',true).maybeSingle())
      if (error) return unavailable('CHECKPOINT_READ_FAILED')
      if (!data || !validRevision(data.revision)) return unavailable('CHECKPOINT_ROW_MISSING_OR_INVALID')
      const empty = data.revision === 0 && data.payload && typeof data.payload === 'object' && Object.keys(data.payload).length === 0
      if (!empty && !data.payload) return unavailable('CHECKPOINT_INVALID')
      // Keep the pre-pruning event set in memory for comparison, so expired events
      // are removed on the next save even if no new incident occurs.
      const payload = empty ? null : normalize(data.payload, 0)
      return {status:'HEALTHY',revision:data.revision,payload,updated_at:data.updated_at || null}
    } catch { return unavailable('CHECKPOINT_READ_OR_VALIDATION_FAILED') }
  }
  async function save(previous, checkpoint) {
    if (!client) return unavailable('CHECKPOINT_NOT_CONFIGURED')
    if (previous?.status !== 'HEALTHY' || !validRevision(previous.revision) || previous.revision >= Number.MAX_SAFE_INTEGER) return unavailable('CHECKPOINT_LOAD_REQUIRED')
    let payload
    try { payload = normalize(checkpoint, now()) } catch { return unavailable('CHECKPOINT_INVALID') }
    if (previous.payload && semantic(previous.payload) === semantic(payload)) return {...previous,saved:false,code:'CHECKPOINT_UNCHANGED'}
    // A caller must restore/reload on conflict, not retry using an old checkpoint.
    try {
      const revision = previous.revision + 1
      const {data,error} = await execute(client.from(INFRA_CHECKPOINT_TABLE).update({revision,payload,updated_at:new Date(now()).toISOString()}).eq('singleton',true).eq('revision',previous.revision).select('revision,updated_at').maybeSingle())
      if (error) return unavailable('CHECKPOINT_WRITE_FAILED')
      if (!data) return unavailable('CHECKPOINT_REVISION_CONFLICT')
      if (data.revision !== revision) return unavailable('CHECKPOINT_UNEXPECTED_REVISION')
      return {status:'HEALTHY',revision,payload,updated_at:data.updated_at || null,saved:true,code:'CHECKPOINT_SAVED'}
    } catch { return unavailable('CHECKPOINT_WRITE_FAILED') }
  }
  return {load,save}
}

export function buildInfrastructureCheckpoint(incidents, configuration, now=Date.now()) {
  return {version:1,incidents:incidents.exportCheckpoint(now),configuration:configuration.exportCheckpoint(now)}
}
