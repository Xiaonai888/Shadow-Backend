import { normalizeResearchAccountId } from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import { normalizeResearchLedger } from './researchAccountValuation.mjs';

/**
 * Read one authoritative, active-account, Spot Demo ledger observation.
 * This reads ONLY the existing, security-invoker, service-role RPC. The RPC
 * checks selected account, connected credentials, demo control, pending
 * reservations, account-wide positions and daily loss. No polling or cache.
 * It does NOT attest manual-stop/strategy/protective-plan settings: a distinct
 * trusted server policy source must do that.
 */
export function createDemoResearchLedgerAuthority({ client, accountId, clock = Date.now } = {}) {
  const id = normalizeResearchAccountId(accountId);
  if (typeof client?.schema !== 'function' || typeof clock !== 'function')
    throw Error('INVALID_LEDGER_AUTHORITY_DEPENDENCIES');
  let busy = false;
  const now = () => {
    const n = clock();
    if (!Number.isSafeInteger(n) || n < 0) throw Error('INVALID_LEDGER_CLOCK');
    return n;
  };
  return Object.freeze({
    async read() {
      if (busy) throw Error('LEDGER_AUTHORITY_BUSY');
      busy = true;
      try {
        const started = now();
        const result = await client.schema('public').rpc(
          'binance_bot_research_account_ledger_snapshot', { p_account: id }
        );
        const received = now();
        if (received < started || received - started > 15000 ||
            result?.error || !Object.hasOwn(result ?? {}, 'data'))
          throw Error('LEDGER_AUTHORITY_UNAVAILABLE');
        // Reuse the exact existing research-account validator; do not equate
        // an RPC success or HTTP 200 with permission to proceed.
        const ledger = normalizeResearchLedger({ accountId: id, ledger: result.data, nowMs: received });
        return Object.freeze({
          accountId: id, at: ledger.at, databaseEnabled: true, pending: false,
          status: 'LEDGER_READY', researchOnly: true, executionAllowed: false
        });
      } catch {
        throw Error('LEDGER_AUTHORITY_UNAVAILABLE');
      } finally { busy = false; }
    }
  });
}
