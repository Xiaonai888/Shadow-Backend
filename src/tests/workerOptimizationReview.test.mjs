import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkerOptimizationReview } from '../services/workerOptimizationReview.service.js'

const now = 1800000000000
const metric = (rpc, count, extra = {}) => ({
  kind: 'external_request', source_route: 'BACKGROUND', dependency: 'SUPABASE',
  operation_method: 'POST', target_path: `/rest/v1/rpc/${rpc}`, count, errors: 0, ...extra,
})
const usage = rows => ({ minute: { started_at: now, ended_at: now + 60000,
  interval_seconds: 60, detail_coverage: { omitted_groups: 0 }, rows } })

test('review counts only known background RPC metrics without I/O', () => {
  const result = buildWorkerOptimizationReview(usage([
    metric('claim_admin_media_job_v2', 722), metric('telegram_promotion_v2_runtime_due', 100),
    metric('secret_rpc', 999), metric('claim_admin_media_job_v2', 900, { source_route: 'GET /api/admin' }),
  ]))
  assert.equal(result.findings.length, 2)
  assert.equal(result.findings[0].requests, 722)
  assert.equal(result.total_matching_requests, 822)
  assert.equal(result.findings[0].empty_runs_confirmed, null)
  assert.equal(result.new_database_requests, 0)
  assert.equal(result.new_scheduler_or_worker, false)
})

test('never leaks unknown RPC paths, query strings, or user identifiers', () => {
  const result = buildWorkerOptimizationReview(usage([
    metric('secret_rpc', 123, { target_path: '/rest/v1/rpc/secret_rpc?secret=topsecret' }),
    metric('social_promotion_poll_v5', 3, { target_path: '/rest/v1/rpc/social_promotion_poll_v5?secret=topsecret' }),
  ]))
  assert.equal(result.findings.length, 1)
  assert.doesNotMatch(JSON.stringify(result), /topsecret|secret_rpc/)
})

test('no data is unavailable, not healthy and not confirmed zero waste', () => {
  const result = buildWorkerOptimizationReview()
  assert.equal(result.status, 'unavailable')
  assert.equal(result.findings.length, 0)
  assert.match(result.limitations, /Never infer zero usage/)
})

test('capped monitoring coverage remains partial', () => {
  const result = buildWorkerOptimizationReview({ minute: {
    started_at: now, ended_at: now + 60000, interval_seconds: 60,
    detail_coverage: { omitted_groups: 14 }, rows: [metric('social_promotion_poll_v5', 2)],
  } })
  assert.equal(result.status, 'partial')
  assert.equal(result.coverage.omitted_groups, 14)
})

test('does not classify user API calls as background worker polls', () => {
  const result = buildWorkerOptimizationReview(usage([
    metric('claim_admin_media_job_v2', 7, { source_route: 'POST /api/media/claim' }),
    metric('claim_admin_media_job_v2', 8, { operation_method: 'GET' }),
    metric('claim_admin_media_job_v2', 9, { dependency: 'UNKNOWN' }),
  ]))
  assert.equal(result.findings.length, 0)
})

test('minute overflow is partial even when no grouped row was omitted', () => {
  const input = usage([metric('expire_due_chat_messages', 20)])
  input.minute.detail_coverage = { omitted_groups: 0, omitted_events: 4, overflow_events: 1 }
  const result = buildWorkerOptimizationReview(input)
  assert.equal(result.status, 'partial')
  assert.equal(result.coverage.all_background_rpc_rows_known, false)
  assert.equal(result.coverage.overflow_events, 1)
})

test('missing detail coverage stays partial rather than claiming a complete observation', () => {
  const input = usage([])
  delete input.minute.detail_coverage
  const result = buildWorkerOptimizationReview(input)
  assert.equal(result.status, 'partial')
  assert.equal(result.coverage.detail_coverage_known, false)
  assert.equal(result.total_matching_requests, 0)
})

test('out-of-range timestamp and inverted windows never throw or fabricate a valid window', () => {
  for (const pair of [[1e20, 1e20 + 60000], [now + 60000, now], [NaN, now]]) {
    const input = usage([metric('claim_admin_media_job_v2', 3)])
    input.minute.started_at = pair[0]
    input.minute.ended_at = pair[1]
    assert.doesNotThrow(() => buildWorkerOptimizationReview(input))
    const result = buildWorkerOptimizationReview(input)
    assert.equal(result.status, 'unavailable')
    assert.equal(result.window_start, null)
  }
})

test('extra input rows are capped and explicitly flagged partial', () => {
  const input = usage(Array.from({ length: 110 }, () => metric('claim_admin_media_job_v2', 1)))
  const result = buildWorkerOptimizationReview(input)
  assert.equal(result.status, 'partial')
  assert.equal(result.coverage.listed_rows, 100)
  assert.equal(result.coverage.truncated_input_rows, true)
  assert.equal(result.total_matching_requests, 100)
})
