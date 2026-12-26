import {reviewPositionFullFillSql140} from './positionFullFillSql140Review.mjs';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const output = (status, sqlReview = null) => Object.freeze({
  status,
  sqlStatus: sqlReview?.status ?? 'NOT_REVIEWED',
  // This is an operator-facing diagnostic, not a release or execution gate.
  readyForManualReview: status === 'STAGING_EVIDENCE_REVIEWED_READ_ONLY',
  requiresIndependentDatabaseVerification: true,
  executionAllowed: false,
  safeToRelease: false
});

/**
 * Explicit read-only orchestration of the EXISTING bounded staging batch.
 * The caller must authenticate and authorize the account owner and establish
 * the provenance of the SQL Editor result before invoking this function.
 * No scheduler, retry, write or implicit database connection is introduced.
 */
export function createPositionFullFillStagingReview({batch, enabled = () => false} = {}) {
  if (typeof batch !== 'function' || typeof enabled !== 'function') {
    throw Error('INVALID_STAGING_REVIEW_DEPENDENCIES');
  }
  let busy = false;
  return async ({accountId, reservationIds, sql140Rows} = {}) => {
    try {
      if (enabled() !== true) return output('DISABLED');
      if (busy) return output('BUSY');
      if (typeof accountId !== 'string' || !UUID.test(accountId) ||
          !Array.isArray(reservationIds) || reservationIds.length < 1 ||
          reservationIds.length > 10 ||
          reservationIds.some(id => typeof id !== 'string' || !RESERVATION.test(id)) ||
          new Set(reservationIds).size !== reservationIds.length) {
        return output('INVALID_SCOPE');
      }
      const sql = reviewPositionFullFillSql140(sql140Rows);
      if (!sql.passed) return output('SQL_REVIEW_REQUIRED', sql);
      busy = true;
      try {
        if (enabled() !== true) return output('DISABLED', sql);
        const evidence = await batch({accountId, reservationIds});
        if (enabled() !== true) return output('DISABLED', sql);
        const complete = evidence?.status === 'ALL_FULL_FILLS_VERIFIED_READ_ONLY' &&
          evidence.checked === reservationIds.length &&
          evidence.verified === reservationIds.length &&
          evidence.allVerified === true &&
          evidence.executionAllowed === false && evidence.safeToRelease === false;
        return output(complete ? 'STAGING_EVIDENCE_REVIEWED_READ_ONLY' :
          'RECONCILIATION_REQUIRED', sql);
      } catch {
        return output('RECONCILIATION_REQUIRED', sql);
      } finally {
        busy = false;
      }
    } catch {
      return output('RECONCILIATION_REQUIRED');
    }
  };
}
