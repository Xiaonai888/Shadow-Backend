import { normalizeResearchAccountId, isResearchObservationFresh } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeResearchLedger } from './researchAccountValuation.mjs';
import { createDemoDatabasePolicyReader } from './demoDatabasePolicyReader.mjs';
import { normalizeResearchPreviewPolicy } from './researchPreviewPolicy.mjs';

const ledgerName = 'binance_bot_research_account_ledger_snapshot';
const policyName = 'binance_bot_read_research_policy';
const blocked = new Set(['ACCOUNT_NOT_ACTIVE', 'CONTROL_BLOCKED', 'PENDING_ORDER',
  'POSITION_LIMIT', 'UNSUPPORTED_LEDGER', 'DAILY_LOSS_BLOCKED']);
const report = (status, ledger, policy) => Object.freeze({
  status, ledger, policy, readOnly: true, researchOnly: true, executionAllowed: false
});

// Exactly one bounded RPC per stage; never retries. Production Supabase builders
// support abortSignal; the deadline also bounds a misbehaving injected client.
async function readRpc(client, name, id, timeoutMs) {
  const controller = new AbortController();
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Error('RPC_TIMEOUT'));
        controller.abort();
      }, timeoutMs);
    });
    const request = Promise.resolve().then(() => {
      const builder = client.rpc(name, { p_account: id });
      return typeof builder?.abortSignal === 'function' ? builder.abortSignal(controller.signal) : builder;
    });
    const result = await Promise.race([request, deadline]);
    if (!result || result.error || !Object.hasOwn(result, 'data')) throw Error('RPC_FAILED');
    return result;
  } finally { clearTimeout(timer); }
}

/**
 * One-shot, read-only database check. Does not start a worker, claim a tick,
 * decrypt credentials, place an order or change approval/control state.
 * No raw account data, policies, exception messages, or IDs are returned.
 */
export async function runDemoWorkerDatabasePreflight({ client, accountId,
  clock = Date.now, timeoutMs = 5000 } = {}) {
  let id;
  try {
    id = normalizeResearchAccountId(accountId);
    if (typeof client?.schema !== 'function' || typeof client?.rpc !== 'function' ||
        typeof clock !== 'function' || !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 || timeoutMs > 10000) throw Error('INVALID_CONFIG');
  } catch { return report('FAILED', 'INVALID_CONFIG', 'NOT_CHECKED'); }

  let ledger;
  try {
    const response = await readRpc(client.schema('public'), ledgerName, id, timeoutMs);
    ledger = response.data;
  } catch { return report('FAILED', 'RPC_FAILED', 'NOT_CHECKED'); }

  let ledgerStatus;
  try {
    if (ledger?.accountId !== id || ledger.mode !== 'SPOT_DEMO' ||
        ledger.researchOnly !== true || ledger.executionAllowed !== false ||
        !isResearchObservationFresh(ledger.at, clock())) throw Error('INVALID_LEDGER');
    if (blocked.has(ledger.status)) ledgerStatus = ledger.status;
    else {
      normalizeResearchLedger({ accountId: id, ledger, nowMs: clock() });
      ledgerStatus = 'READY';
    }
  } catch { return report('FAILED', 'INVALID_RESPONSE', 'NOT_CHECKED'); }

  let policyResponse;
  try { policyResponse = await readRpc(client, policyName, id, timeoutMs); }
  catch { return report('FAILED', ledgerStatus, 'RPC_FAILED'); }

  if (policyResponse.data === null)
    return report('BLOCKED', ledgerStatus, 'NOT_APPROVED_OR_BLOCKED');

  // An approved policy may still exist when the ledger denies a tick.
  // Never treat such policy as a readiness grant.
  try {
    const readPolicy = createDemoDatabasePolicyReader({
      client: { async rpc(name, args) {
        if (name !== policyName || args.p_account !== id) throw Error('INVALID_SCOPE');
        return policyResponse;
      } }, accountId: id, clock
    });
    const policy = await readPolicy({ accountId: id, ledgerAt: ledger.at });
    const now = clock();
    normalizeResearchPreviewPolicy({ expectedAccountId: id, policy, nowMs: now });
    if (!isResearchObservationFresh(ledger.at, now)) throw Error('STALE_LEDGER');
  } catch { return report('FAILED', ledgerStatus, 'INVALID_RESPONSE'); }

  return report(ledgerStatus === 'READY' ? 'READY_READ_ONLY' : 'BLOCKED',
    ledgerStatus, 'VALID_RESEARCH_POLICY');
}
