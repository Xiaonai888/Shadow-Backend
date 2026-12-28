import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { isIP } from 'node:net'
import vm from 'node:vm'
import { applySpamGuardDualRpcPatch } from '../scripts/applySpamGuardDualRpc.mjs'
import { evaluateSpamGuardDual } from '../src/services/spamGuardDualRpc.service.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const originalPath = new URL('../src/middleware/spamGuard.middleware.js', import.meta.url)
const ORIGINAL = existsSync(originalPath) ? read('../src/middleware/spamGuard.middleware.js') : null
const SQL = read('../sql/20261228_spam_guard_dual_rpc_v1.sql')

function result(allowed, extra = {}) {
  return {
    allowed,
    block_status: allowed ? 'allowed' : 'temporary_cooldown',
    request_count: allowed ? 10 : 300,
    offense_count: allowed ? 0 : 1,
    spam_score: allowed ? 0 : 10,
    retry_after_seconds: allowed ? 0 : 60,
    cooldown_until: allowed ? null : new Date(Date.now() + 60000).toISOString(),
    quarantine_until: null,
    ...extra,
  }
}

const identity = {
  guardKey: 'visitor:visitorABC123',
  identityType: 'visitor',
  visitorId: 'visitorABC123',
  ipAddress: '203.0.113.7',
}
const params = {
  guardKey: identity.guardKey,
  scope: 'reader_read',
  identity,
  requestPath: '/api/books/test',
  method: 'GET',
  threshold: 120,
  windowSeconds: 60,
  ipFallbackMultiplier: 5,
}

function dualPayload(scope = 'reader_read', allowed = true) {
  const fallback = scope.endsWith('_ip_fallback')
  return {
    result: result(allowed),
    scope,
    guard_key: fallback ? `ip:${identity.ipAddress}` : identity.guardKey,
    identity_type: fallback ? 'ip_fallback' : 'visitor',
  }
}

test('patch is precise, reversible-by-flag and idempotent', { skip: !ORIGINAL }, () => {
  const first = applySpamGuardDualRpcPatch(ORIGINAL)
  assert.ok(first.code.includes('SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED'))
  assert.equal(first.code.match(/import \{ evaluateSpamGuardDual \}/g)?.length, 1)
  assert.equal(first.code.match(/let result\n/g)?.length, 1)
  assert.deepEqual(applySpamGuardDualRpcPatch(first.code), { code: first.code, changed: false })
  assert.throws(() => applySpamGuardDualRpcPatch('unexpected source'), /SOURCE_UNEXPECTED/)
})

test('dual service sends one RPC with the original two policies represented', async () => {
  const calls = []
  const db = { rpc: async (name, args) => { calls.push({ name, args }); return { data: dualPayload() } } }
  const output = await evaluateSpamGuardDual({ db, ...params })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'evaluate_spam_guard_dual_v1')
  assert.equal(calls[0].args.p_scope, 'reader_read')
  assert.equal(calls[0].args.p_ip_fallback_multiplier, 5)
  assert.equal(calls[0].args.p_visitor_id, identity.visitorId)
  assert.equal(output.result.allowed, true)
})

test('dual service preserves fallback block and rejects misleading results', async () => {
  const db = { rpc: async () => ({ data: dualPayload('reader_read_ip_fallback', false) }) }
  assert.equal((await evaluateSpamGuardDual({ db, ...params })).identityType, 'ip_fallback')
  await assert.rejects(evaluateSpamGuardDual({ db: { rpc: async () => ({ data: dualPayload('reader_read_ip_fallback', true) }) }, ...params }), /INVALID_RESPONSE/)
  await assert.rejects(evaluateSpamGuardDual({ db: { rpc: async () => ({ error: Error('db down') }) }, ...params }), /db down/)
  await assert.rejects(evaluateSpamGuardDual({ db, ...params, identity: { ...identity, identityType: 'account' } }), /INVALID_REQUEST/)
})

function makeMiddleware({ flag = false, block = false, error = false } = {}) {
  const { code } = applySpamGuardDualRpcPatch(ORIGINAL)
  let source = code
  const imports = [
    /^import \{ isIP \} from 'node:net'\r?\n/m,
    /^import jwt from 'jsonwebtoken'\r?\n/m,
    /^import \{ supabase \} from '\.\.\/config\/supabase\.js'\r?\n/m,
    /^import \{\r?\n  publishSecurityEvent,\r?\n  reportGuardState,\r?\n\} from '\.\.\/services\/securityControlPlane\.service\.js'\r?\n/m,
    /^import \{ markRequestDiagnostic \} from '\.\.\/services\/trafficDiagnostic\.service\.js'\r?\n/m,
    /^import \{ evaluateSpamGuardDual \} from '\.\.\/services\/spamGuardDualRpc\.service\.js'\r?\n/m,
  ]
  for (const pattern of imports) {
    assert.match(source, pattern)
    source = source.replace(pattern, '')
  }
  source = source.replace('export function createSpamGuard(', 'function createSpamGuard(')
  const calls = []
  const db = {
    rpc: async (name, args) => {
      calls.push({ name, args })
      if (error) return { error: Error('database unavailable') }
      if (name === 'evaluate_spam_guard_dual_v1') {
        return { data: block ? dualPayload('reader_read_ip_fallback', false) : dualPayload() }
      }
      if (name !== 'evaluate_spam_guard') throw Error(`Unexpected RPC ${name}`)
      return { data: result(block && (args.p_scope.endsWith('_ip_fallback') || String(args.p_guard_key).startsWith('account:')) ? false : true) }
    },
  }
  const env = { SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED: flag ? 'true' : 'false' }
  const createSpamGuard = vm.runInNewContext(`${source}\ncreateSpamGuard`, {
    isIP,
    jwt: { verify: () => ({}) },
    supabase: db,
    evaluateSpamGuardDual: args => evaluateSpamGuardDual(args),
    publishSecurityEvent() {},
    reportGuardState() {},
    markRequestDiagnostic() {},
    console: { error() {} },
    process: { env },
    Date, Number, Math, String, Set, Map, Symbol,
  }, { filename: 'spamGuard.middleware.js' })
  return { calls, createSpamGuard }
}

