import { createPositionOrderVerifier } from '../../positionOrderVerifier.mjs';
import { createProtectiveStateBinding } from './protectiveStateBinding.mjs';
import { createProtectiveArmRevision } from './protectiveArmRevision.mjs';
import { createProtectiveExitFinalization } from './protectiveExitFinalization.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^shd_[0-9a-f]{32}$/;
const denied = status => Object.freeze({ status, executionAllowed: false });

/**
 * Explicit recovery continuation, not a worker or execution interface.
 * Invoke only AFTER the existing central recovery has reconciled the order.
 * The independently checked SQL verifier and every mutation RPC recheck the
 * durable ledger. A failed step never advances to the next one.
 * `enabled` is a server-owned recovery/maintenance switch, NOT a trading flag.
 */
export function createProtectiveRecoveryContinuation({ client, enabled = () => false } = {}) {
  if (typeof client?.schema !== 'function' || typeof enabled !== 'function') {
    throw Error('INVALID_RECOVERY_CONTINUATION');
  }
  const verify = createPositionOrderVerifier(client);
  const binder = createProtectiveStateBinding(client);
  const armer = createProtectiveArmRevision(client);
  const finalizer = createProtectiveExitFinalization(client);
  let busy = false;
  return Object.freeze({
    async continueVerified({ accountId, reservationId, side } = {}) {
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          typeof reservationId !== 'string' || !ID.test(reservationId) ||
          !['BUY', 'SELL'].includes(side)) return denied('INVALID_SCOPE');
      if (busy) return denied('CONTINUATION_BUSY');
      busy = true;
      try {
        if (enabled() !== true) return denied('DISABLED');
        const scope = { accountId: accountId.toLowerCase(), reservationId };
        const verification = await verify(scope);
        if (verification?.status !== 'VERIFIED' || verification.executionAllowed !== false) {
          return denied('LEDGER_VERIFICATION_REQUIRED');
        }
        if (enabled() !== true) return denied('DISABLED');
        if (side === 'SELL') {
          const result = await finalizer.finalize(scope);
          return denied(result.status);
        }
        const binding = await binder.bind(scope);
        if (binding.status !== 'POSITION_BOUND_NOT_ARMED') return denied(binding.status);
        if (enabled() !== true) return denied('DISABLED_AFTER_BIND');
        const armed = await armer.arm(scope);
        return denied(armed.status);
      } catch { return denied('CONTINUATION_UNAVAILABLE'); }
      finally { busy = false; }
    },
  });
}
