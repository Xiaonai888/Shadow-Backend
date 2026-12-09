import test from 'node:test'
import assert from 'node:assert/strict'
import { createSocialConnectionDiagnostics } from '../src/services/socialMedia/socialConnectionDiagnostics.service.js'

const ID = '11111111-1111-4111-8111-111111111111'
const LINK = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
function fixture({ fail = false, cleanup = 5, loggerThrows = false } = {}) {
  const attempts = [], events = [], warnings = [], calls = []
  const db = {
    from(table) {
      let action = 'select', payload, options, filters = [], limit = Infinity
      const rows = table === 'social_connection_diagnostic_attempts' ? attempts : events
      const q = {
        insert(v) { action = 'insert'; payload = v; return q },
        upsert(v, opts) { action = 'upsert'; payload = v; options = opts; return q },
        update(v) { action = 'update'; payload = v; return q },
        select() { return q },
        eq(k, v) { filters.push(r => r[k] === v); return q },
        is(k, v) { filters.push(r => (r[k] ?? null) === v); return q },
        in(k, v) { filters.push(r => v.includes(r[k])); return q },
        limit(v) { limit = v; return q },
        async abortSignal(signal) {
          assert.ok(signal instanceof AbortSignal)
          calls.push({ table, action, options })
          if (fail) return { error: { message: 'PRIVATE_SECRET_DO_NOT_LOG' } }
          if (action === 'insert') { rows.push({ ...payload }); return { data: null } }
          if (action === 'upsert') {
            if (!rows.some(r => ['attempt_id', 'stage', 'status'].every(k => r[k] === payload[k]))) rows.push({ ...payload })
            return { data: null }
          }
          const selected = rows.filter(r => filters.every(f => f(r))).slice(0, limit)
          if (action === 'update') selected.forEach(r => Object.assign(r, payload))
          return { data: selected.map(r => ({ ...r })) }
        }
      }
      return q
    },
    rpc(name) { return { async abortSignal() { calls.push({ name }); return fail ? { error: {} } : { data: cleanup } } } }
  }
  const service = createSocialConnectionDiagnostics({ db, makeId: () => ID, clock: () => 1760000000000, onError: code => { warnings.push(code); if (loggerThrows) throw new Error('logger') } })
  return { service, attempts, events, warnings, calls }
}
const begin = s => s.begin({ actorId: 'admin-1', platform: 'facebook' })
const event = { stage: 'exchange_token', status: 'failed', source: 'provider', errorCode: 'SOCIAL_OAUTH_META_REJECTED' }

