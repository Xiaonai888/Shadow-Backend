import {createRecoveryRequestGuard} from './recoveryRequestGuard.mjs';

// Explicit POST only. Does not create orders, authorize trading, or schedule work.
const ALLOWED = new Set(['CLEAR','RELEASED','RECONCILIATION_REQUIRED','INVALID_RESERVATION','DISABLED']);
export function createRecoveryAction({authorize,verifyPin,runtime,enabled}) {
  if (typeof runtime !== 'function') throw new Error('INVALID_RECOVERY_RUNTIME');
  const guard = createRecoveryRequestGuard({authorize,verifyPin,enabled});
  let busy = false;
  return async function handle(req) {
    try {
      const denial = await guard(req);
      if (denial) return denial;
      if (busy) return {status:429,body:{error:'RECOVERY_BUSY'}};
      busy = true;
      try {
        if (enabled() !== true) return {status:503,body:{error:'RECOVERY_DISABLED'}};
        const result = await runtime().run();
        const status = ALLOWED.has(result?.status) ? result.status : 'RECONCILIATION_REQUIRED';
        return {status:status === 'DISABLED' ? 503 : status === 'RECONCILIATION_REQUIRED' || status === 'INVALID_RESERVATION' ? 409 : 200,
          body:{status,executionAllowed:false}};
      } finally { busy = false; }
    } catch {
      return {status:503,body:{error:'SERVICE_UNAVAILABLE'}};
    }
  };
}
