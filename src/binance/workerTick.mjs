import { timingSafeEqual } from 'node:crypto';

const SECRET_PATTERN = /^[A-Za-z0-9+/]{43}=$/;
const MAX_PAST_MS = 15 * 60 * 1000;
const MAX_FUTURE_MS = 60 * 1000;

function validSecret(value) {
  return typeof value === 'string' &&
    SECRET_PATTERN.test(value) &&
    Buffer.from(value, 'base64').toString('base64') === value;
}

const reply = (status, body) => ({ status, body });

/**
 * Authenticated connection check only.
 * This module cannot access Supabase, Binance, or the order runtime.
 */
export function createWorkerTick({ env = process.env, clock = Date.now } = {}) {
  return function workerTick({ method, authorization, body } = {}) {
    if (method !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });

    const expected = env.SHADOW_BINANCE_WORKER_SECRET;
    if (!validSecret(expected)) return reply(503, { error: 'WORKER_NOT_CONFIGURED' });

    const provided = typeof authorization === 'string' &&
      authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!validSecret(provided) ||
        !timingSafeEqual(Buffer.from(provided, 'base64'), Buffer.from(expected, 'base64'))) {
      return reply(401, { error: 'UNAUTHORIZED' });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 2 ||
        body.mode !== 'SPOT_DEMO' || !Number.isSafeInteger(body.scheduledTime)) {
      return reply(400, { error: 'INVALID_TICK' });
    }

    const now = clock();
    if (!Number.isSafeInteger(now) ||
        body.scheduledTime < now - MAX_PAST_MS ||
        body.scheduledTime > now + MAX_FUTURE_MS) {
      return reply(400, { error: 'INVALID_TICK_TIME' });
    }

    const enabled = env.SHADOW_BINANCE_WORKER_ENABLED === 'true' &&
      env.SHADOW_BINANCE_DEMO_ENABLED === 'true';

    return reply(200, {
      ok: true,
      mode: 'SPOT_DEMO',
      status: enabled ? 'PREVIEW_ONLY' : 'DISABLED',
      executionAllowed: false
    });
  };
}
