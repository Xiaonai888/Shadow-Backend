import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerTick } from './workerTick.mjs';

const now = 1_800_000_000_000;
const secret = Buffer.alloc(32, 11).toString('base64');
const other = Buffer.alloc(32, 19).toString('base64');
const body = { mode: 'SPOT_DEMO', scheduledTime: now };
const request = { method: 'POST', authorization: 'Bearer ' + secret, body };
const make = (env = {}) => createWorkerTick({
  env: { SHADOW_BINANCE_WORKER_SECRET: secret, ...env },
  clock: () => now
});

test('connection handshake is safe while disabled', () => {
  assert.deepEqual(make()(request), {
    status: 200,
    body: { ok: true, mode: 'SPOT_DEMO', status: 'DISABLED', executionAllowed: false }
  });
});
test('even both enabled flags cannot execute an order', () => {
  const result = make({ SHADOW_BINANCE_WORKER_ENABLED: 'true', SHADOW_BINANCE_DEMO_ENABLED: 'true' })(request);
  assert.equal(result.body.status, 'PREVIEW_ONLY');
  assert.equal(result.body.executionAllowed, false);
});
test('requires both exact true flags', () => {
  assert.equal(make({ SHADOW_BINANCE_WORKER_ENABLED: 'true' })(request).body.status, 'DISABLED');
  assert.equal(make({ SHADOW_BINANCE_DEMO_ENABLED: 'true' })(request).body.status, 'DISABLED');
});
test('missing secret fails closed', () => {
  assert.equal(make({ SHADOW_BINANCE_WORKER_SECRET: '' })(request).status, 503);
});
test('wrong or missing secret is rejected', () => {
  for (const authorization of [undefined, 'Bearer ' + other, 'Bearer wrong', 'Bearer ' + secret + ' ']) {
    assert.equal(make()({ ...request, authorization }).status, 401);
  }
});
test('GET is rejected', () => {
  assert.equal(make()({ ...request, method: 'GET' }).status, 405);
});
test('live, futures and injected values are rejected', () => {
  for (const invalidBody of [null, [], { ...body, mode: 'LIVE' }, { ...body, mode: 'FUTURES' }, { ...body, order: 'BUY' }, { ...body, scheduledTime: '1800000000000' }]) {
    assert.equal(make()({ ...request, body: invalidBody }).status, 400);
  }
});
test('stale or future ticks rejected', () => {
  for (const scheduledTime of [now - 900001, now + 60001]) {
    assert.equal(make()({ ...request, body: { ...body, scheduledTime } }).body.error, 'INVALID_TICK_TIME');
  }
});