async function send(guard, { visitor = true, account = false, method = 'GET' } = {}) {
  const req = {
    method,
    originalUrl: '/api/books/test',
    url: '/api/books/test',
    headers: visitor ? { 'x-shadow-visitor-id': identity.visitorId } : {},
    socket: { remoteAddress: identity.ipAddress },
    user: account ? { id: 'account-1' } : {},
  }
  let status = 200
  let allowed = false
  let payload
  const res = {
    req,
    setHeader() {},
    status(value) { status = value; return this },
    json(value) { payload = value; return this },
  }
  await guard(req, res, () => { allowed = true })
  return { allowed, status, payload }
}

test('legacy anonymous two-RPC path remains when flag is off', { skip: !ORIGINAL }, async () => {
  const f = makeMiddleware()
  const result = await send(f.createSpamGuard({ scope: 'reader_read', failOpen: false }))
  assert.equal(result.allowed, true)
  assert.deepEqual(f.calls.map(c => c.name), ['evaluate_spam_guard', 'evaluate_spam_guard'])
})

test('enabled visitor path uses one RPC but retains IP-fallback 429', { skip: !ORIGINAL }, async () => {
  const f = makeMiddleware({ flag: true, block: true })
  const response = await send(f.createSpamGuard({ scope: 'reader_read', failOpen: false }))
  assert.equal(response.status, 429)
  assert.equal(response.allowed, false)
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].name, 'evaluate_spam_guard_dual_v1')
})

test('enabled dual RPC still fails closed and account requests stay on the original RPC', { skip: !ORIGINAL }, async () => {
  const x = makeMiddleware({ flag: true, error: true })
  const response = await send(x.createSpamGuard({ scope: 'reader_read', failOpen: false }))
  assert.equal(response.status, 503)
  assert.equal(response.payload.code, 'SPAM_GUARD_UNAVAILABLE')
  const f = makeMiddleware({ flag: true })
  assert.equal((await send(f.createSpamGuard({ scope: 'reader_read' }), { account: true })).allowed, true)
  assert.deepEqual(f.calls.map(c => c.name), ['evaluate_spam_guard'])
})

test('legacy signed-in GET cache still reduces six reads to two evaluations', { skip: !ORIGINAL }, async () => {
  const f = makeMiddleware()
  const guard = f.createSpamGuard({ scope: 'reader_read', threshold: 300, windowSeconds: 60 })
  for (let i = 0; i < 6; i += 1) {
    assert.equal((await send(guard, { account: true })).allowed, true)
  }
  assert.equal(f.calls.length, 2)
})

test('legacy account block stays 429 and payment guard error remains fail-closed', { skip: !ORIGINAL }, async () => {
  const f = makeMiddleware({ block: true })
  const blocked = await send(f.createSpamGuard({ scope: 'reader_read' }), { account: true })
  assert.equal(blocked.status, 429)
  assert.equal(blocked.allowed, false)
  const x = makeMiddleware({ error: true, flag: true })
  const failed = await send(x.createSpamGuard({ scope: 'payment_actions', failOpen: false }), { account: true, method: 'POST' })
  assert.equal(failed.status, 503)
  assert.equal(x.calls.length, 1)
  assert.equal(x.calls[0].name, 'evaluate_spam_guard')
})

test('SQL calls original evaluator twice, enforces service-only access and is fail-closed', () => {
  assert.equal(SQL.match(/FROM public\.evaluate_spam_guard\(/g)?.length, 2)
  assert.match(SQL, /SECURITY DEFINER/)
  assert.match(SQL, /SET search_path = ''/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.evaluate_spam_guard_dual_v1/)
  assert.match(SQL, /FROM PUBLIC, anon, authenticated/)
  assert.match(SQL, /TO service_role/)
  assert.match(SQL, /INVALID_PRIMARY_GUARD_RESULT/)
  assert.match(SQL, /INVALID_FALLBACK_GUARD_RESULT/)
  assert.match(SQL, /p_threshold \* p_ip_fallback_multiplier/)
})
