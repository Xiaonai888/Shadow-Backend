// Pure guard for offline verification of existing recovery outcomes.
// Never calls database RPCs and never authorizes order submission.
const NONFINAL = new Set(['NEW','PARTIALLY_FILLED','PENDING_CANCEL','UNKNOWN','TIMEOUT','SUBMISSION_UNCERTAIN']);
const deny = (reason) => Object.freeze({status: reason, safeToRelease: false, executionAllowed: false});

export function assertRecoveryReleaseInvariant({exchangeStatus, evidence, accounting, ingestion, positionVerification} = {}) {
  if (typeof exchangeStatus !== 'string' || NONFINAL.has(exchangeStatus)) return deny('EXCHANGE_NOT_TERMINAL');
  if (!evidence || evidence.status !== 'EVIDENCE_COMPLETE_REQUIRES_LEDGER_VERIFICATION' ||
      evidence.safeToRelease !== false || evidence.executionAllowed !== false) return deny('EVIDENCE_NOT_COMPLETE');
  if (accounting?.status !== 'ACCOUNTED') return deny('ACCOUNTING_NOT_VERIFIED');
  if (ingestion?.status !== 'RECORDED') return deny('POSITION_EVENTS_NOT_VERIFIED');
  if (positionVerification?.status !== 'VERIFIED') return deny('LEDGER_NOT_VERIFIED');
  // Evidence assessment is observational; only atomic DB release is authoritative.
  return Object.freeze({status:'DATABASE_ATOMIC_RELEASE_STILL_REQUIRED',safeToRelease:false,executionAllowed:false});
}
