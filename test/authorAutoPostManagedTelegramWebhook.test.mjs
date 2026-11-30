import test from 'node:test'
import assert from 'node:assert/strict'
import { createManagedTelegramWebhook, validManagedTelegramSecret } from '../src/routes/authorAutoPostManagedTelegramHandlers.js'

const secret = 'A'.repeat(48)
function fixture({ enabled = true, configured = true, fail = false } = {}) {
  const calls = [], errors = []
  const handler = createManagedTelegramWebhook({ service: { async handleVerifiedUpdate(update) { calls.push(update); if (fail) throw new Error('private token must not leak') } }, env: { AUTHOR_AUTO_POST_API_ENABLED: String(enabled), SOCIAL_AUTHOR_TELEGRAM_WEBHOOK_SECRET: configured ? secret : '' }, onError: code => errors.push(code) })
  async function send(header = secret, body = { update_id: 42 }) {
    const res = { code: 0, body: null, set() {}, status(n) { this.code = n; return this }, json(data) { this.body = data; return this } }
    await handler({ headers: { 'x-telegram-bot-api-secret-token': header }, body }, res)
    return res
  }
  return { calls, errors, send }
}
test('validates secrets without accepting malformed headers', () => {
  assert.equal(validManagedTelegramSecret(secret, secret), true)
  for (const value of ['', 'B'.repeat(48), 'A'.repeat(47), [secret], null]) assert.equal(validManagedTelegramSecret(secret, value), false)
})
test('only authenticated updates reach the service', async () => {
  const f = fixture()
  assert.equal((await f.send('B'.repeat(48))).code, 403)
  assert.equal((await f.send(secret, {})).code, 400)
  assert.equal(f.calls.length, 0)
  assert.equal((await f.send()).code, 200)
  assert.deepEqual(f.calls, [{ update_id: 42 }])
})
test('missing configuration and disabled API fail closed', async () => {
  for (const f of [fixture({ configured: false }), fixture({ enabled: false })]) {
    assert.equal((await f.send()).code, 503)
    assert.equal(f.calls.length, 0)
  }
})
test('transient failure returns retryable response without leaking secrets', async () => {
  const f = fixture({ fail: true }), r = await f.send()
  assert.equal(r.code, 503)
  assert.deepEqual(r.body, { ok: false })
  assert.deepEqual(f.errors, ['AUTHOR_AUTO_POST_TELEGRAM_WEBHOOK_FAILED'])
})
