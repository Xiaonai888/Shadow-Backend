import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { createDemoResearchLedgerAuthority } from './demoResearchLedgerAuthority.mjs';
import { createDemoResearchObservationBridge } from './demoResearchObservationBridge.mjs';
import { assembleDemoPolicyBoundScheduledResearch } from './demoPolicyBoundScheduledResearch.mjs';

/**
 * Server-owned composition; deliberately UNMOUNTED and NOT AUTO-STARTED.
 * - `trustedPolicyFor` is a synchronous, authoritative backend provider, not
 *   a browser payload or invented config. It must supply an actual controlsAt.
 * - `enabled` defaults off; the owner must revoke immediately on account
 *   switch, stop, disconnect, or any source failure (including other hosts).
 * - Call refreshPolicy() only on a trusted event/just before a tick, NOT in
 *   an interval. Every refresh consumes one existing ledger RPC.
 * - Scheduler still requires existing separate environment flags and a
 *   single process owner. No exchanges orders or live funds are possible here.
 */
export function assembleDemoVerifiedPolicyScheduledResearch({ client, vault, accountId,
  trustedPolicyFor, enabled = () => false, env = process.env,
  clock = Date.now, fetcher = globalThis.fetch, setTimer, clearTimer } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (typeof trustedPolicyFor !== 'function' || typeof enabled !== 'function')
    throw Error('TRUSTED_POLICY_PROVIDER_REQUIRED');
  const runtime = assembleDemoPolicyBoundScheduledResearch({
    client, vault, accountId: id, env, clock, fetcher, setTimer, clearTimer
  });
  const ledgerFor = createDemoResearchLedgerAuthority({ client, accountId: id, clock });
  const bridge = createDemoResearchObservationBridge({
    accountId: id, ledgerFor, policyFor: trustedPolicyFor, enabled, clock,
    publish: runtime.publishPolicy, revoke: runtime.revokePolicy
  });
  let closing = null;
  return Object.freeze({
    refreshPolicy: bridge.refresh,
    // Owner must call this synchronously on each manual stop/account switch.
    revokePolicy: bridge.revoke,
    host: runtime.host,
    scheduler: runtime.scheduler,
    policyStatus: runtime.policyStatus,
    observationStatus: bridge.status,
    close() {
      if (!closing) {
        bridge.close();
        closing = runtime.close();
      }
      return closing;
    }
  });
}
