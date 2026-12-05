import test from 'node:test'
import assert from 'node:assert/strict'
import { isReaderDeviceKey, requireReaderDeviceKeyValue, requireReaderDeviceKey } from '../middleware/readerDeviceKey.middleware.js'

const valid = 'a1'.repeat(32)
function run(body) {
  const result = { next: 0, status: null, body: null }
  const res = {
    status(code) { result.status = code; return this },
    json(payload) { result.body = payload; return this },
  }
  requireReaderDeviceKey({ body }, res, () => { result.next++ })
  return result
}

test('valid existing identity is preserved byte for byte', () => {
  assert.equal(requireReaderDeviceKeyValue(valid), valid)
  assert.equal(isReaderDeviceKey(valid), true)
  assert.equal(run({ deviceKey: valid }).next, 1)
})
for (const [name, value] of [
  ['missing', undefined], ['null', null], ['empty', ''], ['short', 'a'.repeat(63)],
  ['long', 'a'.repeat(65)], ['invalid characters', 'g'.repeat(64)],
  ['uppercase', 'A'.repeat(64)], ['whitespace', valid + ' '],
  ['array', [valid]], ['object', { key: valid }], ['number', 123],
]) {
  test(`${name} is rejected before handler or random replacement`, () => {
    assert.equal(isReaderDeviceKey(value), false)
    assert.throws(() => requireReaderDeviceKeyValue(value), { code: 'READER_DEVICE_KEY_INVALID' })
    const result = run({ deviceKey: value })
    assert.equal(result.next, 0)
    assert.equal(result.status, 400)
    assert.equal(result.body.code, 'READER_DEVICE_KEY_INVALID')
    assert.equal(result.body.ok, false)
    assert.equal(Object.hasOwn(result.body, 'deviceKey'), false)
  })
}
test('absent request body is rejected', () => {
  assert.equal(run(undefined).status, 400)
})
