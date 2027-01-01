// On-demand decision support for existing worker observations. NO background process, I/O or mutation.
// A high empty rate is a review signal only; it never authorizes disabling safety or recovery checks.
const CONFIG = Object.freeze({
  social_promotion: Object.freeze({
    name: 'Social Promotion', attempt: 'poll', empty: 'poll_empty', productive: 'poll_has_work',
    errors: ['poll_error', 'worker_error', 'shared_error'], minimum: 10, threshold: 85,
    highPriorityAfter: 30,
    nextAction: 'Inspect next due time and shared recovery before changing any social polling cadence.',
  }),
  shared_promotion: Object.freeze({
    name: 'Shared Promotion', attempt: 'shared_cycle', empty: 'shared_no_work_candidate',
    productive: 'shared_productive', errors: ['shared_failure'], minimum: 10,
    threshold: 85, highPriorityAfter: Infinity, candidateOnly: true,
    nextAction: 'Inspect dispatch, link and claim recovery independently before skipping shared cycles. Candidate no-work outcomes are not confirmed empty RPCs.',
  }),
  admin_media_jobs: Object.freeze({
    name: 'Admin Media Jobs', attempt: 'claim_attempt', empty: 'claim_empty', productive: 'claim_job',
    errors: ['claim_error', 'job_error', 'cleanup_error'], minimum: 10, threshold: 90,
    highPriorityAfter: Infinity,
    nextAction: 'Verify payout claim wake signals, lease recovery and restart safety before reducing empty claims.',
  }),
})
const MAX_CANDIDATES = 10
const positive = value => Number.isSafeInteger(value) && value >= 0 ? value : 0
const percent = (numerator, denominator) => denominator ? Number((100 * numerator / denominator).toFixed(1)) : null
const priorityRank = { high: 0, medium: 1, low: 2, unknown: 3 }

function assessWorker(row) {
  const policy = CONFIG[row?.worker]
  if (!policy) return null
  const counts = row?.counts && typeof row.counts === 'object' ? row.counts : {}
  const attempts = positive(counts[policy.attempt])
  const empty = positive(counts[policy.empty])
  const productive = positive(counts[policy.productive])
  // The outcome denominator excludes failed and in-flight requests. Do not divide
  // empty operations by attempts and quietly treat failures as productive work.
  const completed = empty + productive
  const failed = policy.errors.reduce((n, key) => n + positive(counts[key]), 0)
  const windows = positive(row.worker_observed_windows)
  const rate = percent(empty, completed)
  const qualifying = completed >= policy.minimum && windows >= 2
  let priority = 'low'
  let status = 'ACTIVITY_OBSERVED'
  let signal = 'WORKER_ACTIVITY_OBSERVED'
  let nextAction = 'Observe more completed worker operations before changing any cadence.'
  if (failed && attempts >= 5 && percent(failed, attempts) >= 10) {
    priority = 'high'
    status = 'REVIEW_REQUIRED'
    signal = 'ERRORS_NEED_REVIEW'
    nextAction = 'Inspect failure and recovery paths first. Do not increase sleep intervals to hide errors.'
  } else if (qualifying && rate >= policy.threshold) {
    priority = completed >= policy.highPriorityAfter ? 'high' : 'medium'
    status = 'REVIEW_REQUIRED'
    signal = policy.candidateOnly ? 'REPEATED_NO_WORK_CANDIDATES' : 'FREQUENT_EMPTY_OPERATIONS'
    nextAction = policy.nextAction
  } else if (!qualifying) {
    priority = 'unknown'
    status = 'INSUFFICIENT_EVIDENCE'
    signal = 'INSUFFICIENT_COMPLETED_OPERATIONS_OR_WINDOWS'
  }
  return {
    worker: row.worker,
    feature: policy.name,
    status,
    priority,
    signal,
    attempted_operations: attempts,
    completed_operations: completed,
    empty_operations: policy.candidateOnly ? null : completed ? empty : null,
    candidate_no_work_operations: policy.candidateOnly ? empty : null,
    candidate_no_work_rate_percent: policy.candidateOnly ? rate : null,
    productive_operations: completed ? productive : null,
    empty_rate_percent: policy.candidateOnly ? null : rate,
    recorded_error_signals: failed,
    observed_worker_windows: windows,
    coverage_sufficient_for_rate_review: qualifying,
    // Illustrative suppressions of known empty outcomes, never confirmed DB savings.
    scenarios: completed && !policy.candidateOnly ? {
      reduce_empty_checks_by_25_percent: Math.floor(empty * .25),
      reduce_empty_checks_by_50_percent: Math.floor(empty * .50),
    } : null,
    savings_confirmed: false,
    empty_calls_confirmed: !policy.candidateOnly,
    avoided_database_requests_confirmed: null,
    auto_sleep_allowed: false,
    recommended_action: nextAction,
  }
}

export function buildWorkerOptimizationAssessment(runtime = {}, review = {}) {
  const rows = Array.isArray(runtime?.workers) ? runtime.workers.slice(0, 8) : []
  const assessments = rows.map(assessWorker).filter(Boolean)
    .sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] ||
      b.empty_operations - a.empty_operations || a.worker.localeCompare(b.worker))
  const rpcFindings = Array.isArray(review?.findings) ? review.findings.slice(0, MAX_CANDIDATES) : []
  const additionalReview = rpcFindings
    .filter(item => item && typeof item.rpc === 'string' &&
      !['social_promotion_poll_v5', 'claim_admin_media_job_v2'].includes(item.rpc))
    .map(item => ({
      rpc: item.rpc,
      feature: item.feature,
      observed_requests_in_minute: positive(item.requests),
      priority: positive(item.errors) ? 'high' : 'unknown',
      status: positive(item.errors) ? 'REVIEW_ERRORS' : 'UNCLASSIFIED_BACKGROUND_TRAFFIC',
      reason: 'No corresponding worker outcome instrumentation; volume does not prove idle or avoidable work.',
    }))
  return {
    version: 1,
    mode: 'review_only_no_mutation',
    status: runtime?.status === 'unavailable' ? 'insufficient_evidence' :
      assessments.length ? 'partial_process_observation' : 'insufficient_evidence',
    assessed_workers: assessments.length,
    needs_review: assessments.filter(item => item.status === 'REVIEW_REQUIRED').length,
    workers: assessments,
    other_background_rpc_candidates: additionalReview,
    coverage: {
      runtime_observation_scope: 'single_backend_instance_last_four_15_minute_buckets',
      rpc_observation_scope: 'current_minute_aggregated_background_rpc_traffic',
      time_windows_not_equivalent: true,
      outcome_instrumentation_only_for: Object.keys(CONFIG),
      shared_promotion_outcomes_are_candidates_not_rpc_level: true,
      missing_outcomes_mean_unknown: true,
      worker_window_count_is_not_continuous_uptime: true,
    },
    limitations: 'Review signals and illustrative skipped-check scenarios are NOT measured provider request savings. Worker and RPC counters use different windows and must not be divided or added together. Shared promotion no-work cycles are not confirmed empty database operations; hidden recovery failures may be present. Safe recovery, due times, leases and missed-work risk need verification before optimizing. Missing observations are unknown, not healthy.',
    no_new_database_requests: true,
    no_new_scheduler: true,
    no_automatic_worker_changes: true,
  }
}
