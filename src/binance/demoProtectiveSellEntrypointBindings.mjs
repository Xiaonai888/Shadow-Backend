import { createProtectiveSellDatabaseRuntime } from './decisionEngine/runtime/protectiveSellDatabaseRuntime.mjs';
import { createProtectiveSellWorkerHook } from './decisionEngine/runtime/protectiveSellWorkerHook.mjs';
import { createDemoProtectiveSellObservationHook } from './demoProtectiveSellObservationHook.mjs';

/**
 * Explicit trusted-server opt-in for an OBSERVATION-ONLY hook.
 * No candidate reader means no hook. Never derive opt-in from env/HTTP/jobs.
 * This deliberately exposes no stage(), authorize(), or submit() method.
 */
export function createDemoProtectiveSellEntrypointBindings({
  client, readCandidate = null, enabled = () => false, isolatedStaging = () => false,
} = {}) {
  if (readCandidate === null) return null;
  if (typeof readCandidate !== 'function' || typeof client?.schema !== 'function' ||
      typeof enabled !== 'function' || typeof isolatedStaging !== 'function') {
    throw Error('INVALID_SELL_ENTRYPOINT_BINDINGS');
  }
  let stopped = false;
  const active = () => {
    try { return !stopped && enabled() === true && isolatedStaging() === true; }
    catch { return false; }
  };
  const runtime = createProtectiveSellDatabaseRuntime({ client, enabled: active,
    isolatedStaging: active });
  const recovery = createProtectiveSellWorkerHook({ runtime, readCandidate,
    enabled: active });
  const diagnostics = createDemoProtectiveSellObservationHook({ hook: recovery });
  // Revoke through one exact boundary, including all inner database readers.
  return Object.freeze({
    observe: diagnostics.observe,
    diagnostics: diagnostics.diagnostics,
    async drain() { await diagnostics.drain(); },
    revoke() { stopped = true; diagnostics.revoke(); },
  });
}
