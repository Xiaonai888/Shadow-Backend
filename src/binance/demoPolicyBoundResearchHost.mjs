import { createWorkerTick } from './workerTick.mjs';
import { workerEnabled, workerResult } from './demoWorkerPolicy.mjs';

// Reserves a policy snapshot for one authenticated request. The real worker's
// synchronous policyFor/accountEnabled callbacks point to the same gate.
export function createDemoPolicyBoundResearchHost({ gate, host, env = process.env, clock = Date.now } = {}) {
  if (typeof host !== 'function' ||
      !['begin', 'end', 'isCurrent', 'close'].every(k => typeof gate?.[k] === 'function'))
    throw Error('INVALID_POLICY_HOST');
  const authenticate = createWorkerTick({ env, clock });
  const reply = (status, code) => ({ status: code, body: workerResult(status) });
  let pending = null, closed = false;
  async function handle(request) {
    const auth = authenticate(request);
    if (auth.status !== 200 || auth.body.status !== 'PREVIEW_ONLY') return auth;
    if (closed || !workerEnabled(env)) return reply('DISABLED', 200);
    if (pending !== null) return reply('BUSY', 409);
    const grant = gate.begin();
    if (grant.status !== 'READY')
      return reply(grant.status === 'BUSY' ? 'BUSY' : 'DISABLED', grant.status === 'BUSY' ? 409 : 200);
    const token = grant.token;
    // Copy only authenticated input; do not retain a mutable request body.
    const verified = { method: 'POST', authorization: request.authorization,
      body: { mode: 'SPOT_DEMO', scheduledTime: request.body.scheduledTime } };
    pending = Promise.resolve().then(async () => {
      try {
        if (closed || !workerEnabled(env) || !gate.isCurrent(token)) return reply('DISABLED', 200);
        const result = await host(verified);
        if (closed || !workerEnabled(env) || !gate.isCurrent(token)) return reply('DISABLED', 200);
        // The downstream worker already sanitizes statuses; reject unsafe envelopes.
        if (result?.body?.researchOnly !== true || result.body.executionAllowed !== false)
          return reply('PREVIEW_BLOCKED', 503);
        return result;
      } catch { return reply('WORKER_FAILED', 503); }
      finally { gate.end(token); pending = null; }
    });
    return pending;
  }
  return Object.freeze({
    handle,
    async close() {
      closed = true;
      gate.close();
      await pending;
    }
  });
}
