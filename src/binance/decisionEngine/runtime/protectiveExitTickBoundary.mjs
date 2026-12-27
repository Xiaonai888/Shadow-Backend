/**
 * A pure, read-only boundary for one automatic protective monitoring tick.
 * All quotes from the current monitors are server receipt previews, NOT
 * authenticated exchange events and NEVER authority to reserve or trade.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const HOLD = Object.freeze({status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false});

export function normalizeProtectiveTickScope(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof input.accountId !== 'string' || !UUID.test(input.accountId) ||
      typeof input.reservationId !== 'string' || !RESERVATION.test(input.reservationId) ||
      typeof input.symbol !== 'string' || !SYMBOL.test(input.symbol)) {
    return null;
  }
  return Object.freeze({accountId:input.accountId.toLowerCase(),
    reservationId:input.reservationId,symbol:input.symbol});
}

const blocked = status => Object.freeze({status,researchOnly:true,
  executionAllowed:false,reservationAllowed:false,submitAllowed:false,
  releaseAllowed:false,retryAllowed:false});

export function classifyProtectiveTick({scope,fixed,trailing,trailingEnabled=false}={}) {
  if (!normalizeProtectiveTickScope(scope) ||
      typeof trailingEnabled !== 'boolean') return blocked('INVALID_SCOPE');
  if (fixed?.researchOnly !== true || fixed.executionAllowed !== false ||
      fixed.exchangeEventVerified !== false ||
      !['STOP_LOSS_RECEIPT_PREVIEW','TAKE_PROFIT_RECEIPT_PREVIEW','HOLD_RECEIPT_PREVIEW'].includes(fixed.status)) {
    return blocked('FIXED_EVIDENCE_UNAVAILABLE');
  }
  if (fixed.accountId !== scope.accountId || fixed.reservationId !== scope.reservationId ||
      fixed.symbol !== scope.symbol) return blocked('FIXED_SCOPE_MISMATCH');
  if (trailingEnabled) {
    if (trailing?.researchOnly !== true || trailing.executionAllowed !== false ||
        trailing.exchangeEventVerified !== false ||
        !['STOP_LOSS_PREVIEW','TAKE_PROFIT_PREVIEW','HOLD_PREVIEW'].includes(trailing.status)) {
      return blocked('TRAILING_EVIDENCE_UNAVAILABLE');
    }
    // Trailing preview lacks the receipt-bound scope and verified event needed
    // to combine evidence for a reservation. Report it only as a diagnostic.
    if (trailing.status !== 'HOLD_PREVIEW') return blocked('TRAILING_SIGNAL_MANUAL_REVIEW');
  }
  if (fixed.status === 'STOP_LOSS_RECEIPT_PREVIEW' ||
      fixed.status === 'TAKE_PROFIT_RECEIPT_PREVIEW') return blocked('FIXED_SIGNAL_MANUAL_REVIEW');
  return blocked('NO_ACTION_MONITOR_ONLY');
}

export function noActionProtectiveTick() { return HOLD; }
