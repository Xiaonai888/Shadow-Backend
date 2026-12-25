import { createDemoResearchPolicyGate } from './demoResearchPolicyGate.mjs';
import { createDemoPolicyBoundResearchHost } from './demoPolicyBoundResearchHost.mjs';
import { assembleDemoResearchWorker } from './demoResearchWorkerAssembly.mjs';
import { createDemoScheduledResearchRuntime } from './demoScheduledResearchRuntime.mjs';

/**
 * Additive composition for a TRUSTED server owner; no route/mount/startup.
 *
 * Construct once, for a verified account id. An authoritative server source
 * must publish {selectedAccountId, databaseEnabled, pending, observedAt, policy}.
 * Database-enabled and pending must be genuine observations, not defaults.
 * policy is the existing fully specified researchPreviewPolicy schema.
 * Publish near a tick and on changes; observations expire after 15 seconds.
 * Revoke immediately on stop, account switch, disconnect or source failure.
 * Each new observation invalidates the in-flight snapshot, even if revision
 * matches. Cross-process stop propagation and durable RPC staging verification
 * remain required. No policy database is created here, no polling/extra RPCs,
 * no fabricated timestamps, no automatic orders or external policy endpoint.
 *
 * Rollback: leave flags off and remove this batch's unmounted modules/tests.
 * Baseline: 885c5185c6d60126a764b61432c0a52d682c2266.
 */
export function assembleDemoPolicyBoundScheduledResearch({
  client, vault, accountId, env = process.env, clock = Date.now,
  fetcher = globalThis.fetch, setTimer, clearTimer
} = {}) {
  const gate = createDemoResearchPolicyGate({ accountId, clock });
  const researchHost = assembleDemoResearchWorker({
    client, vault, accountId, env, clock, fetcher,
    policyFor: gate.policyFor, accountEnabled: gate.accountEnabled
  });
  const bound = createDemoPolicyBoundResearchHost({ gate, host: researchHost, env, clock });
  const scheduler = createDemoScheduledResearchRuntime({
    host: bound.handle, env, clock, setTimer, clearTimer
  });
  let closing = null;
  return Object.freeze({
    host: bound.handle,
    publishPolicy: gate.publish,
    revokePolicy: gate.revoke,
    scheduler: Object.freeze({
      start() { return closing === null && scheduler.start(); },
      stop: scheduler.stop,
      status: scheduler.status
    }),
    policyStatus: gate.status,
    close() {
      // Close gate synchronously BEFORE draining scheduler and direct requests.
      if (closing === null) {
        const hostClosed = bound.close();
        closing = Promise.all([hostClosed, scheduler.stop()]).then(() => undefined);
      }
      return closing;
    }
  });
}
