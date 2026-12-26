import { GROWTH_POLICY, validateCompletedDay } from './growthConfig.js'

const COUNT_FIELDS = Object.freeze([
  'active_readers','registrations','new_readers','returning_readers','recovered_readers',
  'unclassified_readers','recovered_7_29','recovered_30_89','recovered_90_plus',
])
const optional = COUNT_FIELDS.slice(2)
const reasons = new Set(['ACTIVE_COHORT_LIMIT','HISTORY_BUDGET_EXCEEDED'])
const methods = new Set(['indexed_predecessor','bounded_history','empty_day','none'])
const validCount = v => Number.isSafeInteger(v) && v >= 0

function invalid() { return Object.assign(new Error('Invalid growth aggregate response'), {code:'GROWTH_INVALID_AGGREGATE'}) }
function stageError(code, stage) {
  return Object.assign(new Error('Growth reader metrics unavailable'), {code, stage})
}
export function normalizeReaderMetrics(raw, day) {
  if (!raw || raw.date !== day || raw.source !== 'reader_daily_activity' ||
      raw.lookback_days !== GROWTH_POLICY.lookbackDays || !methods.has(raw.history_method) ||
      !validCount(raw.active_readers) || !validCount(raw.registrations)) throw invalid()
  const partial = raw.coverage === 'partial'
  if (partial) {
    if (!reasons.has(raw.partial_reason) || raw.history_method !== 'none' ||
        !optional.every(key => raw[key] === null)) throw invalid()
    if (raw.partial_reason === 'ACTIVE_COHORT_LIMIT' && raw.active_readers <= GROWTH_POLICY.activeCohortLimit) throw invalid()
  } else {
    if (raw.coverage !== 'observed_history' || raw.partial_reason !== null ||
        raw.history_method === 'none' || !optional.every(key => validCount(raw[key])) ||
        raw.active_readers > GROWTH_POLICY.activeCohortLimit ||
        raw.new_readers + raw.returning_readers + raw.unclassified_readers !== raw.active_readers ||
        raw.new_readers > raw.registrations || raw.recovered_readers > raw.returning_readers ||
        raw.recovered_7_29 + raw.recovered_30_89 + raw.recovered_90_plus !== raw.recovered_readers ||
        (raw.history_method === 'empty_day') !== (raw.active_readers === 0)) throw invalid()
  }
  // Deliberate allowlist: never retain or expose user identities or RPC extras.
  return Object.freeze({
    date: day, source: raw.source, coverage: raw.coverage,
    lookback_days: raw.lookback_days, history_method: raw.history_method,
    partial_reason: raw.partial_reason,
    ...Object.fromEntries(COUNT_FIELDS.map(k => [k, raw[k]])),
  })
}

export async function loadReaderMetrics(db, day, {now = Date.now(), signal} = {}) {
  validateCompletedDay(day, now)
  if (!db || typeof db.rpc !== 'function') throw new TypeError('GROWTH_DB_REQUIRED')
  if (signal?.aborted) throw stageError('GROWTH_RPC_TIMEOUT','reader_metrics')
  try {
    let request = db.rpc('get_shadow_growth_reader_day_v1', {p_day: day})
    // Supabase PostgREST builder supports abortSignal. Passing an injected
    // client keeps unit tests isolated and avoids import-time production auth.
    if (signal && typeof request?.abortSignal === 'function') request = request.abortSignal(signal)
    const {data,error} = await request
    if (signal?.aborted) throw stageError('GROWTH_RPC_TIMEOUT','reader_metrics')
    if (error) {
      const code = ['PGRST202','42883'].includes(error.code) ? 'GROWTH_RPC_NOT_INSTALLED' : 'GROWTH_RPC_FAILED'
      throw stageError(code,'reader_metrics')
    }
    return normalizeReaderMetrics(data,day)
  } catch (error) {
    if (signal?.aborted) throw stageError('GROWTH_RPC_TIMEOUT','reader_metrics')
    if (['GROWTH_RPC_NOT_INSTALLED','GROWTH_RPC_FAILED','GROWTH_INVALID_AGGREGATE','GROWTH_RPC_TIMEOUT'].includes(error?.code)) throw error
    throw stageError('GROWTH_RPC_FAILED','reader_metrics')
  }
}
