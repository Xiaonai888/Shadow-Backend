/**
 * Non-executing protective signal boundary.
 * Server-received Testnet bookTicker previews are NOT exchange-event proof.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESERVATION = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const HOLD = Object.freeze({status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false});

export function normalizeProtectiveTickScope(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof input.accountId !== 'string' || !UUID.test(input.accountId) ||
      typeof input.reservationId !== 'string' || !RESERVATION.test(input.reservationId) ||
      typeof input.symbol !== 'string' || !SYMBOL.test(input.symbol)) return null;
  return Object.freeze({accountId:input.accountId.toLowerCase(),
    reservationId:input.reservationId,symbol:input.symbol});
}

const blocked = status => Object.freeze({status,researchOnly:true,
  executionAllowed:false,reservationAllowed:false,submitAllowed:false,
  releaseAllowed:false,retryAllowed:false});

export function classifyProtectiveTick({scope,fixed,trailing,trailingEnabled=false}={}) {
  if (!normalizeProtectiveTickScope(scope) || typeof trailingEnabled !== 'boolean')
    return blocked('INVALID_SCOPE');
  if (fixed?.researchOnly !== true || fixed.executionAllowed !== false ||
      fixed.exchangeEventVerified !== false ||
      !['STOP_LOSS_RECEIPT_PREVIEW','TAKE_PROFIT_RECEIPT_PREVIEW','HOLD_RECEIPT_PREVIEW'].includes(fixed.status))
    return blocked('FIXED_EVIDENCE_UNAVAILABLE');
  if (fixed.accountId !== scope.accountId || fixed.reservationId !== scope.reservationId ||
      fixed.symbol !== scope.symbol) return blocked('FIXED_SCOPE_MISMATCH');
  if (trailingEnabled) {
    if (trailing?.researchOnly !== true || trailing.executionAllowed !== false ||
        trailing.exchangeEventVerified !== false ||
        !['STOP_LOSS_PREVIEW','TAKE_PROFIT_PREVIEW','HOLD_PREVIEW'].includes(trailing.status))
      return blocked('TRAILING_EVIDENCE_UNAVAILABLE');
    // A trailing receipt cannot be used to authorize the fixed-stop SQL RPC.
    if (trailing.status !== 'HOLD_PREVIEW') return blocked('TRAILING_SIGNAL_MANUAL_REVIEW');
  }
  if (fixed.status === 'STOP_LOSS_RECEIPT_PREVIEW' ||
      fixed.status === 'TAKE_PROFIT_RECEIPT_PREVIEW') return blocked('FIXED_SIGNAL_MANUAL_REVIEW');
  return blocked('NO_ACTION_MONITOR_ONLY');
}

/**
 * A typed, scope-bound diagnostic signal for the existing worker. This NEVER
 * turns a price receipt into authority for reserve, submit, release or retry.
 * A conflict between independently observed fixed/trailing triggers is omitted.
 */
export function describeProtectiveExitSignal({scope,fixed,trailing,trailingEnabled=false}={}) {
  const canonical=normalizeProtectiveTickScope(scope);
  if (!canonical || !['FIXED_SIGNAL_MANUAL_REVIEW','TRAILING_SIGNAL_MANUAL_REVIEW']
       .includes(classifyProtectiveTick({scope:canonical,fixed,trailing,trailingEnabled}).status)) return null;
  const sameScope=x=>x?.accountId===canonical.accountId &&
    x.reservationId===canonical.reservationId && x.symbol===canonical.symbol;
  const fixedType=fixed?.status==='STOP_LOSS_RECEIPT_PREVIEW'?'STOP_LOSS':
    fixed?.status==='TAKE_PROFIT_RECEIPT_PREVIEW'?'TAKE_PROFIT':null;
  const trailingType=trailingEnabled && trailing?.status==='STOP_LOSS_PREVIEW'?'STOP_LOSS':
    trailingEnabled && trailing?.status==='TAKE_PROFIT_PREVIEW'?'TAKE_PROFIT':null;
  if (!sameScope(fixed)) return null;
  // Even a valid trailing receipt must be bound to the SAME durable entry.
  if (trailingEnabled && !sameScope(trailing)) return null;
  if (fixedType && trailingType && fixedType!==trailingType) return null;
  const kind=trailingType || fixedType;
  if (!kind) return null;
  return Object.freeze({kind,origin:trailingType?'TRAILING':'FIXED',...canonical,
    researchOnly:true,executionAllowed:false,reservationAllowed:false,
    submitAllowed:false,releaseAllowed:false,retryAllowed:false});
}

export function noActionProtectiveTick() { return HOLD; }
