// Explicit, bounded, read-only staging diagnostics for multiple reservations.
// No polling, database mutations, retries, release, or trading authorization.
import {createPositionFullFillStagingReadback} from './positionFullFillStagingReadback.mjs';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ID = /^shd_[a-f0-9]{32}$/;
const denied = (status = 'RECONCILIATION_REQUIRED') => Object.freeze({
  status, checked: 0, verified: 0, allVerified: false,
  executionAllowed: false, safeToRelease: false
});

/** Backend only: caller must verify owner authorization BEFORE invoking. */
export function createPositionFullFillStagingBatch({
  client, enabled = () => false, readback
} = {}) {
  if (typeof enabled !== 'function') throw Error('INVALID_STAGING_CONFIG');
  const check = readback ?? createPositionFullFillStagingReadback({client, enabled});
  if (typeof check !== 'function') throw Error('INVALID_STAGING_READER');
  let busy = false;
  return async ({accountId, reservationIds} = {}) => {
    if (enabled() !== true) return denied('DISABLED');
    if (busy) return denied('BUSY');
    if (typeof accountId !== 'string' || !UUID.test(accountId) ||
        !Array.isArray(reservationIds) || reservationIds.length < 1 ||
        reservationIds.length > 10 || reservationIds.some(id => typeof id !== 'string' || !ID.test(id)) ||
        new Set(reservationIds).size !== reservationIds.length) return denied('INVALID_SCOPE');
    busy = true;
    let checked = 0, verified = 0;
    try {
      for (const reservationId of reservationIds) {
        if (enabled() !== true) return denied('DISABLED');
        const result = await check({accountId, reservationId});
        checked++;
        if (result?.status === 'FULL_FILL_VERIFIED_READ_ONLY' &&
            result.verified === true && result.executionAllowed === false &&
            result.safeToRelease === false) verified++;
      }
      if (enabled() !== true) return denied('DISABLED');
      return Object.freeze({status: checked === verified ? 'ALL_FULL_FILLS_VERIFIED_READ_ONLY' : 'RECONCILIATION_REQUIRED',
        checked, verified, allVerified: checked === verified,
        executionAllowed: false, safeToRelease: false});
    } catch {
      return denied();
    } finally {
      busy = false;
    }
  };
}