test('begin supports every platform and only writes safe attempt fields', async () => {
  for (const platform of ['facebook','instagram','threads','tiktok','telegram']) {
    const { service, attempts } = fixture()
    assert.equal(await service.begin({ actorId: 'admin-1', platform, accessToken: 'secret' }), ID)
    assert.equal(attempts[0].platform, platform)
    assert.equal(attempts[0].status, 'processing')
    assert.equal('accessToken' in attempts[0], false)
    assert.equal(attempts[0].created_at, attempts[0].updated_at)
  }
})
test('invalid input never reaches database', async () => {
  const { service, calls } = fixture()
  assert.equal(await service.begin({ actorId: '', platform: 'facebook' }), null)
  assert.equal(await service.begin({ actorId: 'admin', platform: 'unknown' }), null)
  assert.equal(await service.record(ID, { ...event, stage: 'unknown' }), false)
  assert.equal(await service.record('bad-id', event), false)
  assert.equal(await service.setStatus(ID, 'approved'), false)
  assert.equal(calls.length, 0)
})
test('link association is idempotent and cannot be reassigned', async () => {
  const { service } = fixture()
  await begin(service)
  assert.equal(await service.attachLink(ID, LINK), true)
  assert.equal(await service.attachLink(ID, LINK), true)
  assert.equal(await service.attachLink(ID, OTHER), false)
  assert.deepEqual(await service.findByLink(LINK), { id: ID, platform: 'facebook' })
  assert.equal(await service.findByLink(OTHER), null)
})
test('ambiguous link association fails closed', async () => {
  const { service, attempts } = fixture()
  await begin(service)
  await service.attachLink(ID, LINK)
  attempts.push({ ...attempts[0], id: OTHER })
  assert.equal(await service.findByLink(LINK), null)
})
test('records only selected metadata and ignores duplicate stage/status', async () => {
  const { service, events, calls } = fixture()
  await begin(service)
  assert.equal(await service.record(ID, { ...event, durationMs: 150, httpStatus: 400, providerErrorCode: 190, providerErrorSubcode: 463, providerTraceId: 'Trace_123', token: 'secret', message: 'secret', url: 'secret' }), true)
  assert.equal(await service.record(ID, { ...event, durationMs: 999 }), true)
  assert.deepEqual(events, [{ attempt_id: ID, stage: 'exchange_token', status: 'failed', source: 'provider', duration_ms: 150, error_code: 'SOCIAL_OAUTH_META_REJECTED', http_status: 400, provider_error_code: '190', provider_error_subcode: 463, provider_trace_id: 'Trace_123' }])
  assert.equal(calls.at(-1).options.ignoreDuplicates, true)
})
test('rejects uncontrolled internal error codes and invalid provider fields', async () => {
  const { service, events } = fixture()
  await service.record(ID, { ...event, errorCode: 'RAW_SECRET', providerErrorCode: 'url?token=bad', providerTraceId: 'invalid trace', httpStatus: 999, providerErrorSubcode: -1, durationMs: -1 })
  assert.deepEqual(events[0], { attempt_id: ID, stage: 'exchange_token', status: 'failed', source: 'provider', error_code: 'DIAGNOSTIC_STAGE_FAILED' })
  await service.record(ID, { ...event, stage: 'receive_callback', status: 'timeout', source: 'backend', providerTraceId: 'NoBrowserTrace', errorCode: undefined })
  assert.equal(events[1].error_code, 'DIAGNOSTIC_STAGE_TIMEOUT')
  assert.equal('provider_trace_id' in events[1], false)
})
test('terminal result cannot regress and terminal retries are idempotent', async () => {
  const { service, attempts } = fixture()
  await begin(service)
  assert.equal(await service.setStatus(ID, 'waiting'), true)
  assert.equal(await service.setStatus(ID, 'processing'), true)
  assert.equal(await service.setStatus(ID, 'review'), true)
  assert.equal(await service.setStatus(ID, 'waiting'), false)
  assert.equal(await service.setStatus(ID, 'success'), true)
  assert.ok(attempts[0].finished_at)
  assert.equal(await service.setStatus(ID, 'success'), true)
  assert.equal(await service.setStatus(ID, 'failed'), false)
  assert.equal(await service.setStatus(ID, 'processing'), false)
  assert.equal(attempts[0].status, 'success')
})
test('database and logging failures remain non-fatal and do not leak raw errors', async () => {
  const { service, warnings } = fixture({ fail: true, loggerThrows: true })
  assert.equal(await begin(service), null)
  assert.equal(await service.record(ID, event), false)
  assert.equal(await service.attachLink(ID, LINK), false)
  assert.equal(await service.findByLink(LINK), null)
  assert.equal(await service.setStatus(ID, 'failed'), false)
  assert.equal(await service.cleanup(), null)
  assert.equal(warnings.length, 6)
  assert.ok(warnings.every(s => /^SOCIAL_DIAGNOSTICS_[A-Z_]+_FAILED$/.test(s)))
})
test('cleanup is explicit and bounded by Batch 01 RPC contract', async () => {
  const { service, calls } = fixture()
  assert.equal(calls.length, 0)
  assert.equal(await service.cleanup(), 5)
  assert.deepEqual(calls, [{ name: 'social_connection_diagnostics_cleanup_v1' }])
  assert.equal(await fixture({ cleanup: 501 }).service.cleanup(), null)
})
