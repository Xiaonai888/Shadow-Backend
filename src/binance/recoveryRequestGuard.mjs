// Validate one explicit, owner-authorized Spot Testnet reconciliation command.
// A valid pre-existing read grant is not sufficient: each command requires PIN re-verification.
export function createRecoveryRequestGuard({authorize,verifyPin,enabled}) {
  if (typeof authorize !== 'function' || typeof verifyPin !== 'function' || typeof enabled !== 'function') {
    throw new Error('INVALID_RECOVERY_GUARD_DEPENDENCIES');
  }
  return async function guard(req) {
    if (enabled() !== true) return {status:503,body:{error:'RECOVERY_DISABLED'}};
    if (req?.method !== 'POST' || req?.path !== '/runtime/reconcile') {
      return {status:405,body:{error:'METHOD_NOT_ALLOWED'}};
    }
    if (!req?.admin || req.admin.role !== 'owner' || !await authorize(req)) {
      return {status:403,body:{error:'ACCESS_DENIED'}};
    }
    const data = req.body;
    if (req.query && Object.keys(req.query).length !== 0) return {status:400,body:{error:'INVALID_REQUEST'}};
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).length !== 1 || typeof data.pin !== 'string' || !/^\d{6}$/.test(data.pin)) {
      return {status:400,body:{error:'INVALID_REQUEST'}};
    }
    try {
      const verified = await verifyPin(req,data.pin);
      if (verified?.ok !== true) {
        return {status:verified?.code === 'PASSKEY_PIN_LOCKED' ? 423 : 403,
          body:{error:verified?.code === 'PASSKEY_PIN_LOCKED' ? 'PASSKEY_PIN_LOCKED' : 'ACCESS_DENIED'}};
      }
      if (enabled() !== true) return {status:503,body:{error:'RECOVERY_DISABLED'}};
      return null; // Approved for this single request, not for an ongoing session.
    } catch {
      return {status:503,body:{error:'SERVICE_UNAVAILABLE'}};
    }
  };
}
