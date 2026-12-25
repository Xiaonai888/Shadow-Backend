const ID = /^shd_[0-9a-f]{32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deny = status => Object.freeze({status, accepted:false, executionAllowed:false});
/** Checks durable reservation evidence only, not an execution permission. */
export function verifyReservationEvidence({intent,reservation,controls}={}) {
  if (controls?.mode!=='SPOT_DEMO' || controls.manualStop!==false ||
      controls.pendingOrder!==false || controls.accountSwitchPending!==false)
    return deny('CONTROLS_BLOCKED');
  if (!UUID.test(intent?.accountId??'') || !ID.test(intent?.id??'') ||
      !['BUY','SELL'].includes(intent?.side) || typeof intent?.symbol!=='string' ||
      !/^[A-Z0-9]{2,16}USDT$/.test(intent.symbol)) return deny('INVALID_INTENT');
  if (!reservation || reservation.id!==intent.id ||
      reservation.account_id?.toLowerCase()!==intent.accountId.toLowerCase() ||
      reservation.symbol!==intent.symbol || reservation.side!==intent.side)
    return deny('RESERVATION_SCOPE_MISMATCH');
  if (!['RESERVED','RECONCILED','UNKNOWN'].includes(reservation.state))
    return deny('RESERVATION_STATE_UNVERIFIED');
  if (reservation.state==='UNKNOWN') return deny('UNKNOWN_ORDER_REQUIRES_RECOVERY');
  return Object.freeze({status:reservation.state==='RECONCILED'?'RECONCILED_EVIDENCE_ONLY':'RESERVED_EVIDENCE_ONLY',
    accepted:true,orderId:intent.id,executionAllowed:false});
}
