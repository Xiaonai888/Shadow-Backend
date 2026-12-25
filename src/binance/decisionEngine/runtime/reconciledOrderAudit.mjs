import { normalizeReconciledReservation } from './reconciledReservationScope.mjs';
import { normalizeReconciledFillSummary } from './reconciledFillSummary.mjs';
import { verifyReconciliationEvidence } from './reconciliationEvidenceGate.mjs';

const SAFE_STATUS = new Set(['INVALID_SCOPE','RESERVATION_SCOPE_MISMATCH','INVALID_QUANTITY',
  'RESERVATION_NOT_RECONCILED','FILL_SCOPE_MISMATCH','NONTERMINAL_ORDER','INVALID_FILL_SUMMARY',
  'FILL_QUANTITY_MISMATCH','INVALID_FEE_ASSET','ZERO_FILL_MISMATCH','INCOMPLETE_FILL_EVIDENCE',
  'INVALID_FEE_TOTAL']);
const deny = status => Object.freeze({status, accepted:false,
  executionAllowed:false, releaseClaim:false});

/** Pure shape validation before spending a database verification RPC. */
export function prepareReconciledOrderAudit({scope, reservation, fillRow}={}) {
  try {
    const normalized = normalizeReconciledReservation({scope,reservation});
    const summary = normalizeReconciledFillSummary({reservation:normalized,fillRow});
    return Object.freeze({status:'AUDIT_INPUT_READY',reservation:normalized,summary,
      accepted:false,executionAllowed:false,releaseClaim:false});
  } catch (error) {
    return deny(SAFE_STATUS.has(error?.message)?error.message:'AUDIT_INPUT_INVALID');
  }
}

/** Internal only: verification must be the actual existing DB verifier result. */
export function auditReconciledOrder({scope,reservation,fillRow,verification}={}) {
  const prepared = prepareReconciledOrderAudit({scope,reservation,fillRow});
  if (prepared.status !== 'AUDIT_INPUT_READY') return prepared;
  if (verification?.status !== 'VERIFIED' || verification.executionAllowed !== false)
    return deny('LEDGER_NOT_VERIFIED');
  const {reservation:r,summary:s} = prepared;
  const evidence = verifyReconciliationEvidence({reservation:r,summary:s,ledgerVerified:true});
  if (evidence.accepted !== true || evidence.executionAllowed !== false ||
      evidence.releaseClaim !== false) return deny('RECONCILIATION_EVIDENCE_REJECTED');

  return Object.freeze({status:'RECONCILED_ORDER_AUDIT_READY',accepted:true,
    accountId:r.account_id,reservationId:r.id,symbol:r.symbol,side:r.side,
    exchangeStatus:s.status,outcome:s.outcome,requestedQuantity:r.quantity,
    filledQuantity:s.quantity,quoteQuantity:s.quoteQuantity,tradeCount:s.tradeCount,
    fees:s.fees,executionAllowed:false,releaseClaim:false});
}
