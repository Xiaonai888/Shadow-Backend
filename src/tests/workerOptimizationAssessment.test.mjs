import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkerOptimizationAssessment } from '../services/workerOptimizationAssessment.service.js'
import { createWorkerRuntimeObservations } from '../services/workerRuntimeObservations.service.js'
import { buildWorkerOptimizationReview } from '../services/workerOptimizationReview.service.js'

const at = 1_800_000_000_000
function row(worker, counts, windows = 2) { return { worker, counts, worker_observed_windows: windows } }
function runtime(...workers) { return { version: 1, status: 'partial_process_observation', workers } }
const rpc = name => ({ kind: 'external_request', source_route: 'BACKGROUND', dependency: 'SUPABASE', operation_method: 'POST', target_path: `/rest/v1/rpc/${name}`, count: 12, errors: 0 })

// These assertions are deliberately stricter than a naive empty/attempt ratio.
test('high empty social polling is review priority, not automatic sleep or confirmed savings', () => {
  const output = buildWorkerOptimizationAssessment(runtime(row('social_promotion', { poll: 40, poll_empty: 38, poll_has_work: 2 }, 3)))
  assert.equal(output.workers[0].priority, 'high')
  assert.equal(output.workers[0].empty_rate_percent, 95)
  assert.equal(output.workers[0].scenarios.reduce_empty_checks_by_50_percent, 19)
  assert.equal(output.workers[0].avoided_database_requests_confirmed, null)
  assert.equal(output.workers[0].auto_sleep_allowed, false)
  assert.equal(output.no_new_database_requests, true)
})

test('empty admin claims never imply payment worker can be disabled', () => {
  const output = buildWorkerOptimizationAssessment(runtime(row('admin_media_jobs', { claim_attempt: 60, claim_empty: 59, claim_job: 1 }, 3)))
  assert.equal(output.workers[0].status, 'REVIEW_REQUIRED')
  assert.equal(output.workers[0].priority, 'medium')
  assert.match(output.workers[0].recommended_action, /lease recovery/)
  assert.equal(output.no_automatic_worker_changes, true)
})

test('low volume or one observed bucket is insufficient, never healthy', () => {
  const output = buildWorkerOptimizationAssessment(runtime(row('social_promotion', { poll: 2, poll_empty: 2 }, 1)))
  assert.equal(output.workers[0].empty_rate_percent, 100)
  assert.equal(output.workers[0].status, 'INSUFFICIENT_EVIDENCE')
  assert.equal(output.workers[0].priority, 'unknown')
})

test('errors override empty-rate assessment and are not silently treated as productive', () => {
  const output = buildWorkerOptimizationAssessment(runtime(row('social_promotion', { poll: 20, poll_empty: 9, poll_has_work: 1, poll_error: 10 }, 2)))
  assert.equal(output.workers[0].completed_operations, 10)
  assert.equal(output.workers[0].empty_rate_percent, 90)
  assert.equal(output.workers[0].signal, 'ERRORS_NEED_REVIEW')
  assert.equal(output.workers[0].priority, 'high')
})

test('unknown monitoring does not claim healthy or zero provider traffic', () => {
  const output = buildWorkerOptimizationAssessment({}, { findings: [{ rpc: 'telegram_promotion_v2_runtime_due', feature: 'Telegram', requests: 88 }] })
  assert.equal(output.status, 'insufficient_evidence')
  assert.equal(output.workers.length, 0)
  assert.equal(output.other_background_rpc_candidates[0].priority, 'unknown')
  assert.equal(output.other_background_rpc_candidates[0].observed_requests_in_minute, 88)
})

test('runtime buckets identify per-worker coverage without adding timers or database calls', () => {
  let time = at
  const monitor = createWorkerRuntimeObservations({clock:()=>time})
  monitor.observe('social_promotion', 'poll_empty')
  monitor.observe('social_promotion', 'poll')
  time += 900000
  monitor.observe('social_promotion', 'poll_has_work')
  monitor.observe('social_promotion', 'poll')
  const state = monitor.snapshot()
  assert.equal(state.workers[0].worker_observed_windows, 2)
  assert.equal(state.new_db_requests, 0)
  assert.equal(state.new_timers, 0)
})

test('RPC minute volume never becomes the denominator for runtime outcome ratio', () => {
  const review = buildWorkerOptimizationReview({ minute: {started_at:at,ended_at:at+60000,interval_seconds:60,rows:[rpc('social_promotion_poll_v5')],detail_coverage:{omitted_groups:0}} }, {
    runtime: runtime(row('social_promotion', {poll: 100, poll_empty: 90, poll_has_work: 10}, 4))
  })
  assert.equal(review.findings[0].requests, 12)
  assert.equal(review.findings[0].runtime_context.confirmed_empty_operations, 90)
  assert.equal(review.findings[0].empty_runs_confirmed, null)
  assert.equal(review.coverage.runtime_context_uses_different_time_window, true)
  assert.match(review.limitations, /cannot be divided/)
})

test('never emits arbitrary RPCs or private worker identifiers', () => {
  const review = buildWorkerOptimizationReview({minute:{started_at:at,ended_at:at+60000,interval_seconds:60,rows:[rpc('private_secret')],detail_coverage:{omitted_groups:0}}})
  const output = buildWorkerOptimizationAssessment(runtime(row('unexpected_user_123',{poll:200,poll_empty:200},3)),review)
  assert.equal(output.workers.length, 0)
  assert.doesNotMatch(JSON.stringify(output), /private_secret|unexpected_user_123/)
})
