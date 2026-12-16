import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sendTelegramMessage, sendAuthorStoreTelegramMessage, replyTelegram,
  editTelegramMessage, answerCallbackQuery,
} from '../src/services/telegram.service.js'

const ok = { ok: true, result: { message_id: 9 } }
const response = (data = ok, status = 200) => Response.json(data, { status })
const failure = (code, syscall) => Object.assign(new Error('test transport'), { code, syscall })
const wrapped = cause => new TypeError('fetch failed', { cause })
const send = () => sendTelegramMessage('private body', { chat_id: 'private recipient' })

// Every call is intercepted, including unexpected retries. Never use a real bot.
function fixture(t, ...results) {
  const calls = [], warnings = []
  const env = { ...process.env, TELEGRAM_BOT_TOKEN: 'test-main', TELEGRAM_AUTHOR_STORE_BOT_TOKEN: 'test-store' }
  const old = process.env
  process.env = env
  t.after(() => { process.env = old })
  t.mock.method(console, 'warn', (...args) => warnings.push(args))
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, ...init })
    const result = results.shift()
    if (result instanceof Error) throw result
    assert.ok(result, 'unexpected request')
    return result
  })
  return { calls, warnings }
}

test('reply retains chat, message and HTML options, returns the Telegram confirmation', async t => {
  const { calls, warnings } = fixture(t, response())
  assert.deepEqual(await replyTelegram(12, 7, 'text'), ok)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].body), {
    chat_id: 12, text: 'text', parse_mode: 'HTML', disable_web_page_preview: false,
    reply_to_message_id: 7, allow_sending_without_reply: true,
  })
  assert.equal(warnings.length, 0)
})

test('unconfigured bot and missing destination still skip', async t => {
  const { calls } = fixture(t)
  delete process.env.TELEGRAM_BOT_TOKEN
  assert.deepEqual(await send(), { ok: false, skipped: true })
  assert.deepEqual(await sendAuthorStoreTelegramMessage('text'), { ok: false, skipped: true })
  assert.equal(calls.length, 0)
})

test('one pre-connect retry reuses the same message and single deadline', async t => {
  const { calls, warnings } = fixture(t, wrapped(failure('ETIMEDOUT', 'connect')), response())
  const timeout = t.mock.method(AbortSignal, 'timeout')
  assert.deepEqual(await send(), ok)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].body, calls[1].body)
  assert.equal(calls[0].signal, calls[1].signal)
  assert.equal(calls[0].redirect, 'error')
  assert.deepEqual(timeout.mock.calls.map(c => c.arguments[0]), [12000])
  assert.match(JSON.stringify(warnings), /connect/)
  assert.doesNotMatch(JSON.stringify(warnings), /test-main|private|telegram\.org|test transport/)
})

test('all-address connect failures retry at most once', async t => {
  const first = new AggregateError([failure('ETIMEDOUT', 'connect'), failure('ETIMEDOUT', 'connect')])
  const { calls } = fixture(t, wrapped(first), wrapped(failure('UND_ERR_CONNECT_TIMEOUT')))
  await assert.rejects(send(), { code: 'TELEGRAM_TIMEOUT' })
  assert.equal(calls.length, 2)
})

test('expired deadline blocks a retry even for a connect timeout', async t => {
  const { calls } = fixture(t, wrapped(failure('UND_ERR_CONNECT_TIMEOUT')))
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort())
  await assert.rejects(send(), { code: 'TELEGRAM_TIMEOUT' })
  assert.equal(calls.length, 1)
})

for (const [name, error, code] of [
  ['unknown phase', wrapped(failure('ETIMEDOUT'))],
  ['headers', wrapped(failure('UND_ERR_HEADERS_TIMEOUT'))],
  ['mixed causes', wrapped(new AggregateError([failure('ETIMEDOUT', 'connect'), failure('ECONNRESET')]))],
  ['deadline', new DOMException('deadline', 'TimeoutError')],
  ['abort', new DOMException('aborted', 'AbortError')],
  ['reset', wrapped(failure('ECONNRESET')), 'TELEGRAM_NETWORK_ERROR'],
]) {
  test(name + ' does not resend when delivery is uncertain', async t => {
    const { calls } = fixture(t, error)
    await assert.rejects(send(), { code: code || 'TELEGRAM_TIMEOUT' })
    assert.equal(calls.length, 1)
  })
}

for (const error of [new DOMException('aborted', 'AbortError'), wrapped(failure('UND_ERR_BODY_TIMEOUT'))]) {
  test('body timeout is not an invalid JSON error (' + error.name + ')', async t => {
    const { calls, warnings } = fixture(t, { ok: true, status: 200, json: async () => { throw error } })
    await assert.rejects(send(), { code: 'TELEGRAM_TIMEOUT', statusCode: 200 })
    assert.equal(calls.length, 1)
    assert.match(JSON.stringify(warnings), /body/)
  })
}

test('preserve API rate limit and invalid JSON errors without retry', async t => {
  const { calls } = fixture(t, response({ ok: false, error_code: 429, description: 'slow down' }, 429), new Response('bad'))
  await assert.rejects(send(), { code: 'TELEGRAM_HTTP_429', statusCode: 429, message: 'slow down' })
  await assert.rejects(send(), { code: 'TELEGRAM_INVALID_RESPONSE', statusCode: 200 })
  assert.equal(calls.length, 2)
})

test('store caller, edits and callbacks get no extra attempts', async t => {
  const error = wrapped(failure('UND_ERR_CONNECT_TIMEOUT'))
  const { calls } = fixture(t, error, error, error)
  await assert.rejects(sendAuthorStoreTelegramMessage('text', { chat_id: 9 }), { code: 'TELEGRAM_TIMEOUT' })
  await assert.rejects(editTelegramMessage(1, 2, 'text'), { code: 'TELEGRAM_TIMEOUT' })
  await assert.rejects(answerCallbackQuery('key', 'text'), { code: 'TELEGRAM_TIMEOUT' })
  assert.match(calls[0].url, /test-store\/sendMessage$/)
  assert.equal(calls.length, 3)
})

test('do not start a second request with less than one second left', async t => {
  const { calls } = fixture(t, wrapped(failure('ETIMEDOUT', 'connect')))
  let now = 0
  t.mock.method(performance, 'now', () => (now += 11500))
  await assert.rejects(send(), { code: 'TELEGRAM_TIMEOUT' })
  assert.equal(calls.length, 1)
})

test('a failed webhook reply logs only a safe operation label and transport metadata', async t => {
  const cause = Object.assign(new Error('Bearer synthetic-secret'), { code: 'ETIMEDOUT' })
  const { calls, warnings } = fixture(t, wrapped(cause))
  await assert.rejects(replyTelegram('private chat', 1234, 'private text'), error => {
    assert.equal(error.code, 'TELEGRAM_TIMEOUT')
    assert.doesNotMatch(JSON.stringify(error.cause), /synthetic-secret/)
    return true
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(warnings, [['TELEGRAM_TRANSPORT', {
    bot: 'main', operation: 'reply', phase: 'request', code: 'TELEGRAM_TIMEOUT', action: 'failed',
  }]])
})
