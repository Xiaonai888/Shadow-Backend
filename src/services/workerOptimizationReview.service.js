// Review only. Consumes already-collected System Control metrics.
// No timers, databases, provider calls, persistent state or worker mutations.
const RPCS = Object.freeze({
  telegram_promotion_v2_runtime_due: ['Telegram Promotion', 'scheduled_due'],
  telegram_promotion_v2_next_edit_due: ['Telegram Post Edits', 'scheduled_due'],
  claim_admin_media_job_v2: ['Admin Media Jobs', 'queue_claim'],
  social_promotion_poll_v5: ['Social Promotion', 'scheduled_due'],
  shared_promotion_claim_v11: ['Shared Promotion Claim', 'queue_claim'],
  shared_promotion_dispatch_stage_v10: ['Shared Promotion Dispatch', 'workflow_stage'],
  shared_promotion_link_next_v11: ['Shared Promotion Link', 'workflow_stage'],
  expire_due_chat_messages: ['Chat Expiration', 'scheduled_cleanup'],
  shadow_store_security_report_v1: ['Store Security Report', 'on_demand_candidate'],
})
const WORKER_RPC = Object.freeze({
  social_promotion_poll_v5: 'social_promotion',
  claim_admin_media_job_v2: 'admin_media_jobs',
})
const MAX_ROWS = 100
const MAX_RESULTS = 24
const safeCount = value => Number.isSafeInteger(value) && value >= 0 ? value : 0

function rpcFromTarget(path) {
  // Never expose arbitrary target paths, query strings or identifiers.
  const pathname = String(path || '').split('?')[0]
  const match = /^\/?(?:rest\/v1\/)?rpc\/([a-z][a-z0-9_]*)\/?$/.exec(pathname)
  return match && Object.hasOwn(RPCS, match[1]) ? match[1] : null
}

export function buildWorkerOptimizationReview(usage = {}, { runtime = null } = {}) {
  const minute = usage?.minute
  const rows = Array.isArray(minute?.rows) ? minute.rows.slice(0, MAX_ROWS) : []
  const windowSeconds = Number(minute?.interval_seconds)
  const complete = Number.isFinite(windowSeconds) && windowSeconds > 0 &&
    Number.isFinite(minute?.started_at) && Number.isFinite(minute?.ended_at)
  const runtimeRows = new Map(Array.isArray(runtime?.workers) ?
    runtime.workers.filter(item => ['social_promotion', 'admin_media_jobs'].includes(item?.worker)).map(item => [item.worker, item]) : [])
  const grouped = new Map()
  for (const row of rows) {
    if (row?.kind !== 'external_request' || row?.source_route !== 'BACKGROUND' ||
      String(row?.dependency || '').toUpperCase() !== 'SUPABASE' ||
      String(row?.operation_method || '').toUpperCase() !== 'POST') continue
    const rpc = rpcFromTarget(row.target_path)
    if (!rpc) continue
    const current = grouped.get(rpc) || { rpc, feature: RPCS[rpc][0], category: RPCS[rpc][1], requests: 0, errors: 0 }
    current.requests += safeCount(row.count)
    current.errors += safeCount(row.errors)
    grouped.set(rpc, current)
  }
  const findings = [...grouped.values()]
    .sort((a, b) => b.requests - a.requests || a.rpc.localeCompare(b.rpc))
    .slice(0, MAX_RESULTS)
    .map(item => {
      const matched = runtimeRows.get(WORKER_RPC[item.rpc])
      const runtime_context = matched ? {
        worker: matched.worker,
        source: 'process_local_longer_window_not_comparable_with_minute',
        confirmed_empty_operations: safeCount(matched.confirmed_empty_operations ?? matched.counts?.[matched.worker === 'social_promotion' ? 'poll_empty' : 'claim_empty']),
        observed_worker_windows: safeCount(matched.worker_observed_windows),
      } : null
      return {
        ...item,
        status: 'REVIEW_REQUIRED',
        signal: item.errors ? 'BACKGROUND_RPC_ERRORS_OBSERVED' : 'BACKGROUND_RPC_ACTIVITY_OBSERVED',
        recommended_action: item.category === 'on_demand_candidate'
          ? 'Verify this is needed without an admin request; consider existing cached/on-demand report.'
          : item.category === 'queue_claim'
            ? 'Compare claim attempts against real jobs; review existing wake and idle backoff.'
            : item.category === 'scheduled_due'
              ? 'Compare polling frequency against next due time and existing wake/recovery guarantees.'
              : 'Review whether existing schedule and batch execution can avoid idle work.',
        runtime_context,
        empty_runs_confirmed: null,
        avoidable_requests_confirmed: null,
      }
    })
  return {
    version: 1,
    mode: 'read_only_existing_metrics',
    status: !complete ? 'unavailable' : minute?.detail_coverage?.omitted_groups > 0 ? 'partial' : 'observed',
    window_seconds: complete ? windowSeconds : null,
    window_start: complete ? new Date(minute.started_at).toISOString() : null,
    window_end: complete ? new Date(minute.ended_at).toISOString() : null,
    total_matching_requests: findings.reduce((sum, item) => sum + item.requests, 0),
    findings,
    coverage: {
      source: 'existing_system_control_current_minute',
      listed_rows: rows.length,
      maximum_source_rows: MAX_ROWS,
      omitted_groups: safeCount(minute?.detail_coverage?.omitted_groups),
      rpc_allowlist_size: Object.keys(RPCS).length,
      runtime_context_uses_different_time_window: true,
      scope: 'background Supabase POST RPC rows already retained in current minute summary',
    },
    limitations: 'No proof of idle or waste from traffic alone. Runtime outcomes, if shown, cover a longer process-local window and cannot be divided by minute RPC counts. Capped rows may omit RPCs. Never infer zero usage from missing rows.',
    auto_fix: false,
    new_database_requests: 0,
    new_scheduler_or_worker: false,
  }
}
