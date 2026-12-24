// Batch 115: offline independent-review contract. No DB access, approval tokens,
// reservation, order submission, scheduler, retry loop, or runtime wiring.
import { orderIntent } from '../../orderIntent.mjs';
import { assessExchangeQuote } from './quoteProvenance.mjs';
const ID = /^shd_[0-9a-f]{32}$/;
const deny = status => Object.freeze({status, reviewed: false, executionAllowed: false});
const allowedKinds = Object.freeze({BUY:'ENTRY_DRAFT', SELL:'EXIT_TRIGGER'});
/**
 * Independent server-side evidence is a prerequisite, never an execution permit.
 * No caller-supplied research candidate, preview or approval flag is trusted.
 * The actual runtime must re-check account/risk/position and its durable gates.
 */
export function assessIndependentExecutionReview({intent, protection, review, quote, controls, nowMs}={}) {
  let scoped;
  try {
    scoped = orderIntent(intent ?? {});
    if (scoped.id !== intent.id || !ID.test(scoped.id)) return deny('INVALID_INTENT_ID');
  } catch { return deny('INVALID_INTENT'); }
  if (controls?.mode !== 'SPOT_DEMO' || controls.manualStop !== false ||
      controls.pendingOrder !== false || controls.accountSwitchPending !== false ||
      controls.entriesPaused !== false) return deny('CONTROL_BLOCKED');
  if (!protection || protection.kind !== allowedKinds[scoped.side] ||
      protection.researchOnly === true || protection.executionAllowed === true) {
    return deny('PROTECTION_NOT_AUTHORIZED');
  }
  // Distinct backend-derived review: an HTTP preview or candidate never suffices.
  if (!review || review.source !== 'BACKEND_INDEPENDENT_REVIEW' || review.verified !== true ||
      review.accountId !== scoped.accountId || review.orderId !== scoped.id ||
      review.symbol !== scoped.symbol || review.side !== scoped.side ||
      !Number.isSafeInteger(review.reviewedAt) || !Number.isSafeInteger(nowMs) ||
      review.reviewedAt > nowMs || nowMs-review.reviewedAt >= 1500) {
    return deny('INDEPENDENT_REVIEW_REQUIRED');
  }
  if (review.reservationVerified !== true || review.positionRevisionVerified !== true ||
      review.riskVerified !== true || review.recoveryClear !== true) return deny('REVIEW_INCOMPLETE');
  const freshness = assessExchangeQuote({quote, symbol:scoped.symbol, nowMs});
  if (freshness.exchangeEventVerified !== true) return deny(freshness.status);
  // A successful check only signals eligibility for another audited runtime gate.
  return Object.freeze({status:'REVIEW_EVIDENCE_COMPLETE_NOT_EXECUTABLE',
    reviewed:true, executionAllowed:false, accountId:scoped.accountId, orderId:scoped.id});
}
